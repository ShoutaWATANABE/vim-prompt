import { expect, test } from 'claude-code/testing'
import { DEFAULT_COLORS, loadSync, parseDump, unsupported, type Cached, type SyncIo } from '../src/sync/sync'
import { REAL_DUMP } from './fixtures/dump'
import { run } from './helpers'

const SMALL = {
  version: 1,
  leader: ' ',
  options: { timeoutlen: 500, shiftwidth: 0, expandtab: true, tabstop: 4, ignorecase: true, smartcase: true, clipboard: 'unnamedplus' },
  keymaps: [{ mode: 'n', lhs: 'H', rhs: '^', noremap: true, expr: false }],
  highlights: { Visual: { bg: '#112233' }, Cursor: null },
}

function io(over: Partial<SyncIo> & { saved?: Cached[] }): SyncIo {
  return {
    run: over.run ?? (async () => JSON.stringify(SMALL)),
    load: over.load ?? (async () => undefined),
    save: over.save ?? (async c => void over.saved?.push(c)),
    now: over.now ?? (async () => 42),
  }
}

test('parseDump は設定の読み込み中に出た行を飛ばし、最後の JSON の行を読む', async () => {
  const d = parseDump(`Error: something\n${JSON.stringify(SMALL)}\n`)
  expect(d?.options.timeoutlen).toBe(500)
  expect(d?.keymaps.length).toBe(1)
  expect(parseDump('not json')).toBe(null)
  expect(parseDump({ version: 2 })).toBe(null)
})

test('nvim から取れたら保存し、設定と色に変える', async () => {
  const saved: Cached[] = []
  const s = await loadSync(io({ saved }))
  expect(s.source).toBe('nvim')
  expect(saved.length).toBe(1)
  expect(s.ctx.options.shiftwidth).toBe(4) // shiftwidth=0 は tabstop
  expect(s.ctx.options.unnamedplus).toBe(true)
  expect(s.colors.visual.bg).toBe('#112233')
  expect(s.colors.cursor).toEqual(DEFAULT_COLORS.cursor) // 取れなかった色は既定値
  expect(run('ab |cd', 'H', s.ctx)).toBe('|ab cd')
})

test('時刻が取れなくても、nvim から取れた値は使う', async () => {
  const saved: Cached[] = []
  const s = await loadSync(io({ saved, now: async () => Promise.reject(new Error('no clock')) }))
  expect(s.source).toBe('nvim')
  expect(s.at).toBe(null)
  expect(saved.length).toBe(0)
})

test('nvim が失敗したら前回の値、それも無ければ既定値で動く', async () => {
  const fail = async () => {
    throw new Error('nvim not found')
  }
  const cached = await loadSync(io({ run: fail, load: async () => ({ at: 7, data: SMALL }) }))
  expect(cached.source).toBe('cache')
  expect(cached.at).toBe(7)
  expect(cached.error).toBe('nvim not found')
  expect(cached.mappings).toBe(1)

  const none = await loadSync(io({ run: fail }))
  expect(none.source).toBe('default')
  expect(none.mappings).toBe(0)
  expect(none.colors).toEqual(DEFAULT_COLORS)

  const broken = await loadSync(io({ run: fail, load: async () => ({ at: 1, data: { version: 9 } }) }))
  expect(broken.source).toBe('default')
})

test('実際の nvim の設定を取り込める', async () => {
  const s = await loadSync(io({ run: async () => REAL_DUMP }))
  expect(s.source).toBe('nvim')
  expect(s.ctx.options.timeoutlen).toBe(1000)
  expect(s.ctx.options.shiftwidth).toBe(2)
  expect(s.ctx.options.unnamedplus).toBe(true)
  expect(s.colors.modes.normal.bg).toBe('#dfff00')
  // 利用者のマッピング: H → ^、tt → Yp、INSERT の ff → <Esc>
  expect(run('ab |cd', 'H', s.ctx)).toBe('|ab cd')
  expect(run('a|b\nc', 'tt', s.ctx)).toBe('ab\n|ab\nc')
  // 通知の対象は、キーの表記を扱えないものだけ
  for (const b of unsupported(s.skipped)) expect(b.reason.startsWith('unsupported key')).toBe(true)
})
