import { expect, test } from 'claude-code/testing'
import { at, run, show, type } from './helpers'

test('INSERT の編集キー', async () => {
  expect(run('|', 'abc def<C-w>x', undefined, 'insert')).toBe('abc x|')
  expect(run('|', '  abc<C-u>x', undefined, 'insert')).toBe('  x|')
  expect(run('|', '  ab<CR>c', undefined, 'insert')).toBe('  ab\n  c|')
  expect(run('|', 'ab<M-CR>c', undefined, 'insert')).toBe('ab\nc|')
  expect(run('|', 'ab<BS>c<Left>d', undefined, 'insert')).toBe('ad|c')
  expect(run('|', 'あい<BS>', undefined, 'insert')).toBe('あ|')
  expect(run('|ab', 'yiwA <C-r>"<Esc>')).toBe('ab a|b')
  expect(run('|ab', 'yiwA <C-r><C-r>"<Esc>')).toBe('ab a|b')
})

test('INSERT で扱わないキーは素通しする', async () => {
  const r = type(at('|', 'insert'), '<C-v>')
  expect(r.effects).toEqual([{ type: 'passthrough', key: '<C-v>' }])
})

test('i a I A o O と Esc の位置', async () => {
  expect(run('a|bc', 'ix<Esc>')).toBe('a|xbc')
  expect(run('a|bc', 'ax<Esc>')).toBe('ab|xc')
  expect(run('  a|bc', 'Ix<Esc>')).toBe('  |xabc')
  expect(run('a|bc', 'Ax<Esc>')).toBe('abc|x')
  expect(run('  a|bc', 'ox<Esc>')).toBe('  abc\n  |x')
  expect(run('  a|bc', 'Ox<Esc>')).toBe('  |x\n  abc')
  expect(run('a|bc', 'i<Esc>')).toBe('|abc')
})

test('VISUAL', async () => {
  expect(run('|foo bar', 'vld')).toBe('|o bar')
  expect(run('|foo bar', 'vey$p')).toBe('foo barfo|o')
  expect(run('a\n|b\nc', 'Vjd')).toBe('|a')
  expect(run('a\n|b\nc', 'Vy')).toBe('a\n|b\nc')
  expect(run('|foo bar', 'veU')).toBe('|FOO bar')
  expect(run('|foo bar', 'wyiw0vep')).toBe('ba|r bar')
  expect(run('|ab cd', 'vlo<Esc>')).toBe('|ab cd')
  expect(run('|ab cd', 'vec<Esc>')).toBe('| cd')
  expect(run('|ab\ncd', 'vjJ')).toBe('ab| cd')
  expect(run('|ab', 'vrx')).toBe('|xb')
  expect(run('|a b', 'vl<Esc>gvd')).toBe('|b')
  expect(run('|x\ny', 'Vj>')).toBe('\t|x\n\ty')
})

test('矩形 VISUAL', async () => {
  expect(run('|abc\ndef\nghi', '<C-v>jld')).toBe('|c\nf\nghi')
  expect(run('|abc\ndef', '<C-v>jIx<Esc>')).toBe('|xabc\nxdef')
  expect(run('|abc\ndef', '<C-v>j$Ax<Esc>')).toBe('abc|x\ndefx')
  expect(run('|あい\nうえ', '<C-v>jd')).toBe('|い\nえ')
})

test('検索の入力', async () => {
  const s = type(at('|foo bar'), '/ba').state
  expect(s.mode).toBe('search')
  expect(s.searchInput?.text).toBe('ba')
  expect(run('|foo bar', '/ba<Esc>')).toBe('|foo bar')
  expect(run('|foo bar', '/x<BS><BS>')).toBe('|foo bar')
  expect(run('|foo bar foo', 'd/bar<CR>')).toBe('|bar foo')
  expect(show(type(at('|a b a'), '*').state)).toBe('a b |a')
  expect(type(at('|a b a'), '*').state.hlsearch).toBe(true)
})
