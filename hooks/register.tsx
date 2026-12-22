// 入力欄を vim 風にする mod の配線。キーをエンジンに渡し、結果を入力欄に書き戻す。
//
// - ui.key: キーを横取りしてエンジンに渡す。INSERT の素の文字は、エンジンにも渡したうえで入力欄にも任せる
//   （書き戻しを待たないので、日本語の入力や速い打鍵でも遅れない）
// - prompt.edit: キーとして届かない入力（貼り付け、IME の確定、まとめて届いた打鍵）をエンジンに合わせる
// - prompt.change: 履歴の呼び出しや送信後のクリアなど、エンジンの外での変更に合わせる
// - session.start: nvim から設定を取り込み、/vim-prompt を登録する
//
// $ を受け取る関数は、validate の決まりでファイルの最上位に置く。状態は register ごとに作り直す m に持つ。
import { atom, read, update } from 'claude-code'
import type {
  Elements,
  EngineInterface as Engine,
  PromptBox,
  PromptDecoration,
  Register,
  RenderElement,
  RenderNode,
  RenderSurface,
} from 'claude-code'
import {
  DEFAULT_CTX,
  feed,
  feedText,
  fromClientKey,
  initialState,
  isInsertLike,
  isVisual,
  restartInsert,
  setClipboard,
  syncText,
  timeout,
  type Effect,
  type EngineCtx,
  type Key,
  type VimState,
} from '../src/engine'
import { copyCommand, pasteCommands, type Platform } from '../src/clipboard'
import { isPrintable } from '../src/engine/keys'
import { lookup } from '../src/engine/mappings'
import { enterSubmits, readEnterMode, type EnterMode } from '../src/enter'
import { DEFAULT_COLORS, loadSync, unsupported, type Cached, type Colors, type Synced } from '../src/sync/sync'
import { modeView, decorations, sameView } from '../src/view'
import type { VimPromptView } from '../types'

const NAME = 'vim-prompt'
const view = atom({ plugin: 'vim-prompt', key: 'view' } as const, null as VimPromptView | null)

/** 送信の前に、書き戻しなどの終わりを待つ上限 */
const SUBMIT_WAIT_MS = 300
/** クリップボードの読み込みを待つ上限。これを過ぎたら手元の値で貼る */
const CLIPBOARD_WAIT_MS = 40
/** NORMAL のキーでクリップボードを裏で読み直す間隔 */
const CLIPBOARD_REFRESH_MS = 1000
/** p / P の直前にこれより新しく読んでいれば、待たずに手元の値を使う */
const CLIPBOARD_FRESH_MS = 300

interface Ctl {
  st: VimState
  ctx: EngineCtx
  colors: Colors
  synced: Synced | null
  enabled: boolean
  /** 設定 enter: Enter を送信に使うか、改行に使うか */
  enter: EnterMode
  platform: Platform
  /** 読み出しに成功したコマンド。まだ無ければ null */
  pasteWith: readonly string[] | null
  /** nvim が見つからなかったか（入れていない人には通知しない） */
  nvimMissing: boolean
  /** Claude が応答中か（Esc を中断に回すため） */
  busy: boolean
  /**
   * 空の入力欄に出る、Tab で取れる薄い文字の候補（次のプロンプトの提案）の文。次のターンが始まったら忘れる。
   * 入力欄が空なら出ている（打つと隠れ、空に戻したら boxChanged が出し直す。prompt.suggest は再発火しないため）
   */
  suggestion: string | null
  /** 入力欄が空か（空に戻ったかを見るため） */
  boxEmpty: boolean
  timer: { cancel: () => void } | null
  shownView: VimPromptView | null
  // 書き戻し: 直列にし、溜まった分はまとめて最新の状態だけを書く
  flushing: boolean
  /** 進行中の書き戻しと、クリップボード待ちの貼り付け（送信の前に終わりを待つ） */
  flushTask: Promise<void> | null
  pasteTask: Promise<void> | null
  dirty: boolean
  lastFilled: string | null
  /** INSERT で入力欄に任せた文字の、編集後に入力欄が持つはずの中身（prompt.edit が届くまで） */
  expected: string[]
  clipReadAt: number
  /** "+ に書いた回数。読み込みの途中で書かれたら、古い読み込み結果を捨てる */
  clipWrites: number
  clipReading: Promise<void> | null
  /** クリップボードを待っている間に届いたキー。null なら待っていない */
  backlog: Key[] | null
}

function fresh(enter: EnterMode = 'submit'): Ctl {
  return {
    st: initialState('', 0),
    ctx: DEFAULT_CTX,
    colors: DEFAULT_COLORS,
    synced: null,
    enabled: true,
    enter,
    platform: 'unknown',
    pasteWith: null,
    nvimMissing: false,
    busy: false,
    suggestion: null,
    boxEmpty: true,
    timer: null,
    shownView: null,
    flushing: false,
    flushTask: null,
    pasteTask: null,
    dirty: false,
    lastFilled: null,
    expected: [],
    clipReadAt: -Infinity,
    clipWrites: 0,
    clipReading: null,
    backlog: null,
  }
}

let m: Ctl = fresh()

// ---- 表示 ----

/** モードのラベルと記録中・検索・保留中のキーを、元の行（tail）の前に並べる */
function withMode({ Box, Text }: Pick<Elements[RenderSurface], 'Box' | 'Text'>, v: VimPromptView, tail: RenderNode | null): RenderElement {
  return (
    <Box gap="sm">
      <Text color={v.color.fg} backgroundColor={v.color.bg} bold={v.color.bold}>
        {` ${v.mode} `}
      </Text>
      {v.recording ? <Text color="warning">{`recording @${v.recording}`}</Text> : null}
      {v.search !== null ? <Text>{v.search}</Text> : null}
      {v.pending ? <Text dimColor>{v.pending}</Text> : null}
      {tail}
    </Box>
  )
}

function pushView($: Engine): void {
  const v = m.enabled ? modeView(m.st, m.colors) : null
  if (sameView(v, m.shownView)) return
  m.shownView = v
  void update($, view, () => v).catch(() => undefined)
}

function decos(): PromptDecoration[] {
  return m.enabled ? decorations(m.st, m.colors, m.ctx.options) : []
}

/** エンジンの状態を入力欄に書く（待たない） */
function schedule($: Engine): void {
  m.dirty = true
  pushView($)
  if (m.flushing) return
  m.flushing = true
  m.flushTask = flush($)
}

async function flush($: Engine): Promise<void> {
  const c = m
  try {
    while (c.dirty) {
      c.dirty = false
      const s = c.st
      c.lastFilled = s.text
      await $.prompt.fill({ text: s.text, cursor: s.cursor, decorations: decos() })
    }
  } catch {
    // 入力欄が無い（ダイアログ中など）: 次のキーでまた書く
  } finally {
    c.flushing = false
  }
}

/** 中身はそのままで、装飾だけを描き直す */
function repaint($: Engine): void {
  pushView($)
  void $.prompt.paint({ text: m.st.text, decorations: decos() }).catch(() => undefined)
}

// ---- エンジンとのやり取り ----

function cancelTimer(): void {
  m.timer?.cancel()
  m.timer = null
}

function onTimeout($: Engine): void {
  m.timer = null
  const r = timeout(m.st, m.st.mapSince + m.ctx.options.timeoutlen, m.ctx)
  m.st = r.state
  applyEffects($, r.effects)
  schedule($)
}

/** Effect を処理する。入力欄の既定の動作に任せるキーがあれば true */
function applyEffects($: Engine, effects: readonly Effect[]): boolean {
  let pass = false
  for (const eff of effects) {
    switch (eff.type) {
      case 'clipboard':
        m.clipReadAt = Date.now()
        m.clipWrites++
        writeClipboard($, eff.text)
        break
      case 'timeout':
        cancelTimer()
        m.timer = $.clock.after(Math.max(0, eff.at - Date.now()), () => onTimeout($))
        break
      case 'bell':
        break
      case 'passthrough':
        pass = true
        break
    }
  }
  if (m.st.mapBuf.length === 0) cancelTimer()
  return pass
}

/** 1キーをエンジンに通す。入力欄の既定の動作に任せるべきなら true */
function step($: Engine, key: Key): boolean {
  const before = m.st
  const r = feed(m.st, key, Date.now(), m.ctx)
  m.st = r.state
  const pass = applyEffects($, r.effects)
  if (pass && m.st.text === before.text && m.st.cursor === before.cursor) {
    pushView($)
    return true
  }
  schedule($)
  return false
}

/**
 * INSERT の素の文字を、エンジンにも入れたうえで入力欄に任せられるか試す。
 * 任せられたら true（エンジンの結果が単なる挿入と同じだったとき）。
 */
function typeThrough($: Engine, key: Key): boolean | null {
  const s = m.st
  if (s.mode !== 'insert' || !isPrintable(key) || s.mapBuf.length > 0) return null
  if (insertWaiting() || s.insert?.block) return null
  const hit = lookup(m.ctx.maps.i, [key])
  if (hit.exact || hit.longer) return null
  const want = s.text.slice(0, s.cursor) + key + s.text.slice(s.cursor)
  const r = feed(s, key, Date.now(), m.ctx)
  m.st = r.state
  applyEffects($, r.effects)
  if (m.st.text === want && m.st.cursor === s.cursor + key.length) {
    m.expected.push(want)
    if (m.expected.length > 64) m.expected.shift()
    pushView($)
    return true
  }
  schedule($)
  return false
}

/**
 * 入力欄の中身が変わったときに呼ぶ。打ってから空に戻したら、覚えている候補を出し直す
 * （入力欄自身が再表示しない場合に備える。入力欄が空になってから出すため、1 拍おく）。
 * 送信やクリアで空になったときは出し直さずに忘れる（送信の直後はまだ応答中になっていないことがある）。
 * 出し直せなかったときも忘れる
 */
function boxChanged($: Engine, text: string, cleared = false): void {
  const wasEmpty = m.boxEmpty
  m.boxEmpty = text === ''
  if (cleared) m.suggestion = null
  if (!m.boxEmpty || wasEmpty || m.busy || m.suggestion === null) return
  const proposal = m.suggestion
  const forget = (): void => {
    if (m.suggestion === proposal) m.suggestion = null
  }
  $.clock.after(0, () => {
    if (!m.boxEmpty || m.busy || m.suggestion !== proposal) return
    $.prompt.suggest({ text: proposal }).then(r => {
      if (!r.isShown) forget()
    }, forget)
  })
}

/** 打ちかけの操作（オペレータ待ち・マッピングの途中）が無いか */
function idle(): boolean {
  return m.st.pending.length === 0 && m.st.mapBuf.length === 0
}

/** INSERT で <C-r> や <C-g> の次のキーを待っているか */
function insertWaiting(): boolean {
  return Boolean(m.st.insert?.awaitingRegister || m.st.insert?.awaitingCtrlG)
}

/**
 * 薄い文字の候補を取るために、Tab / → を入力欄に任せるか。
 * 入力欄は Ctrl+C で消したあとなどにも、知らせずに候補を出し直す。出ているかを確実には知れないので、
 * 入力欄が空なら任せる（候補が無くても、欄の文字は変わらない）。出ていると分からないときは、割り当てたマッピングを優先する
 */
function takesSuggestion(key: Key): boolean {
  const s = m.st
  if ((key !== '<Tab>' && key !== '<Right>') || s.text !== '' || !idle() || insertWaiting()) return false
  if (m.suggestion !== null) return true
  if (s.mode !== 'insert' && s.mode !== 'normal') return false
  const hit = lookup(m.ctx.maps[s.mode === 'insert' ? 'i' : 'n'], [key])
  return !hit.exact && !hit.longer
}

/**
 * INSERT の Enter を入力欄に任せるか: カーソル直前の語が、先頭の `/コマンド` か `@ファイル` のとき。
 * 候補一覧が出ているかはフックから分からないので、一覧が出る語かどうかで決める。
 * `/Users/...` のような絶対パスは2つ目の `/` を含むので、コマンドとみなさない。
 */
function completesToken(): boolean {
  const s = m.st
  if (s.mode !== 'insert' || insertWaiting()) return false
  const before = s.text.slice(0, s.cursor)
  const start = before.search(/\S+$/)
  if (start < 0) return false
  const token = before.slice(start)
  return token.startsWith('@') || (start === 0 && /^\/[^/]*$/.test(token))
}

// ---- クリップボード（clipboard=unnamedplus） ----

function writeClipboard($: Engine, text: string): void {
  const argv = copyCommand(m.platform)
  if (argv) void $.process.run(argv, { stdin: text, timeoutMs: 2000 }).catch(() => undefined)
  else void $.ui.copy({ text }).catch(() => undefined)
}

/** OS のクリップボードの中身。読めるコマンドが無ければ null */
async function pasteFromOs($: Engine, c: Ctl): Promise<string | null> {
  for (const argv of c.pasteWith ? [c.pasteWith] : pasteCommands(c.platform)) {
    try {
      const r = await $.process.run(argv, { timeoutMs: 2000 })
      if (r.exitCode !== 0) continue
      c.pasteWith = argv
      return r.stdout
    } catch {
      // このコマンドは入っていない: 次の候補を試す
    }
  }
  return null
}

function readClipboard($: Engine): Promise<void> {
  if (m.clipReading) return m.clipReading
  const c = m
  const writes = c.clipWrites
  c.clipReading = (async () => {
    try {
      const text = await pasteFromOs($, c)
      // 読んでいる間に x や y で書いていたら、手元の値のほうが新しい
      if (text !== null && c.clipWrites === writes) c.st = setClipboard(c.st, text)
    } catch {
      // 読めなければ手元の値のまま
    } finally {
      if (c.clipWrites === writes) c.clipReadAt = Date.now()
      c.clipReading = null
    }
  })()
  return c.clipReading
}

/** このキーの処理に + レジスタの中身が要るか（p / P / <C-r> の次のレジスタ名） */
function needsClipboard(key: Key): boolean {
  const s = m.st
  if (s.insert?.awaitingRegister || s.searchInput?.awaitingRegister) return true
  const normalish = s.mode === 'normal' || isVisual(s)
  return normalish && (key === 'p' || key === 'P')
}

/** クリップボードを最大 CLIPBOARD_WAIT_MS 待ってから、溜めたキーを順に処理する */
async function pasteAfterClipboard($: Engine, queued: Key[]): Promise<void> {
  const timers: Array<{ cancel: () => void }> = []
  await Promise.race([
    readClipboard($),
    new Promise<void>(resolve => {
      timers.push($.clock.after(CLIPBOARD_WAIT_MS, resolve))
    }),
  ])
  for (const t of timers) t.cancel()
  if (m.backlog !== queued) return
  m.backlog = null
  for (const k of queued) step($, k)
  schedule($)
}

// ---- Enter での送信 ----

/** 途中のキーを確定し、入力欄への書き戻しが残っていれば終わりを待つ。待つものが無ければ null */
function settle($: Engine): Promise<void> | null {
  if (m.st.mapBuf.length > 0) {
    // ff のようなマッピングの途中（f だけ打った）なら、そこまでを文字として入れてから送る
    cancelTimer()
    const r = timeout(m.st, Infinity, m.ctx)
    m.st = r.state
    applyEffects($, r.effects)
    schedule($)
  }
  if (!m.flushing && !m.backlog) return null
  return waitSettled($)
}

async function waitSettled($: Engine): Promise<void> {
  const c = m
  const timers: Array<{ cancel: () => void }> = []
  await Promise.race([
    (async () => {
      if (c.backlog) await c.pasteTask
      while (c.flushing) await c.flushTask
    })(),
    new Promise<void>(resolve => {
      timers.push($.clock.after(SUBMIT_WAIT_MS, resolve))
    }),
  ])
  for (const t of timers) t.cancel()
}

// ---- 設定の取り込み ----

/** nvim が PATH にあるか。sh が無い環境では、無いものとして扱う */
async function hasNvim($: Engine): Promise<boolean> {
  try {
    return (await $.process.run(['sh', '-c', 'command -v nvim'], { timeoutMs: 2000 })).exitCode === 0
  } catch {
    return false
  }
}

async function runDump($: Engine): Promise<string> {
  m.nvimMissing = !(await hasNvim($))
  if (m.nvimMissing) throw new Error('nvim was not found on PATH')
  const r = await $.process.run(
    ['nvim', '--headless', '-i', 'NONE', '-c', 'lua dofile(vim.env.VIM_PROMPT_DUMP)', '-c', 'qa!'],
    { env: { VIM_PROMPT_DUMP: `${$.plugin.root}/src/sync/dump.lua` }, timeoutMs: 5000 },
  )
  if (r.exitCode !== 0) throw new Error(`nvim exited with code ${r.exitCode}: ${r.stderr.trim().slice(0, 200)}`)
  return r.stdout
}

function loadCache($: Engine): Promise<unknown> {
  return $.store.get('cache')
}

function saveCache($: Engine, c: Cached): Promise<void> {
  return $.store.set('cache', c)
}

function clockNow($: Engine): Promise<number> {
  return $.clock.now()
}

async function syncConfig($: Engine): Promise<Synced> {
  const s = await loadSync({
    run: () => runDump($),
    load: () => loadCache($),
    save: c => saveCache($, c),
    now: () => clockNow($),
  })
  m.synced = s
  m.ctx = s.ctx
  m.colors = s.colors
  return s
}

function syncSummary(s: Synced): string {
  const from = s.source === 'nvim' ? 'synced from Neovim' : s.source === 'cache' ? 'from the last successful sync' : 'built-in defaults'
  const lines = [
    `vim-prompt: ${m.enabled ? 'on' : 'off'}. Config: ${from} (${s.mappings} mappings)`,
    `Enter: ${m.enter === 'submit' ? 'submits the prompt' : 'inserts a newline'}`,
  ]
  if (s.error) lines.push(`Not synced from Neovim: ${s.error}`)
  const bad = unsupported(s.skipped)
  if (bad.length > 0) {
    lines.push(`Unsupported mappings (${bad.length}):`)
    for (const b of bad) lines.push(`  ${b.mode} ${b.lhs}: ${b.reason}`)
  }
  return lines.join('\n')
}

async function setEnabled($: Engine, value: boolean): Promise<void> {
  m.enabled = value
  cancelTimer()
  m.backlog = null
  m.expected = []
  await $.store.set('enabled', value).catch(() => undefined)
  if (value) {
    const box: PromptBox = await $.prompt.read()
    m.st = syncText(initialState(box.text, box.cursor), box.text, box.cursor)
  }
  repaint($)
}

// ---- フック ----

async function runCommand($: Engine, arg: string): Promise<{ text: string }> {
  if (arg === 'on' || arg === 'off') {
    await setEnabled($, arg === 'on')
    return { text: `vim-prompt: ${arg === 'on' ? 'turned on' : 'turned off'}` }
  }
  if (arg === 'sync') {
    const s = await syncConfig($)
    repaint($)
    return { text: syncSummary(s) }
  }
  if (arg === '' || arg === 'status') {
    return { text: m.synced ? syncSummary(m.synced) : 'vim-prompt: config not loaded yet' }
  }
  return { text: 'Usage: /vim-prompt status | sync | on | off' }
}

export const register: Register = (on, options) => {
  m = fresh(readEnterMode(options.enter))

  on('session.start', async ($, e, next) => {
    m.enabled = (await $.store.get('enabled').catch(() => undefined)) !== false
    await $.command.register({ name: NAME, description: 'vim-prompt: status | sync | on | off' })
    m.platform = (await $.session.info().catch(() => undefined))?.platform ?? 'unknown'
    const s = await syncConfig($)
    const bad = unsupported(s.skipped)
    if (s.source !== 'nvim') {
      if (!m.nvimMissing) $.ui.toast('vim-prompt: could not sync from Neovim (see /vim-prompt status)')
    } else if (bad.length > 0) $.ui.toast(`vim-prompt: ${bad.length} unsupported mappings (see /vim-prompt status)`)
    void readClipboard($)
    pushView($)
    return next(e)
  })

  on('session.state', (_$, e, next) => {
    m.busy = e.status === 'busy'
    if (m.busy) m.suggestion = null
    return next(e)
  })

  // 薄い文字の候補を覚える（Tab を入力欄に任せ、空に戻したら出し直すため）
  on('prompt.suggest', async (_$, e, next) => {
    const r = await next(e)
    if (r.isShown) m.suggestion = e.text
    return r
  })

  on('command.run', { command: NAME }, ($, e) =>
    runCommand($, e.args.trim()).catch((err: unknown) => ({
      text: `vim-prompt: failed: ${err instanceof Error ? err.message : String(err)}`,
    })),
  )

  on('ui.key', { component: 'Prompt' }, ($, e, next) => {
    if (!m.enabled) return next(e)
    const key = fromClientKey(e)
    if (key === null) return next(e)

    // Enter で送信: 入力欄の既定の動作（送信、候補の確定、\ のあとの改行）に任せる
    if (enterSubmits(m.st, key, m.enter)) {
      const wait = settle($)
      return wait ? wait.then(() => next(e)) : next(e)
    }

    // クリップボードを待っている間のキーは、順番を守るために溜めておく
    if (m.backlog) {
      m.backlog.push(key)
      return {}
    }

    const action = e.action ?? ''
    if (isInsertLike(m.st)) {
      // 補完の候補選びと、上下での履歴の呼び出しは入力欄に任せる
      if (action.startsWith('autocomplete:')) return next(e)
      if ((key === '<Up>' || key === '<Down>') && action.startsWith('history:')) return next(e)
      // `/コマンド` や `@ファイル` を打っている途中の Enter は、改行でなく候補の確定に使う
      if (key === '<CR>' && idle() && completesToken()) return next(e)
    }
    // 空の入力欄に出た薄い文字の候補は、Tab（と →）で取る
    if (takesSuggestion(key)) return next(e)
    // 応答中の Esc は中断に使う: NORMAL で何も打ちかけていないとき、または INSERT で入力欄が空のとき
    // （送信のあとは INSERT から始まるので、空なら1回で止められるようにする）
    const emptyInsert = m.st.mode === 'insert' && m.st.text === '' && !insertWaiting()
    if (key === '<Esc>' && m.busy && idle() && (m.st.mode === 'normal' || emptyInsert)) return next(e)

    // INSERT の素の文字: エンジンにも入れて状態を揃え、入力欄にはそのまま打たせる
    const through = typeThrough($, key)
    if (through !== null) return through ? next(e) : {}

    if (needsClipboard(key) && m.ctx.options.unnamedplus && Date.now() - m.clipReadAt > CLIPBOARD_FRESH_MS) {
      const queued: Key[] = [key]
      m.backlog = queued
      m.pasteTask = pasteAfterClipboard($, queued)
      return {}
    }

    if (!isInsertLike(m.st) && Date.now() - m.clipReadAt > CLIPBOARD_REFRESH_MS) void readClipboard($)

    return step($, key) ? next(e) : {}
  })

  on('prompt.edit', async ($, e, next) => {
    if (!m.enabled) {
      const r = await next(e)
      boxChanged($, r.text)
      return r
    }
    const after = e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end)
    // ui.key で処理済み（INSERT で入力欄に任せた文字。速い打鍵では1つにまとまって届く）
    const seen = m.expected.indexOf(after)
    if (seen >= 0) m.expected.splice(0, seen + 1)
    let other = false
    if (seen < 0 && after !== m.st.text) {
      if (e.inputText !== '' && e.start === e.end && e.text === m.st.text && e.start === m.st.cursor) {
        // キーとして届かなかった挿入（貼り付け、IME の確定）
        m.st = feedText(m.st, e.inputText)
        if (!isInsertLike(m.st)) {
          schedule($)
          return { text: e.text, cursor: e.cursor }
        }
        pushView($)
      } else {
        // それ以外の、入力欄自身による編集: 結果に合わせる
        m.expected = []
        other = true
      }
    }
    const r = await next(e)
    boxChanged($, r.text)
    if (other) {
      m.st = syncText(m.st, r.text, r.cursor)
      if (!isInsertLike(m.st) && m.st.cursor !== r.cursor) schedule($)
      else pushView($)
    }
    return { ...r, decorations: decos() }
  })

  on('prompt.change', ($, e, next) => {
    boxChanged($, e.text, e.origin.kind === 'clear')
    if (!m.enabled) return next(e)
    const mine = e.origin.kind === 'plugin' && e.origin.name === NAME
    if (mine) {
      // 自分の書き戻し。入力欄が手を加えた（長すぎる文字列の折りたたみなど）ときだけ合わせる
      if (!m.flushing && !m.dirty && e.text !== m.lastFilled) {
        m.st = syncText(m.st, e.text, e.cursor)
        repaint($)
      }
      return next(e)
    }
    m.expected = []
    if (e.origin.kind === 'clear') {
      // 送信やクリアのあとは INSERT から始める
      cancelTimer()
      m.backlog = null
      m.st = restartInsert(m.st, e.text, e.cursor)
      repaint($)
      return next(e)
    }
    if (e.text !== m.st.text || e.cursor !== m.st.cursor) {
      m.st = syncText(m.st, e.text, e.cursor)
      if (m.st.cursor !== e.cursor) schedule($)
      else repaint($)
    }
    return next(e)
  })

  // ターミナルでは、モードをステータス行（モデル名などの行）の上に、独立した1行として出す。
  // 画面が低くて行が足りないときは、下の行が切れないように、ステータス行の先頭に横並びで出す。
  // 入力欄の線に重ねる方法は、浮かせた Box が画面の右端から 40 列ほどにしか届かず、使えなかった。
  // ステータス行そのものは await next(e) で残す。
  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    const v = await read($, view)
    if (!v) return next(e)
    const els = $.ui.resolve(e)
    const status = await next(e)
    const statusRows = e.props.text?.trimEnd().split('\n').length ?? 0
    if (e.props.maxRows < 1 + statusRows) return withMode(els, v, status)
    const { Box } = els
    return (
      <Box flexDirection="column">
        {withMode(els, v, null)}
        {status}
      </Box>
    )
  })

  // ステータス行の無い画面（desktop など）では、入力欄のすぐ下のヒント行の先頭に出す。
  on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    if (e.surface === 'terminal') return next(e)
    const v = await read($, view)
    return v ? withMode($.ui.resolve(e), v, await next(e)) : next(e)
  })
}
