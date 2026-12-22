// ユーザーの nvim の keymaps.lua（nvim_get_keymap 形式）を取り込み、実際に打って確かめる
import { expect, test } from 'claude-code/testing'
import { compileKeymaps, type KeymapEntry } from '../src/engine/mappings'
import { DEFAULT_OPTIONS } from '../src/engine/types'
import { at, run, show, type } from './helpers'

const HL = '<Cmd>lua require("hlslens").start()<CR>'
const n = (lhs: string, rhs: string, noremap = true): KeymapEntry => ({ mode: 'n', lhs, rhs, noremap })

const ENTRIES: KeymapEntry[] = [
  n('FF', '<C-W>'),
  { mode: 'i', lhs: 'ff', rhs: '<Esc>', noremap: true },
  { mode: 'v', lhs: 'ff', rhs: '<Esc>', noremap: true },
  n('<CR>', 'A<CR><Esc>'),
  n('MM', 'ddkkp'),
  n('mm', 'ddp'),
  n('tt', 'Yp'),
  { mode: 'v', lhs: 'tt', rhs: 'yP', noremap: true },
  n('<C-J>', `g*${HL}`),
  n('<C-K>', `g#${HL}`),
  n('>', '<C-W>5>'),
  n('<', '<C-W>5<'),
  n('<F3>', ':set hlsearch!<CR>'),
  n('noh', '<Cmd>noh<CR>'),
  n('tab', ':set expandtab<CR>:retab<CR>:w<CR>'),
  { mode: ' ', lhs: 'H', rhs: '^', noremap: true },
  { mode: ' ', lhs: 'L', rhs: '$', noremap: true },
  n('[[', 'ciw[<C-R><C-R>"]<Esc>'),
  n('{{', 'ciw{<C-R><C-R>"}<Esc>'),
  n('((', 'ciw(<C-R><C-R>")<Esc>'),
  n('""', 'ciw"<C-R><C-R>""<Esc>'),
  n("''", 'ciw\'<C-R><C-R>"\'<Esc>'),
  n('<Tab>', '<Cmd>BufferNext<CR>'),
  n('<S-Tab>', '<Cmd>BufferPrevious<CR>'),
  n(' 1', '<Cmd>BufferGoto 1<CR>'),
  n(' bd', '<Cmd>BufferClose<CR>'),
  n('gcc', '', true),
  n('ww', 'gcc', false),
  { mode: 'v', lhs: 'ww', rhs: 'gc', noremap: false },
  n('Y', 'y$'),
]
// gcc は nvim では lua の callback（rhs なし）
const withCallback = ENTRIES.map(e => (e.lhs === 'gcc' ? { mode: e.mode, lhs: e.lhs, callback: true } : e))

const { table, skipped } = compileKeymaps(withCallback, ' ')
const CTX = { options: { ...DEFAULT_OPTIONS, shiftwidth: 2, expandtab: true, tabstop: 4 }, maps: table }

test('使えないマッピングは理由つきで捨てる', async () => {
  const lhs = new Set(skipped.map(s => s.lhs))
  for (const k of ['FF', '>', '<', 'tab', '<Tab>', '<S-Tab>', ' 1', ' bd', '<F3>', 'ww', 'gcc']) {
    expect(lhs.has(k)).toBe(true)
  }
  for (const k of ['ff', 'mm', 'MM', 'tt', 'H', 'L', 'noh', '<C-J>', 'Y']) expect(lhs.has(k)).toBe(false)
})

test('ff で INSERT と VISUAL を抜ける', async () => {
  expect(run('a|b', 'ixyff', CTX)).toBe('ax|yb')
  expect(type(at('a|b'), 'ixyff', CTX).state.mode).toBe('normal')
  expect(type(at('|ab'), 'vlff', CTX).state.mode).toBe('normal')
  // f だけ打って待つと、文字として入る
  expect(run('|', 'if', CTX, 'normal')).toBe('f|')
})

test('<CR> は行のどこからでも改行する', async () => {
  expect(run('a|bc\nd', '<CR>', CTX)).toBe('abc\n|\nd')
})

test('mm / MM で行を入れ替え、tt で複製する', async () => {
  expect(run('|a\nb\nc', 'mm', CTX)).toBe('b\n|a\nc')
  expect(run('a\nb\n|c', 'MM', CTX)).toBe('a\n|c\nb')
  expect(run('a\n|b', 'tt', CTX)).toBe('a\nb\n|b')
  expect(run('|ab', 'vltt', CTX)).toBe('a|bab')
})

test('囲む（[[ {{ (( "" \'\'）', async () => {
  expect(run('x fo|o y', '[[', CTX)).toBe('x [foo|] y')
  expect(run('x fo|o y', '{{', CTX)).toBe('x {foo|} y')
  expect(run('x fo|o y', '((', CTX)).toBe('x (foo|) y')
  expect(run('x fo|o y', '""', CTX)).toBe('x "foo|" y')
  expect(run("x fo|o y", "''", CTX)).toBe("x 'foo|' y")
  expect(run('x 日本|語 y', '((', CTX)).toBe('x (日本語|) y')
})

test('H / L と Y', async () => {
  expect(run('  ab|c', 'H', CTX)).toBe('  |abc')
  expect(run('  |abc', 'L', CTX)).toBe('  ab|c')
  expect(run('|  abc', 'vLd', CTX)).toBe('|')
  expect(run('a|bc', 'Y$p', CTX)).toBe('abcb|c')
})

test('<C-j> / <C-k> と noh', async () => {
  const s = type(at('|foo bar foobar foo'), '<C-j>', CTX).state
  expect(show(s)).toBe('foo bar |foobar foo')
  expect(s.hlsearch).toBe(true)
  expect(type(at('|foo bar foo'), '<C-j>noh', CTX).state.hlsearch).toBe(false)
  expect(run('foo bar |foo', '<C-k>', CTX)).toBe('|foo bar foo')
})
