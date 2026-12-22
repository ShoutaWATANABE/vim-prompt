// フックのつなぎのテスト。テストからは ui.key と prompt.edit を起こせないので、
// ここでは起動時の取り込み・/vim-prompt・モードの表示を確かめる。キー操作の結果はエンジンのテストが受け持つ。
import { expect, mock, test, type Engine } from 'claude-code/testing'
import type { On, SessionInfo } from 'claude-code'
import { REAL_DUMP } from './fixtures/dump'

const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })

interface Seen {
  argv: string[][]
  env: Array<Record<string, string> | undefined>
  toasts: string[]
}

interface Host {
  platform?: 'macos' | 'linux' | 'windows'
  /** PATH に無いコマンド */
  missing?: readonly string[]
}

/** エンジン側の呼び出しを差し替える。nvim の出力は dump で、null なら nvim を失敗させる */
function engine(on: On, dump: string | null, store: Record<string, unknown> = {}, host: Host = {}): Seen {
  const seen: Seen = { argv: [], env: [], toasts: [] }
  mock.store(on, store)
  mock.clock(on, { now: 1_000 })
  on('process.run', (_$, e) => {
    seen.argv.push([...e.argv])
    seen.env.push(e.init?.env)
    if (e.argv[0] === 'sh') {
      return host.missing?.includes('nvim') ? { value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } : ok('/usr/bin/nvim\n')
    }
    if (host.missing?.includes(e.argv[0] ?? '')) return { deny: 'cannot start' }
    if (e.argv[0] === 'nvim') {
      if (dump === null) return { value: { exitCode: 1, stdout: '', stderr: 'E5113: boom', isStdoutTruncated: false, isStderrTruncated: false } }
      return ok(dump)
    }
    if (e.argv[0] === 'pbpaste') return ok('')
    return ok('')
  })
  on('session.info', () => ({ value: { platform: host.platform ?? 'macos' } as SessionInfo }))
  on('command.register', () => ({ value: { command: 'vim-prompt' } }))
  on('ui.toast', (_$, e) => {
    seen.toasts.push(e.text)
    return { value: undefined }
  })
  on('prompt.read', () => ({ value: { text: 'hello', cursor: 5 } }))
  on('prompt.paint', (_$, e) => ({ value: { isPainted: true, text: e.text ?? '', cursor: 0 } }))
  on('prompt.fill', () => ({ isFilled: true }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  return seen
}

/** /vim-prompt <args> を入力欄から打ったことにする */
function cmd($: Engine, args: string) {
  return $.command.run({ command: 'vim-prompt', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
}

/** ヒント行を描くときの props */
const HINT_PROPS = { isDraft: false, isWorking: false, hint: '? for shortcuts' }

/** ステータス行を描くときの props（statusline.sh と同じ2行） */
const STATUS_PROPS = { text: 'Opus 5.6\n~/dotfiles', isManaged: false, isWorking: false, maxRows: 5, columns: 100 }

const start = { cwd: '/', surface: 'terminal', isInteractive: true } as const

test('起動時に nvim を headless で走らせ、dump.lua の場所を渡す', async ($, on) => {
  const seen = engine(on, REAL_DUMP)
  await $.session.start(start)
  const i = seen.argv.findIndex(a => a[0] === 'nvim')
  expect(i >= 0).toBe(true)
  expect(seen.argv[i]).toContain('--headless')
  expect(seen.env[i]?.VIM_PROMPT_DUMP?.endsWith('/src/sync/dump.lua')).toBe(true)
  expect(seen.toasts.some(t => t.includes('could not sync from Neovim'))).toBe(false)

  const r = await cmd($, 'status')
  expect(r.text).toContain('synced from Neovim')
  expect(r.text).toContain('mappings')
})

test('nvim が失敗しても既定値で動き、理由を知らせる', async ($, on) => {
  const seen = engine(on, null)
  await $.session.start(start)
  expect(seen.toasts.some(t => t.includes('could not sync from Neovim'))).toBe(true)
  const r = await cmd($, '')
  expect(r.text).toContain('built-in defaults')
  expect(r.text).toContain('E5113')
})

test('前回の取り込み結果があれば、nvim が失敗してもそれを使う', async ($, on) => {
  engine(on, null, { cache: { at: 1, data: JSON.parse(REAL_DUMP) } })
  await $.session.start(start)
  const r = await cmd($, 'status')
  expect(r.text).toContain('last successful sync')
})

test('/vim-prompt off で無効になり、次の起動でも無効のまま', async ($, on) => {
  engine(on, REAL_DUMP)
  await $.session.start(start)
  const off = await cmd($, 'off')
  expect(off.text).toContain('off')

  await $.session.start(start)
  const r = await cmd($, 'status')
  expect(r.text).toContain('off')
  await cmd($, 'on')
  await $.session.start(start)
  expect((await cmd($, 'status')).text).toContain('vim-prompt: on')
})

test('知らない引数には使い方を返す', async ($, on) => {
  engine(on, REAL_DUMP)
  await $.session.start(start)
  const r = await cmd($, 'xyz')
  expect(r.text).toContain('Usage')
})

test('ターミナルではステータス行の上に、ほかではヒント行の先頭に、いまのモードを出す', async ($, on) => {
  engine(on, REAL_DUMP)
  await $.session.start(start)
  const status = await $.ui.mount({
    plugin: 'vim-prompt', surface: 'terminal', component: 'StatusLine',
    props: STATUS_PROPS,
  })
  expect((await status.find({ type: 'Text', text: /INSERT/ }))?.text.trim()).toBe('INSERT')
  await status.unmount()
  const terminalHint = await $.ui.mount({ plugin: 'vim-prompt', surface: 'terminal', component: 'PromptHint', props: HINT_PROPS })
  expect(await terminalHint.find({ type: 'Text', text: /INSERT/ })).toBeUndefined()
  await terminalHint.unmount()
  const hint = await $.ui.mount({ plugin: 'vim-prompt', surface: 'desktop', component: 'PromptHint', props: HINT_PROPS })
  expect((await hint.find({ type: 'Text', text: /INSERT/ }))?.text.trim()).toBe('INSERT')
  await hint.unmount()
})

test('モードはステータス行の上の独立した行に出し、行が足りないときだけ横に並べる', async ($, on) => {
  engine(on, REAL_DUMP)
  await $.session.start(start)
  const two = STATUS_PROPS.text
  for (const { text, maxRows, stacked } of [
    { text: two, maxRows: 5, stacked: true },
    { text: two, maxRows: 3, stacked: true },
    { text: two, maxRows: 2, stacked: false },
    { text: 'Opus 5.6', maxRows: 2, stacked: true },
  ]) {
    const status = await $.ui.mount({
      plugin: 'vim-prompt', surface: 'terminal', component: 'StatusLine',
      props: { ...STATUS_PROPS, text, maxRows },
    })
    const root = await status.find({ type: 'Box' })
    expect(root?.props.flexDirection === 'column').toBe(stacked)
    expect((await status.find({ type: 'Text', text: /INSERT/ }))?.text.trim()).toBe('INSERT')
    await status.unmount()
  }
})

test('nvim が入っていなければ、通知せずに既定値で動く', async ($, on) => {
  const seen = engine(on, null, {}, { missing: ['nvim'] })
  await $.session.start(start)
  expect(seen.toasts).toEqual([])
  expect(seen.argv.some(a => a[0] === 'nvim')).toBe(false)
  const r = await cmd($, 'status')
  expect(r.text).toContain('built-in defaults')
  expect(r.text).toContain('not found on PATH')
})

test('Linux では、入っているコマンドが見つかるまで候補を順に試す', async ($, on) => {
  const seen = engine(on, REAL_DUMP, {}, { platform: 'linux', missing: ['wl-paste'] })
  await $.session.start(start)
  for (let i = 0; i < 50 && !seen.argv.some(a => a[0] === 'xclip'); i++) await Promise.resolve()
  const tools = seen.argv.map(a => a[0])
  expect(tools).toContain('wl-paste')
  expect(tools).toContain('xclip')
  expect(tools.includes('xsel')).toBe(false)
  expect(tools.includes('pbpaste')).toBe(false)
})

test('Enter の既定は送信', async ($, on) => {
  engine(on, REAL_DUMP)
  await $.session.start(start)
  expect((await cmd($, 'status')).text).toContain('Enter: submits')
})

test('設定 enter=newline で Enter を改行に使う', { options: { enter: 'newline' } }, async ($, on) => {
  engine(on, REAL_DUMP)
  await $.session.start(start)
  expect((await cmd($, 'status')).text).toContain('Enter: inserts a newline')
})
