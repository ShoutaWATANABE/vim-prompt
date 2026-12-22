import { expect, test } from 'claude-code/testing'
import { UnsupportedKeyError, formatKeys, fromClientKey, parseKeys } from '../src/engine/keys'

test('マッピングの表記を Key の列にする', async () => {
  expect(parseKeys('ciw[<C-R><C-r>"]<Esc>')).toEqual(['c', 'i', 'w', '[', '<C-r>', '<C-r>', '"', ']', '<Esc>'])
  expect(parseKeys('A<CR><Esc>')).toEqual(['A', '<CR>', '<Esc>'])
  expect(parseKeys('<lt>a<Space>')).toEqual(['<', 'a', ' '])
  expect(parseKeys('<Leader>x', ' ')).toEqual([' ', 'x'])
  expect(parseKeys('<S-a><c-[>')).toEqual(['A', '<Esc>'])
})

test('<Cmd> や <Plug> は扱えない', async () => {
  expect(() => parseKeys('<Cmd>noh<CR>')).toThrow()
  expect(() => parseKeys('<Plug>(foo)')).toThrow()
  let token = ''
  try {
    parseKeys('<cmd>BufferNext<CR>')
  } catch (e) {
    if (e instanceof UnsupportedKeyError) token = e.token
  }
  expect(token).toBe('<cmd>')
})

test('ui.key のイベントを Key にする', async () => {
  expect(fromClientKey({ key: 'return' })).toBe('<CR>')
  expect(fromClientKey({ key: 'return', meta: true })).toBe('<M-CR>')
  expect(fromClientKey({ key: 'w', ctrl: true })).toBe('<C-w>')
  expect(fromClientKey({ key: 'escape' })).toBe('<Esc>')
  expect(fromClientKey({ key: 'あ' })).toBe('あ')
  expect(fromClientKey({ key: 'f13' })).toBe(null)
})

test('表記に戻す', async () => {
  expect(formatKeys(['<', 'a', '<CR>'])).toBe('<lt>a<CR>')
})
