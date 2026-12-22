// エンジンの入口。feed で1キーずつ状態を進め、外とのやり取りは Effect で返す。
//
// キーの流れ:
//   打鍵 → マッピングの判定（長い左辺がありうるなら保留して timeout を待つ）
//        → queue（展開した右辺、. や @ の再生もここに入る）
//        → coreKey（モードごとの処理。undo と . の記録はここで包む）
import { bell, pushUndo, snapshot, toWork, type Env, type QueueItem, type Work } from './history'
import { insertExternal, insertKey, searchKey } from './insert'
import { EMPTY_TABLE, longestMatch, lookup, rhsStartsWithLhs, type MapMode, type MapTable } from './mappings'
import { parseNormal, readPrefix, runNormal } from './normal'
import { clampNormal, prevG } from './text'
import type { Effect, FeedResult, Key, Options, VimState } from './types'
import { DEFAULT_OPTIONS, isInsertLike, isVisual } from './types'
import { parseVisual, visualKey } from './visual'

export interface EngineCtx {
  readonly options: Options
  readonly maps: MapTable
}

export const DEFAULT_CTX: EngineCtx = { options: DEFAULT_OPTIONS, maps: EMPTY_TABLE }

/** マッピングの展開の深さの上限（vim の maxmapdepth より小さくてよい） */
const MAX_DEPTH = 20

/** 途中まで打ったキーが、レジスタ指定と回数だけか（このあとはマッピングを当てる） */
function onlyPrefix(pending: readonly Key[]): boolean {
  const p = readPrefix(pending)
  return p.status === 'done' && p.next === pending.length
}

/**
 * いまの状態で使うマッピングの表。null はマッピングを当てない
 * （f や r の後の文字、<C-r> の後のレジスタ名、g の後の2文字目、検索の入力中）。
 */
function mapModeOf(w: Work): MapMode | null {
  switch (w.mode) {
    case 'normal': {
      if (w.pending.length === 0) return 'n'
      const p = parseNormal(w.pending, w.recording !== null)
      if (p.status !== 'incomplete' || p.wantChar) return null
      if (p.opPending) return 'o'
      return onlyPrefix(w.pending) ? 'n' : null
    }
    case 'visual':
    case 'vline':
    case 'vblock': {
      if (w.pending.length === 0) return 'x'
      const p = parseVisual(w.pending)
      if (p.status !== 'incomplete' || p.wantChar) return null
      return onlyPrefix(w.pending) ? 'x' : null
    }
    case 'insert':
    case 'replace':
      return w.insert?.awaitingRegister || w.insert?.awaitingCtrlG ? null : 'i'
    case 'search':
      return null
  }
}

function normalKey(w: Work, env: Env, key: Key): void {
  const keys = [...w.pending, key]
  if (key === '<Esc>' && w.pending.length > 0) {
    w.pending = []
    return
  }
  const p = parseNormal(keys, w.recording !== null)
  if (p.status === 'incomplete') {
    w.pending = keys
    return
  }
  w.pending = []
  if (p.status === 'invalid') return bell(env)
  env.meta.cmdKeys = keys
  runNormal(w, env, p.cmd, keys)
}

/** モードごとの処理を1キー分行い、undo と . の記録をする */
function coreKey(w: Work, env: Env, key: Key): void {
  const fromMode = w.mode
  const wasInsert = isInsertLike(w)
  const before = w.changeStart ?? snapshot(w)
  env.meta.cmdKeys = null
  env.meta.undid = false

  switch (w.mode) {
    case 'normal':
      normalKey(w, env, key)
      break
    case 'insert':
    case 'replace':
      insertKey(w, env, key)
      break
    case 'visual':
    case 'vline':
    case 'vblock':
      if (key === '<Esc>' && w.pending.length > 0) w.pending = []
      else visualKey(w, env, key)
      break
    case 'search':
      searchKey(w, env, key)
      break
  }

  const nowInsert = isInsertLike(w)
  if (!wasInsert && nowInsert) {
    // INSERT に入った: 抜けるまでを undo の1単位、. の1回分にする
    w.changeStart = before
    w.changeKeys = fromMode === 'normal' && env.meta.cmdKeys ? [...env.meta.cmdKeys] : null
    return
  }
  if (wasInsert && nowInsert) {
    if (w.changeKeys) w.changeKeys = [...w.changeKeys, key]
    if (!w.changeStart) w.changeStart = before
    return
  }
  if (wasInsert && !nowInsert) {
    if (w.changeKeys) w.lastChange = [...w.changeKeys, key]
    const start = w.changeStart ?? before
    if (w.text !== start.text) pushUndo(w, start)
    w.changeStart = null
    w.changeKeys = null
    return
  }
  // NORMAL / VISUAL のコマンド
  if (env.meta.undid || w.text === before.text) return
  pushUndo(w, before)
  if (fromMode === 'normal' && env.meta.cmdKeys) w.lastChange = [...env.meta.cmdKeys]
}

/** queue を空になるまで処理する。remap の項目はここでマッピングを当てる */
function drain(w: Work, env: Env, ctx: EngineCtx): void {
  const q = env.queue
  let guard = 0
  while (q.length > 0) {
    if (++guard > 100_000) {
      // 自分自身を呼ぶマクロなどで止まらないときの保険
      q.length = 0
      bell(env)
      return
    }
    const head = q[0]!
    const mode = head.remap ? mapModeOf(w) : null
    if (mode) {
      // 先頭から続く remap の項目だけを見る
      let n = 0
      while (n < q.length && q[n]!.remap) n++
      const m = longestMatch(ctx.maps[mode], q.slice(0, n).map(x => x.key))
      if (m) {
        const depth = (head.depth ?? 0) + 1
        if (depth > MAX_DEPTH) {
          q.length = 0
          bell(env)
          return
        }
        // 右辺が左辺で始まるときは、その部分を再マッピングしない（vim と同じ）
        const protect = rhsStartsWithLhs(m) ? m.lhs.length : 0
        const items: QueueItem[] = m.rhs.map((key, k) => ({ key, remap: !m.noremap && k >= protect, depth }))
        q.splice(0, m.lhs.length, ...items)
        continue
      }
    }
    q.shift()
    coreKey(w, env, head.key)
  }
}

function newEnv(ctx: EngineCtx): Env {
  return { options: ctx.options, effects: [], queue: [], meta: { cmdKeys: null, undid: false } }
}

function finish(w: Work, effects: Effect[]): FeedResult {
  return { state: w, effects }
}

/** 打鍵を1つ処理する。now はミリ秒（マッピングの保留の期限に使う） */
export function feed(state: VimState, key: Key, now: number, ctx: EngineCtx = DEFAULT_CTX): FeedResult {
  const w = toWork(state)
  const env = newEnv(ctx)
  // マクロの記録は、マッピングを展開する前の打鍵を残す（止める q も入り、normal.ts が除く）
  if (w.recording) w.recording = { ...w.recording, keys: [...w.recording.keys, key] }
  const mode = mapModeOf(w)
  if (!mode) {
    env.queue.push({ key, remap: false })
  } else {
    const buf = [...w.mapBuf, key]
    const { longer } = lookup(ctx.maps[mode], buf)
    if (longer) {
      w.mapBuf = buf
      if (w.mapBuf.length === 1) w.mapSince = now
      env.effects.push({ type: 'timeout', at: w.mapSince + ctx.options.timeoutlen })
      return finish(w, env.effects)
    }
    w.mapBuf = []
    env.queue.push(...buf.map(k => ({ key: k, remap: true })))
  }
  drain(w, env, ctx)
  return finish(w, env.effects)
}

/** マッピングの保留の期限が来た。保留していたキーを、一致する範囲で確定する */
export function timeout(state: VimState, now: number, ctx: EngineCtx = DEFAULT_CTX): FeedResult {
  if (state.mapBuf.length === 0 || now < state.mapSince + ctx.options.timeoutlen) return { state, effects: [] }
  const w = toWork(state)
  const env = newEnv(ctx)
  env.queue.push(...w.mapBuf.map(k => ({ key: k, remap: true })))
  w.mapBuf = []
  drain(w, env, ctx)
  return finish(w, env.effects)
}

/**
 * キーとして届かない入力（貼り付け、IME の確定）を入れる。
 * NORMAL / VISUAL でも、区別できないので挿入として扱う（モード表示で気付ける）。
 */
export function feedText(state: VimState, text: string): VimState {
  if (text === '') return state
  const w = toWork(state)
  if (isInsertLike(w)) {
    if (!w.changeStart) w.changeStart = snapshot(w)
    insertExternal(w, text)
    return w
  }
  const before = snapshot(w)
  if (isVisual(w)) w.mode = 'normal'
  w.pending = []
  w.text = w.text.slice(0, w.cursor) + text + w.text.slice(w.cursor)
  const end = w.cursor + text.length
  w.cursor = clampNormal(w.text, end > 0 ? prevG(w.text, end) : 0)
  pushUndo(w, before)
  return w
}

/**
 * エンジンの外で入力欄が変わった（履歴の呼び出し、送信後のクリアなど）。
 * 中身とカーソルを合わせ、途中のコマンドを捨てる。undo の記録は残す。
 */
export function syncText(state: VimState, text: string, cursor: number): VimState {
  const w = toWork(state)
  w.text = text
  w.pending = []
  w.mapBuf = []
  if (isVisual(w) || w.mode === 'search') {
    w.mode = 'normal'
    w.searchInput = null
  }
  w.cursor = isInsertLike(w) ? Math.max(0, Math.min(cursor, text.length)) : clampNormal(text, Math.min(cursor, text.length))
  if (isInsertLike(w) && w.insert) w.insert = { ...w.insert, start: Math.min(w.insert.start, w.cursor) }
  return w
}

/** 送信やクリアのあと: 中身を合わせ、INSERT の新しい入力として始める（undo と . の記録は持ち越さない） */
export function restartInsert(s: VimState, text: string, cursor: number): VimState {
  const t = syncText(s, text, cursor)
  return { ...t, mode: 'insert', insert: null, changeStart: null, changeKeys: null, cursor: Math.min(cursor, text.length) }
}

export { initialState, isInsertLike, isVisual } from './types'
export type { VimState, Effect, Key, Options } from './types'
export { fromClientKey, formatKeys } from './keys'
export { setClipboard } from './registers'
