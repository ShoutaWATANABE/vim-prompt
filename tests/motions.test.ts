import { expect, test } from 'claude-code/testing'
import { run } from './helpers'

test('hjkl と表示列を保つ上下移動', async () => {
  expect(run('ab|c\nあいう\nx', 'j')).toBe('abc\nあ|いう\nx')
  expect(run('ab|c\nあいう\nx', 'jj')).toBe('abc\nあいう\n|x')
  expect(run('ab|c\nあいう\nx', 'jjk')).toBe('abc\nあ|いう\nx')
  expect(run('|abc', 'h')).toBe('|abc')
  expect(run('a|bc', '$')).toBe('ab|c')
  expect(run('|abcdef\nab\nabcdef', '$jj')).toBe('abcdef\nab\nabcde|f')
})

test('単語の移動（日本語・絵文字・記号）', async () => {
  expect(run('|foo bar.baz', 'w')).toBe('foo |bar.baz')
  expect(run('|foo bar.baz', 'ww')).toBe('foo bar|.baz')
  expect(run('|foo bar.baz', 'W')).toBe('foo |bar.baz')
  expect(run('|foo bar.baz', 'e')).toBe('fo|o bar.baz')
  expect(run('foo bar.ba|z', 'b')).toBe('foo bar.|baz')
  expect(run('foo bar.ba|z', 'B')).toBe('foo |bar.baz')
  expect(run('|日本語 👍🏽 ok', 'w')).toBe('日本語 |👍🏽 ok')
  expect(run('|日本語 👍🏽 ok', 'ww')).toBe('日本語 👍🏽 |ok')
  expect(run('|a\n\nb', 'w')).toBe('a\n|\nb')
  expect(run('abc d|ef', 'ge')).toBe('ab|c def')
})

test('行頭・行末・ファイルの先頭と末尾', async () => {
  expect(run('  ab|c', '0')).toBe('|  abc')
  expect(run('  ab|c', '^')).toBe('  |abc')
  expect(run('a\nb\n|c', 'gg')).toBe('|a\nb\nc')
  expect(run('|a\n  b\nc', 'G')).toBe('a\n  b\n|c')
  expect(run('|a\n  b\nc', '2G')).toBe('a\n  |b\nc')
})

test('f t ; , と %', async () => {
  expect(run('|a-b-c-d', 'f-')).toBe('a|-b-c-d')
  expect(run('|a-b-c-d', '2f-')).toBe('a-b|-c-d')
  expect(run('|a-b-c-d', 'f-;')).toBe('a-b|-c-d')
  expect(run('|a-b-c-d', 'f-;,')).toBe('a|-b-c-d')
  expect(run('|a-b-c-d', 't-')).toBe('|a-b-c-d')
  expect(run('|a-b-c-d', 't-;')).toBe('a-|b-c-d')
  expect(run('a-b-c-|d', 'F-')).toBe('a-b-c|-d')
  expect(run('|f(a, (b))', '%')).toBe('f(a, (b)|)')
  expect(run('f(a, (b)|)', '%')).toBe('f|(a, (b))')
  expect(run('|あ「い」う', 'fい')).toBe('あ「|い」う')
})

test('段落の移動', async () => {
  expect(run('|a\nb\n\nc\n\nd', '}')).toBe('a\nb\n|\nc\n\nd')
  expect(run('|a\nb\n\nc\n\nd', '}}')).toBe('a\nb\n\nc\n|\nd')
  expect(run('a\nb\n\nc\n\n|d', '{')).toBe('a\nb\n\nc\n|\nd')
})

test('検索', async () => {
  expect(run('|foo bar foo baz', '/foo<CR>')).toBe('foo bar |foo baz')
  expect(run('|foo bar foo baz', '/foo<CR>n')).toBe('|foo bar foo baz')
  expect(run('foo bar |foo baz', '?bar<CR>')).toBe('foo |bar foo baz')
  expect(run('|foo bar foo baz', '*')).toBe('foo bar |foo baz')
  expect(run('foo bar |foo baz', '#')).toBe('|foo bar foo baz')
  expect(run('|日本 語 日本', '*')).toBe('日本 語 |日本')
})
