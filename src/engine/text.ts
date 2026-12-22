// 文字列の上の位置の計算。位置は UTF-16 のオフセットだが、移動は書記素（日本語・絵文字・結合文字を1文字）単位で行う。

type Segmenter = { segment(s: string): Iterable<{ index: number }> }

const segmenter: Segmenter | null = (() => {
  const intl = (globalThis as { Intl?: { Segmenter?: new (l?: string, o?: { granularity: string }) => Segmenter } }).Intl
  return intl?.Segmenter ? new intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
})()

// Intl.Segmenter が無いときの近似: 結合文字・ZWJ 連結・異体字セレクタ・肌色修飾・国旗をまとめる
const FALLBACK =
  /\p{RI}\p{RI}|\r\n|(?:\P{M})(?:\p{M}|️|[\u{1F3FB}-\u{1F3FF}]|‍(?:\p{Extended_Pictographic}|\p{L}))*|[\s\S]/gu

/** 1行（改行を含まない文字列）の書記素の開始位置。末尾に line.length を足して返す */
export function graphemeStarts(line: string): number[] {
  const out: number[] = []
  if (segmenter) {
    for (const s of segmenter.segment(line)) out.push(s.index)
  } else {
    FALLBACK.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = FALLBACK.exec(line)) !== null) out.push(m.index)
  }
  out.push(line.length)
  return out
}

export function lineStart(t: string, i: number): number {
  return i <= 0 ? 0 : t.lastIndexOf('\n', i - 1) + 1
}

export function lineEnd(t: string, i: number): number {
  const j = t.indexOf('\n', i)
  return j < 0 ? t.length : j
}

/** i を含む行の番号（0 始まり） */
export function lineIndex(t: string, i: number): number {
  let n = 0
  for (let j = t.indexOf('\n'); j >= 0 && j < i; j = t.indexOf('\n', j + 1)) n++
  return n
}

export function lineCount(t: string): number {
  let n = 1
  for (let j = t.indexOf('\n'); j >= 0; j = t.indexOf('\n', j + 1)) n++
  return n
}

/** 行番号 → その行の先頭のオフセット。範囲外は最後の行 */
export function lineOffset(t: string, line: number): number {
  let off = 0
  for (let n = 0; n < line; n++) {
    const j = t.indexOf('\n', off)
    if (j < 0) return off
    off = j + 1
  }
  return off
}

/** i から始まる書記素の直後。行末（改行）では改行1文字ぶん進む */
export function nextG(t: string, i: number): number {
  if (i >= t.length) return t.length
  if (t[i] === '\n') return i + 1
  const ls = lineStart(t, i)
  const starts = graphemeStarts(t.slice(ls, lineEnd(t, i)))
  for (const s of starts) if (ls + s > i) return ls + s
  return lineEnd(t, i)
}

/** i の直前の書記素の開始位置 */
export function prevG(t: string, i: number): number {
  if (i <= 0) return 0
  if (t[i - 1] === '\n') return i - 1
  const ls = lineStart(t, i - 1)
  const starts = graphemeStarts(t.slice(ls, lineEnd(t, i - 1)))
  let prev = 0
  for (const s of starts) {
    if (ls + s >= i) break
    prev = s
  }
  return ls + prev
}

/** i から始まる書記素 */
export function charAt(t: string, i: number): string {
  return t.slice(i, nextG(t, i))
}

/** i を書記素の開始位置にそろえる（途中なら前へ） */
export function snapG(t: string, i: number): number {
  if (i <= 0) return 0
  if (i >= t.length) return t.length
  if (t[i] === '\n' || t[i - 1] === '\n') return i
  const ls = lineStart(t, i)
  const starts = graphemeStarts(t.slice(ls, lineEnd(t, i)))
  let best = 0
  for (const s of starts) if (ls + s <= i) best = s
  return ls + best
}

/** 書記素の表示幅（東アジアの全角と絵文字は 2） */
export function widthOf(g: string): number {
  const cp = g.codePointAt(0) ?? 0
  if (cp === 0x09) return 1
  if (/\p{Extended_Pictographic}/u.test(g) && (cp >= 0x1f000 || g.includes('️'))) return 2
  if (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3041 && cp <= 0x33ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xa000 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  ) {
    return 2
  }
  return 1
}

/** i の表示列（行頭から i までの幅） */
export function displayCol(t: string, i: number): number {
  const ls = lineStart(t, i)
  const line = t.slice(ls, lineEnd(t, i))
  const starts = graphemeStarts(line)
  let col = 0
  for (let k = 0; k + 1 < starts.length && ls + starts[k]! < i; k++) {
    col += widthOf(line.slice(starts[k]!, starts[k + 1]!))
  }
  return col
}

/**
 * 行頭 ls の行で、表示列 col に当たる書記素の開始位置。
 * pastEnd が false（NORMAL）なら最後の文字に止め、true（INSERT）なら行末まで行ける。
 */
export function offsetAtCol(t: string, ls: number, col: number, pastEnd: boolean): number {
  const le = lineEnd(t, ls)
  const line = t.slice(ls, le)
  const starts = graphemeStarts(line)
  let acc = 0
  for (let k = 0; k + 1 < starts.length; k++) {
    const w = widthOf(line.slice(starts[k]!, starts[k + 1]!))
    if (acc + w > col) return ls + starts[k]!
    acc += w
  }
  if (pastEnd || le === ls) return le
  return ls + starts[starts.length - 2]!
}

/** NORMAL での位置の補正: 空でない行の行末（改行の上）には置かない */
export function clampNormal(t: string, i: number): number {
  const c = snapG(t, Math.max(0, Math.min(i, t.length)))
  const ls = lineStart(t, c)
  const le = lineEnd(t, c)
  if (c >= le && le > ls) return prevG(t, le)
  return c
}

/** 行頭の空白を飛ばした最初の文字 */
export function firstNonBlank(t: string, i: number): number {
  const ls = lineStart(t, i)
  const le = lineEnd(t, i)
  let k = ls
  while (k < le && (t[k] === ' ' || t[k] === '\t')) k++
  return k < le ? k : le > ls ? prevG(t, le) : ls
}

// 単語の文字の種類。vim と同じく、日本語はひらがな・カタカナ・漢字を別の単語として扱う
export const BLANK = 0
export const PUNCT = 1
export const WORD = 2

export function charClass(g: string, big: boolean): number {
  if (g === ' ' || g === '\t' || g === '　' || g === '\n' || g === '') return BLANK
  if (big) return WORD
  const cp = g.codePointAt(0) ?? 0
  if (cp < 0x80) return /[A-Za-z0-9_]/.test(g) ? WORD : PUNCT
  if (cp >= 0x3040 && cp <= 0x309f) return 0x3040
  if ((cp >= 0x30a0 && cp <= 0x30ff) || (cp >= 0x31f0 && cp <= 0x31ff) || (cp >= 0xff66 && cp <= 0xff9f)) return 0x30a0
  if ((cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0xf900 && cp <= 0xfaff) || cp >= 0x20000) {
    return 0x4e00
  }
  if (cp >= 0x3000 && cp <= 0x303f) return 0x3000
  if (cp >= 0xff01 && cp <= 0xff5e) return /[\p{L}\p{N}]/u.test(g) ? 0xff21 : 0xff01
  if (/\p{Extended_Pictographic}/u.test(g)) return 3
  return /[\p{L}\p{N}\p{M}]/u.test(g) ? WORD : PUNCT
}

export interface G {
  /** 開始位置 */
  readonly i: number
  readonly g: string
}

let cacheText: string | null = null
let cacheG: G[] = []

/** 文字列全体の書記素（改行も1つの書記素）。同じ文字列には前回の結果を返す */
export function graphemes(t: string): readonly G[] {
  if (t === cacheText) return cacheG
  const out: G[] = []
  let ls = 0
  for (;;) {
    const le = lineEnd(t, ls)
    const line = t.slice(ls, le)
    const starts = graphemeStarts(line)
    for (let k = 0; k + 1 < starts.length; k++) out.push({ i: ls + starts[k]!, g: line.slice(starts[k]!, starts[k + 1]!) })
    if (le >= t.length) break
    out.push({ i: le, g: '\n' })
    ls = le + 1
  }
  cacheText = t
  cacheG = out
  return out
}

/** オフセット → graphemes() の添字。末尾は length */
export function gIndex(gs: readonly G[], i: number): number {
  let lo = 0
  let hi = gs.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (gs[mid]!.i < i) lo = mid + 1
    else hi = mid
  }
  return lo
}
