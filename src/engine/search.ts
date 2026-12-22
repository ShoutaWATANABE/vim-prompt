// / ? n N * # の検索。パターンは vim の正規表現ではなく文字どおりに探す（\< \> だけ単語境界として読む）。
import type { Options, Search } from './types'

const WORD_BEFORE = '(?<![\\p{L}\\p{N}_])'
const WORD_AFTER = '(?![\\p{L}\\p{N}_])'

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
}

/** / で打った文字列 → 正規表現のソース */
export function patternFromInput(input: string): string {
  // \V（very nomagic）はもともと文字どおりに探すので、外すだけでよい
  if (input.startsWith('\\V')) input = input.slice(2)
  let out = ''
  for (let k = 0; k < input.length; k++) {
    const ch = input[k]!
    if (ch === '\\' && (input[k + 1] === '<' || input[k + 1] === '>')) {
      out += input[k + 1] === '<' ? WORD_BEFORE : WORD_AFTER
      k++
    } else {
      out += escape(ch)
    }
  }
  return out
}

/** * #（whole=true）と g* g#（whole=false）のパターン */
export function patternForWord(word: string, whole: boolean): string {
  return whole ? `${WORD_BEFORE}${escape(word)}${WORD_AFTER}` : escape(word)
}

export function compile(s: Search, o: Options): RegExp | null {
  const visible = s.pattern.replace(/\\./g, '').replace(/\(\?<?[!=][^)]*\)/g, '')
  const ic = o.ignorecase && !(o.smartcase && /\p{Lu}/u.test(visible))
  try {
    return new RegExp(s.pattern, ic ? 'giu' : 'gu')
  } catch {
    return null
  }
}

/** 一致する範囲すべて（[開始, 終了)）。空の一致は含めない */
export function allMatches(text: string, s: Search, o: Options): Array<readonly [number, number]> {
  const re = compile(s, o)
  if (!re) return []
  return [...text.matchAll(re)].filter(m => m[0].length > 0).map(m => [m.index, m.index + m[0].length] as const)
}

/** from から forward 方向に count 個目の一致の開始位置。端で折り返す。見つからなければ null */
export function findMatch(text: string, from: number, forward: boolean, s: Search, o: Options, count: number): number | null {
  const ms = allMatches(text, s, o)
  if (ms.length === 0) return null
  let pos = from
  for (let n = 0; n < count; n++) {
    if (forward) {
      const hit = ms.find(([a]) => a > pos) ?? ms[0]!
      pos = hit[0]
    } else {
      pos = (ms.findLast(([a]) => a < pos) ?? ms.at(-1)!)[0]
    }
  }
  return pos
}
