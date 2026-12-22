import { expect, test } from 'claude-code/testing'
import { EMPTY_TABLE } from '../src/engine/mappings'
import { DEFAULT_OPTIONS } from '../src/engine/types'
import { at, run, show, type } from './helpers'

const NVIM = { options: { ...DEFAULT_OPTIONS, shiftwidth: 2, expandtab: true, tabstop: 4 }, maps: EMPTY_TABLE }

test('d と移動・テキストオブジェクト', async () => {
  expect(run('|foo bar baz', 'dw')).toBe('|bar baz')
  expect(run('|foo bar baz', '2dw')).toBe('|baz')
  expect(run('|foo bar baz', 'd2w')).toBe('|baz')
  expect(run('foo b|ar baz', 'diw')).toBe('foo | baz')
  expect(run('foo b|ar baz', 'daw')).toBe('foo |baz')
  expect(run('foo |bar', 'dw')).toBe('foo| ')
  expect(run('a|bc\ndef', 'dw')).toBe('|a\ndef')
  expect(run('x("a|b c")', 'di"')).toBe('x("|")')
  expect(run('x("a|b c")', 'da"')).toBe('x(|)')
  expect(run('f(a, (b|), c)', 'di(')).toBe('f(a, (|), c)')
  expect(run('f(a, (b), |c)', 'di(')).toBe('f(|)')
  expect(run('|abc def', 'd$')).toBe('|')
  expect(run('ab|c def', 'D')).toBe('a|b')
  expect(run('a|bc-def', 'dt-')).toBe('a|-def')
  expect(run('a|bc-def', 'df-')).toBe('a|def')
  expect(run('日本|語の文', 'x')).toBe('日本|の文')
  expect(run('a👍🏽|b', 'X')).toBe('a|b')
})

test('dd と行単位の範囲', async () => {
  expect(run('a\nb|b\nc', 'dd')).toBe('a\n|c')
  expect(run('a\nbb\n|c', 'dd')).toBe('a\n|bb')
  expect(run('a\n|b\nc\nd', '2dd')).toBe('a\n|d')
  expect(run('a\n|b\nc', 'dj')).toBe('|a')
  expect(run('|only', 'dd')).toBe('|')
  expect(run('a\n  |b\nc', 'yyp')).toBe('a\n  b\n  |b\nc')
})

test('c と INSERT', async () => {
  expect(run('|foo bar', 'cwxy<Esc>')).toBe('x|y bar')
  expect(run('|foo bar', 'cexy<Esc>')).toBe('x|y bar')
  expect(run('f|oo bar', 'ciwあ<Esc>')).toBe('|あ bar')
  expect(run('  fo|o\nx', 'ccz<Esc>')).toBe('  |z\nx')
  expect(run('ab|cd', 'Cz<Esc>')).toBe('ab|z')
  expect(run('ab|cd', 'sz<Esc>')).toBe('ab|zd')
  expect(run('ab|cd', 'Sz<Esc>')).toBe('|z')
})

test('y と p P', async () => {
  expect(run('|foo bar', 'ywP')).toBe('foo| foo bar')
  expect(run('|foo bar', 'yw$p')).toBe('foo barfoo| ')
  expect(run('a|b\nc', 'yyjp')).toBe('ab\nc\n|ab')
  expect(run('a|b\nc', 'yyjP')).toBe('ab\n|ab\nc')
  expect(run('|ab', 'yl3p')).toBe('aaa|ab')
  expect(run('|a\nb', 'Yp')).toBe('a\n|a\nb')
  expect(run('|ab', 'xp')).toBe('b|a')
  expect(run('|abc', '"ayll"byl"ap"bp')).toBe('aba|bc')
})

test('大文字小文字とインデント', async () => {
  expect(run('|abc Def', 'g~w')).toBe('|ABC Def')
  expect(run('|abc Def', 'gUiw')).toBe('|ABC Def')
  expect(run('|ABC Def', 'guu')).toBe('|abc def')
  expect(run('|aB', '~~')).toBe('A|b')
  expect(show(type(at('|a\nb'), '>j', NVIM).state)).toBe('  |a\n  b')
  expect(show(type(at('    |a'), '<<', NVIM).state)).toBe('  |a')
})

test('r J <C-a>', async () => {
  expect(run('|abc', 'rx')).toBe('|xbc')
  expect(run('|abc', '2rx')).toBe('x|xc')
  expect(run('|abc', '4rx')).toBe('|abc')
  expect(run('|a\n  b\nc', 'J')).toBe('a| b\nc')
  expect(run('|a\n  b\nc', '3J')).toBe('a b| c')
  expect(run('|a\n  b', 'gJ')).toBe('a|  b')
  expect(run('|f(\n)', 'J')).toBe('f(|)')
  expect(run('x |9 y', '<C-a>')).toBe('x 1|0 y')
  expect(run('|x -1', '3<C-a>')).toBe('x |2')
  expect(run('|x 5', '<C-x><C-x>')).toBe('x |3')
})

test('undo / redo と .', async () => {
  expect(run('|foo bar baz', 'dwdwu')).toBe('|bar baz')
  expect(run('|foo bar baz', 'dwdwuu')).toBe('|foo bar baz')
  expect(run('|foo bar baz', 'dwdwuu<C-r>')).toBe('|bar baz')
  expect(run('|foo bar baz', 'dw.')).toBe('|baz')
  expect(run('|a b c d', 'dw2.')).toBe('|d')
  expect(run('|a\nb\nc', 'Ax<Esc>j.')).toBe('ax\nb|x\nc')
  expect(run('|ab', 'ixy<Esc>u')).toBe('|ab')
  expect(run('|foo foo', 'cwbar<Esc>w.')).toBe('bar ba|r')
  expect(run('|a', '3ix<Esc>')).toBe('xx|xa')
  expect(run('|a', 'ox<Esc>')).toBe('a\n|x')
  expect(run('|a', '2ox<Esc>')).toBe('a\nx\n|x')
})

test('マクロとマーク', async () => {
  expect(run('|a\nb\nc', 'qqA!<Esc>jq2@q')).toBe('a!\nb!\nc|!')
  expect(run('|a\nb\nc', 'qqA!<Esc>jq@q@@')).toBe('a!\nb!\nc|!')
  expect(run('a|bc\nd', "majd'a")).toBe('|')
  // 終わりが行頭になる exclusive な移動は、前の行末までの inclusive になる（:h o_v の例外）
  expect(run('a|bc\nd', 'majd`a')).toBe('|a\nd')
  expect(run('a|bc\nde', 'majld`a')).toBe('a|e')
})

test('REPLACE', async () => {
  expect(run('|abcd', 'Rxy<Esc>')).toBe('x|ycd')
  expect(run('|ab', 'Rxyz<Esc>')).toBe('xy|z')
  expect(run('|abcd', 'Rxy<BS><Esc>')).toBe('|xbcd')
})
