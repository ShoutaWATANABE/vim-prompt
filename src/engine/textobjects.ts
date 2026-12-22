// テキストオブジェクト: iw aw iW aW、引用符、括弧類。範囲は [start, end)。
import { BLANK, charClass, gIndex, graphemes, lineEnd, lineStart } from './text'
import type { Key } from './types'
import type { Parsed } from './motions'

export interface TextObjectSpec {
  readonly around: boolean
  readonly kind: string
}

export interface Range {
  readonly start: number
  readonly end: number
  readonly linewise: boolean
}

const KINDS = new Set(['w', 'W', '"', "'", '`', '(', ')', 'b', '[', ']', '{', '}', 'B', '<', '>', 'p'])

export function parseTextObject(keys: readonly Key[], i: number): Parsed<TextObjectSpec> {
  const k = keys[i]
  if (k !== 'i' && k !== 'a') return { status: 'invalid' }
  const kind = keys[i + 1]
  if (kind === undefined) return { status: 'incomplete' }
  if (!KINDS.has(kind)) return { status: 'invalid' }
  return { status: 'done', value: { around: k === 'a', kind }, next: i + 2 }
}

function wordObject(t: string, cursor: number, around: boolean, big: boolean, count: number): Range | null {
  const gs = graphemes(t)
  if (gs.length === 0) return null
  let k = Math.min(gIndex(gs, cursor), gs.length - 1)
  if (gs[k]!.g === '\n') return null
  const clsAt = (j: number) => charClass(gs[j]!.g, big)
  const runEnd = (j: number) => {
    const c = clsAt(j)
    while (j + 1 < gs.length && gs[j + 1]!.g !== '\n' && clsAt(j + 1) === c) j++
    return j
  }
  let a = k
  const c0 = clsAt(k)
  while (a > 0 && gs[a - 1]!.g !== '\n' && clsAt(a - 1) === c0) a--
  let b = runEnd(k)
  for (let n = 1; n < count && b + 1 < gs.length && gs[b + 1]!.g !== '\n'; n++) b = runEnd(b + 1)
  if (around) {
    if (c0 !== BLANK && b + 1 < gs.length && gs[b + 1]!.g !== '\n' && clsAt(b + 1) === BLANK) {
      b = runEnd(b + 1)
    } else if (c0 === BLANK && b + 1 < gs.length && gs[b + 1]!.g !== '\n') {
      b = runEnd(b + 1)
    } else {
      // 後ろに空白がなければ前の空白を含める
      while (a > 0 && gs[a - 1]!.g !== '\n' && clsAt(a - 1) === BLANK) a--
    }
  }
  const end = b + 1 < gs.length ? gs[b + 1]!.i : t.length
  return { start: gs[a]!.i, end, linewise: false }
}

function quoteObject(t: string, cursor: number, q: string, around: boolean): Range | null {
  const ls = lineStart(t, cursor)
  const le = lineEnd(t, cursor)
  const quotes: number[] = []
  for (let k = ls; k < le; k++) if (t[k] === q && t[k - 1] !== '\\') quotes.push(k)
  let open = -1
  let close = -1
  for (let p = 0; p + 1 < quotes.length; p += 2) {
    if (quotes[p]! <= cursor && cursor <= quotes[p + 1]!) {
      open = quotes[p]!
      close = quotes[p + 1]!
      break
    }
  }
  if (open < 0) {
    // カーソルより右で最初の対
    const after = quotes.filter(k => k > cursor)
    if (after.length < 2) return null
    open = after[0]!
    close = after[1]!
  }
  if (!around) return { start: open + 1, end: close, linewise: false }
  let end = close + 1
  let start = open
  if (end < le && (t[end] === ' ' || t[end] === '\t')) {
    while (end < le && (t[end] === ' ' || t[end] === '\t')) end++
  } else {
    while (start > ls && (t[start - 1] === ' ' || t[start - 1] === '\t')) start--
  }
  return { start, end, linewise: false }
}

const BRACKETS: Readonly<Record<string, readonly [string, string]>> = {
  '(': ['(', ')'],
  ')': ['(', ')'],
  b: ['(', ')'],
  '[': ['[', ']'],
  ']': ['[', ']'],
  '{': ['{', '}'],
  '}': ['{', '}'],
  B: ['{', '}'],
  '<': ['<', '>'],
  '>': ['<', '>'],
}

function bracketObject(t: string, cursor: number, kind: string, around: boolean, count: number): Range | null {
  const [open, close] = BRACKETS[kind]!
  let from = cursor
  let o = -1
  for (let n = 0; n < count; n++) {
    let depth = 0
    o = -1
    for (let k = from; k >= 0; k--) {
      if (t[k] === close && k !== from) depth++
      else if (t[k] === open) {
        if (depth === 0) {
          o = k
          break
        }
        depth--
      }
    }
    if (o < 0) return null
    from = o - 1
  }
  let depth = 0
  let c = -1
  for (let k = o + 1; k < t.length; k++) {
    if (t[k] === open) depth++
    else if (t[k] === close) {
      if (depth === 0) {
        c = k
        break
      }
      depth--
    }
  }
  if (c < 0) return null
  if (around) return { start: o, end: c + 1, linewise: false }
  let start = o + 1
  let end = c
  // 中身が改行で始まる / 終わるときは、その改行を含めない（ci{ で括弧の行を残す）
  if (t[start] === '\n') start++
  if (end > start && t[end - 1] === '\n') end--
  else if (end > start) {
    const ls = lineStart(t, end)
    if (ls > start && /^[ \t]*$/.test(t.slice(ls, end))) end = ls - 1
  }
  return { start, end: Math.max(start, end), linewise: false }
}

function paragraphObject(t: string, cursor: number, around: boolean): Range | null {
  const lines = t.split('\n')
  let off = 0
  const starts: number[] = []
  for (const l of lines) {
    starts.push(off)
    off += l.length + 1
  }
  let li = 0
  while (li + 1 < starts.length && starts[li + 1]! <= cursor) li++
  const blank = (k: number) => lines[k]!.trim() === ''
  const kind = blank(li)
  let a = li
  let b = li
  while (a > 0 && blank(a - 1) === kind) a--
  while (b + 1 < lines.length && blank(b + 1) === kind) b++
  if (around) while (b + 1 < lines.length && blank(b + 1) !== kind) b++
  const end = b + 1 < lines.length ? starts[b + 1]! : t.length
  return { start: starts[a]!, end, linewise: true }
}

export function runTextObject(spec: TextObjectSpec, t: string, cursor: number, count: number): Range | null {
  switch (spec.kind) {
    case 'w':
    case 'W':
      return wordObject(t, cursor, spec.around, spec.kind === 'W', count)
    case '"':
    case "'":
    case '`':
      return quoteObject(t, cursor, spec.kind, spec.around)
    case 'p':
      return paragraphObject(t, cursor, spec.around)
    default:
      return bracketObject(t, cursor, spec.kind, spec.around, count)
  }
}
