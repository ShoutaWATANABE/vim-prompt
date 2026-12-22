import { expect, test } from 'claude-code/testing'
import { copyCommand, pasteCommands } from '../src/clipboard'
import { enterSubmits, readEnterMode } from '../src/enter'
import { at, type } from './helpers'

test('submit では INSERT と NORMAL の Enter を送信に回す', async () => {
  expect(enterSubmits(at('ab|', 'insert'), '<CR>', 'submit')).toBe(true)
  expect(enterSubmits(at('a|b'), '<CR>', 'submit')).toBe(true)
  // Shift / Option つきと Ctrl+J は改行のまま
  for (const k of ['<S-CR>', '<M-CR>', '<C-j>', 'a']) expect(enterSubmits(at('ab|', 'insert'), k, 'submit')).toBe(false)
})

test('Enter を引数や確定に使う途中では送信しない', async () => {
  for (const keys of ['r', 'f', 'd', '/ab', 'v', 'i<C-r>']) {
    expect(enterSubmits(type(at('a|b'), keys).state, '<CR>', 'submit')).toBe(false)
  }
})

test('newline では Enter を送信に回さない', async () => {
  expect(enterSubmits(at('ab|', 'insert'), '<CR>', 'newline')).toBe(false)
  expect(enterSubmits(at('a|b'), '<CR>', 'newline')).toBe(false)
})

test('設定が無いか知らない値なら submit', async () => {
  expect(readEnterMode(undefined)).toBe('submit')
  expect(readEnterMode('x')).toBe('submit')
  expect(readEnterMode('newline')).toBe('newline')
})

test('OS ごとのクリップボードのコマンド', async () => {
  expect(copyCommand('macos')).toEqual(['pbcopy'])
  expect(copyCommand('linux')).toBe(null)
  expect(pasteCommands('linux').map(a => a[0])).toEqual(['wl-paste', 'xclip', 'xsel'])
  expect(pasteCommands('windows')).toEqual([])
})
