import { expect, test } from 'claude-code/testing'
import { displayCol, graphemes, nextG, prevG, widthOf } from '../src/engine/text'

test('全角と絵文字は表示幅 2', async () => {
  expect(widthOf('a')).toBe(1)
  expect(widthOf('あ')).toBe(2)
  expect(widthOf('👍🏽')).toBe(2)
  expect(displayCol('aあ👍🏽b', 'aあ👍🏽'.length)).toBe(5)
})

test('書記素の単位で進む・戻る', async () => {
  const t = 'a👍🏽b👨‍👩‍👧c'
  expect(nextG(t, 1)).toBe(1 + '👍🏽'.length)
  expect(prevG(t, t.length - 1)).toBe(t.length - 1 - '👨‍👩‍👧'.length)
  expect(graphemes(t).map(g => g.g)).toEqual(['a', '👍🏽', 'b', '👨‍👩‍👧', 'c'])
})
