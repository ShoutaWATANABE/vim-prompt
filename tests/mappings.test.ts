import { expect, test } from 'claude-code/testing'
import { compileKeymaps, type KeymapEntry } from '../src/engine/mappings'
import { DEFAULT_OPTIONS } from '../src/engine/types'
import { at, run, type } from './helpers'

function ctx(entries: KeymapEntry[]) {
  return { options: DEFAULT_OPTIONS, maps: compileKeymaps(entries, ' ').table }
}

test('noremap の右辺は他のマッピングを通らない', async () => {
  const c = ctx([
    { mode: 'n', lhs: 'x', rhs: 'dd', noremap: true },
    { mode: 'n', lhs: 'Q', rhs: 'x', noremap: true },
    { mode: 'n', lhs: 'R', rhs: 'x', noremap: false },
  ])
  expect(run('|ab\ncd', 'Q', c)).toBe('|b\ncd')
  expect(run('|ab\ncd', 'R', c)).toBe('|cd')
})

test('相互に再帰するマッピングは bell で止まる', async () => {
  const c = ctx([
    { mode: 'n', lhs: 'a', rhs: 'b', noremap: false },
    { mode: 'n', lhs: 'b', rhs: 'a', noremap: false },
  ])
  const r = type(at('|xy'), 'a', c)
  expect(r.effects.some(e => e.type === 'bell')).toBe(true)
  expect(r.state.text).toBe('xy')
})

test('右辺が左辺で始まるときは、その部分を展開しない', async () => {
  const c = ctx([{ mode: 'n', lhs: 'j', rhs: 'jx', noremap: false }])
  expect(run('|ab\ncd', 'j', c)).toBe('ab\n|d')
})

test('長い左辺を待つ間は保留し、期限で短い方を使う', async () => {
  const c = ctx([
    { mode: 'n', lhs: 'g', rhs: 'x', noremap: true },
    { mode: 'n', lhs: 'gq', rhs: 'dd', noremap: true },
  ])
  const pending = type(at('|abc'), 'g', c)
  // helpers の type は最後に期限を過ぎさせるので、保留の確認は feed の結果で見る
  expect(pending.state.text).toBe('bc')
  expect(run('|abc\nd', 'gq', c)).toBe('|d')
})

test('取り込みで捨てる理由', async () => {
  const { skipped } = compileKeymaps(
    [
      { mode: 'n', lhs: 'A', rhs: ':w<CR>', noremap: true },
      { mode: 'n', lhs: 'B', expr: 1, rhs: 'x' },
      { mode: 'n', lhs: 'C', callback: true },
      { mode: 'n', lhs: 'D', rhs: '<Plug>(foo)', noremap: false },
      { mode: 'c', lhs: 'E', rhs: 'x', noremap: true },
    ],
    ' ',
  )
  expect(skipped.map(s => s.lhs).sort()).toEqual(['A', 'B', 'C', 'D'])
})
