// 移動コマンド。キー列を読み取る parseMotion と、位置を計算する runMotion に分ける。
import { findMatch, patternForWord } from './search'
import {
  BLANK,
  charAt,
  charClass,
  clampNormal,
  displayCol,
  firstNonBlank,
  gIndex,
  graphemes,
  lineCount,
  lineEnd,
  lineIndex,
  lineOffset,
  lineStart,
  nextG,
  offsetAtCol,
  prevG,
  type G,
} from './text'
import { keyToChar } from './keys'
import type { Key, Options, Search } from './types'

export interface MotionSpec {
  readonly name: string
  /** f t F T ' ` の対象の文字 */
  readonly arg?: string
}

export type Parsed<T> =
  | { readonly status: 'incomplete' }
  | { readonly status: 'invalid' }
  | { readonly status: 'done'; readonly value: T; readonly next: number }

const SINGLE = new Set([
  'h', 'j', 'k', 'l', '0', '^', '$', 'w', 'W', 'b', 'B', 'e', 'E', 'G', ';', ',', '%', '{', '}', 'n', 'N', '*', '#',
  '_', '-', '+', '|', ' ', '<Left>', '<Right>', '<Up>', '<Down>', '<BS>', '<Home>', '<End>', '<CR>', '<C-n>', '<C-p>',
])
const AFTER_G = new Set(['g', 'e', 'E', '*', '#', '_', 'j', 'k', '0', '^', '$', '<Up>', '<Down>'])
const WITH_ARG = new Set(['f', 't', 'F', 'T', "'", '`'])

/** keys[i] から移動を1つ読む */
export function parseMotion(keys: readonly Key[], i: number): Parsed<MotionSpec> {
  const k = keys[i]
  if (k === undefined) return { status: 'incomplete' }
  if (SINGLE.has(k)) return { status: 'done', value: { name: k }, next: i + 1 }
  if (WITH_ARG.has(k)) {
    const arg = keys[i + 1]
    if (arg === undefined) return { status: 'incomplete' }
    if (arg === '<Esc>') return { status: 'invalid' }
    return { status: 'done', value: { name: k, arg: keyToChar(arg) }, next: i + 2 }
  }
  if (k === 'g') {
    const k2 = keys[i + 1]
    if (k2 === undefined) return { status: 'incomplete' }
    if (AFTER_G.has(k2)) return { status: 'done', value: { name: `g${k2}` }, next: i + 2 }
    return { status: 'invalid' }
  }
  return { status: 'invalid' }
}

export interface MotionCtx {
  readonly text: string
  readonly cursor: number
  readonly count: number
  readonly hasCount: boolean
  readonly curswant: number | null
  /** オペレータ待ち（d c y など）のときの名前 */
  readonly op: string | null
  readonly lastFind: { readonly cmd: 'f' | 't' | 'F' | 'T'; readonly char: string } | null
  readonly search: Search | null
  readonly marks: Readonly<Record<string, number>>
  readonly options: Options
}

export interface MotionResult {
  readonly pos: number
  readonly linewise: boolean
  readonly inclusive: boolean
  /** 上下移動のあとに保つ表示列。undefined なら移動先から計算し直す */
  readonly curswant?: number | null
  /** ジャンプ（'' で戻れる位置を記録する） */
  readonly jump?: boolean
  readonly lastFind?: { readonly cmd: 'f' | 't' | 'F' | 'T'; readonly char: string }
  readonly search?: Search
}

const ex = (pos: number, extra: Partial<MotionResult> = {}): MotionResult => ({ pos, linewise: false, inclusive: false, ...extra })
const inc = (pos: number, extra: Partial<MotionResult> = {}): MotionResult => ({ pos, linewise: false, inclusive: true, ...extra })
const lw = (pos: number, extra: Partial<MotionResult> = {}): MotionResult => ({ pos, linewise: true, inclusive: false, ...extra })

function isEmptyLineAt(gs: readonly G[], k: number): boolean {
  return gs[k]?.g === '\n' && (k === 0 || gs[k - 1]!.g === '\n')
}

function cls(gs: readonly G[], k: number, big: boolean): number {
  return charClass(gs[k]!.g, big)
}

/** w / W: 次の単語の先頭の添字 */
function fwdWord(gs: readonly G[], k: number, big: boolean): number {
  const n = gs.length
  if (k >= n) return n
  if (gs[k]!.g !== '\n') {
    const c = cls(gs, k, big)
    if (c !== BLANK) while (k < n && gs[k]!.g !== '\n' && cls(gs, k, big) === c) k++
  } else if (isEmptyLineAt(gs, k)) {
    k++
    while (k < n && gs[k]!.g !== '\n' && cls(gs, k, big) === BLANK) k++
    return k
  }
  while (k < n) {
    if (gs[k]!.g === '\n') {
      k++
      if (k < n && gs[k]!.g === '\n') return k
      continue
    }
    if (cls(gs, k, big) === BLANK) {
      k++
      continue
    }
    break
  }
  return k
}

/** e / E: 単語の末尾の添字 */
function endWord(gs: readonly G[], k: number, big: boolean): number {
  const n = gs.length
  k++
  while (k < n && (gs[k]!.g === '\n' || cls(gs, k, big) === BLANK)) k++
  if (k >= n) return n - 1
  const c = cls(gs, k, big)
  while (k + 1 < n && gs[k + 1]!.g !== '\n' && cls(gs, k + 1, big) === c) k++
  return k
}

/** b / B: 前の単語の先頭の添字 */
function backWord(gs: readonly G[], k: number, big: boolean): number {
  if (k <= 0) return 0
  k--
  while (k > 0) {
    if (gs[k]!.g === '\n') {
      if (gs[k - 1]!.g === '\n') return k
      k--
      continue
    }
    if (cls(gs, k, big) === BLANK) {
      k--
      continue
    }
    break
  }
  if (gs[k]!.g === '\n') return k
  const c = cls(gs, k, big)
  if (c === BLANK) return k
  while (k > 0 && gs[k - 1]!.g !== '\n' && cls(gs, k - 1, big) === c) k--
  return k
}

/** ge / gE: 前の単語の末尾の添字 */
function backEnd(gs: readonly G[], k: number, big: boolean): number {
  if (k >= gs.length) k = gs.length - 1
  if (k <= 0) return 0
  if (gs[k]!.g !== '\n') {
    const c = cls(gs, k, big)
    if (c !== BLANK) while (k > 0 && gs[k - 1]!.g !== '\n' && cls(gs, k - 1, big) === c) k--
  }
  if (k === 0) return 0
  k--
  while (k > 0) {
    if (gs[k]!.g === '\n') {
      if (gs[k - 1]!.g === '\n') return k
      k--
      continue
    }
    if (cls(gs, k, big) === BLANK) {
      k--
      continue
    }
    break
  }
  return k
}

function posOf(gs: readonly G[], k: number, len: number): number {
  return k >= gs.length ? len : gs[k]!.i
}

function findInLine(t: string, cursor: number, cmd: 'f' | 't' | 'F' | 'T', ch: string, count: number, repeat: boolean): number | null {
  const ls = lineStart(t, cursor)
  const le = lineEnd(t, cursor)
  let pos = cursor
  for (let n = 0; n < count; n++) {
    if (cmd === 'f' || cmd === 't') {
      let from = nextG(t, pos)
      if (cmd === 't' && (n > 0 || repeat) && from < le) from = nextG(t, from)
      let found = -1
      for (let k = from; k < le; k = nextG(t, k)) {
        if (charAt(t, k) === ch) {
          found = k
          break
        }
      }
      if (found < 0) return null
      pos = cmd === 't' ? prevG(t, found) : found
    } else {
      let from = pos
      if (cmd === 'T' && (n > 0 || repeat) && from > ls) from = prevG(t, from)
      let found = -1
      for (let k = from; k > ls; ) {
        k = prevG(t, k)
        if (charAt(t, k) === ch) {
          found = k
          break
        }
      }
      if (found < 0) return null
      pos = cmd === 'T' ? nextG(t, found) : found
    }
  }
  return pos
}

const PAIRS: Readonly<Record<string, readonly [string, string, 1 | -1]>> = {
  '(': ['(', ')', 1],
  ')': ['(', ')', -1],
  '[': ['[', ']', 1],
  ']': ['[', ']', -1],
  '{': ['{', '}', 1],
  '}': ['{', '}', -1],
}

/** % : 行のカーソル以降で最初の括弧と対になる括弧 */
export function matchPair(t: string, cursor: number): number | null {
  const le = lineEnd(t, cursor)
  let k = cursor
  while (k < le && PAIRS[t[k]!] === undefined) k++
  if (k >= le) return null
  const [open, close, dir] = PAIRS[t[k]!]!
  let depth = 0
  for (let j = k; j >= 0 && j < t.length; j += dir) {
    if (t[j] === open) depth += dir
    else if (t[j] === close) depth -= dir
    if (depth === 0) return j
  }
  return null
}

function isBlankLine(t: string, ls: number): boolean {
  return lineEnd(t, ls) === ls
}

/** カーソル下（なければ行の右側）の単語 */
export function wordUnderCursor(t: string, cursor: number): { start: number; end: number } | null {
  const gs = graphemes(t)
  let k = gIndex(gs, cursor)
  while (k < gs.length && gs[k]!.g !== '\n' && charClass(gs[k]!.g, false) === BLANK) k++
  if (k >= gs.length || gs[k]!.g === '\n') return null
  const c = charClass(gs[k]!.g, false)
  let a = k
  let b = k
  while (a > 0 && gs[a - 1]!.g !== '\n' && charClass(gs[a - 1]!.g, false) === c) a--
  while (b + 1 < gs.length && gs[b + 1]!.g !== '\n' && charClass(gs[b + 1]!.g, false) === c) b++
  return { start: gs[a]!.i, end: posOf(gs, b + 1, t.length) }
}

/** 移動を実行する。動けないときは null */
export function runMotion(spec: MotionSpec, c: MotionCtx): MotionResult | null {
  const t = c.text
  const cur = c.cursor
  const n = c.count
  const ls = lineStart(t, cur)
  const le = lineEnd(t, cur)
  const line = lineIndex(t, cur)
  const lastLine = lineCount(t) - 1
  const vert = (target: number): MotionResult | null => {
    if (target === line && !c.op) return null
    const clamped = Math.max(0, Math.min(lastLine, target))
    const want = c.curswant ?? displayCol(t, cur)
    const pos = offsetAtCol(t, lineOffset(t, clamped), want, false)
    return lw(pos, { curswant: want })
  }
  const lineFirst = (target: number, extra: Partial<MotionResult> = {}): MotionResult =>
    lw(firstNonBlank(t, lineOffset(t, Math.max(0, Math.min(lastLine, target)))), extra)

  switch (spec.name) {
    case 'h':
    case '<Left>':
    case '<BS>': {
      let pos = cur
      for (let k = 0; k < n && pos > ls; k++) pos = prevG(t, pos)
      return pos === cur && !c.op ? null : ex(pos)
    }
    case 'l':
    case '<Right>':
    case ' ': {
      let pos = cur
      for (let k = 0; k < n; k++) {
        const nx = nextG(t, pos)
        if (pos >= le) break
        if (!c.op && nx >= le) break
        pos = nx
      }
      return pos === cur && !c.op ? null : ex(pos)
    }
    case 'j':
    case 'gj':
    case '<Down>':
    case '<C-n>':
      if (line + n > lastLine && line === lastLine) return null
      return vert(line + n)
    case 'k':
    case 'gk':
    case '<Up>':
    case '<C-p>':
      if (line === 0) return null
      return vert(line - n)
    case '0':
    case 'g0':
    case '<Home>':
      return ex(ls, { curswant: 0 })
    case '^':
    case 'g^':
      return ex(firstNonBlank(t, cur))
    case '$':
    case 'g$':
    case '<End>': {
      const target = lineOffset(t, Math.min(lastLine, line + n - 1))
      const tle = lineEnd(t, target)
      return inc(tle > target ? prevG(t, tle) : target, { curswant: Infinity })
    }
    case 'g_': {
      const target = lineOffset(t, Math.min(lastLine, line + n - 1))
      let k = lineEnd(t, target)
      while (k > target && (t[k - 1] === ' ' || t[k - 1] === '\t')) k--
      return inc(k > target ? prevG(t, k) : target)
    }
    case '|': {
      return ex(offsetAtCol(t, ls, n - 1, false), { curswant: n - 1 })
    }
    case '_':
      return lineFirst(line + n - 1)
    case '+':
    case '<CR>':
      if (line === lastLine) return null
      return lineFirst(line + n)
    case '-':
      if (line === 0) return null
      return lineFirst(line - n)
    case 'gg':
      return lineFirst(c.hasCount ? n - 1 : 0, { jump: true })
    case 'G':
      return lineFirst(c.hasCount ? n - 1 : lastLine, { jump: true })
    case 'w':
    case 'W': {
      const big = spec.name === 'W'
      const gs = graphemes(t)
      let k = gIndex(gs, cur)
      for (let s = 0; s < n; s++) {
        const before = k
        k = fwdWord(gs, k, big)
        // オペレータ付きで最後の単語が行末にあるときは、次の行へ渡らず行末で止める
        if (c.op && s === n - 1 && k < gs.length) {
          const fromLine = lineIndex(t, posOf(gs, before, t.length))
          if (lineIndex(t, gs[k]!.i) > fromLine && !isEmptyLineAt(gs, before)) {
            return ex(lineEnd(t, posOf(gs, before, t.length)))
          }
        }
      }
      const pos = posOf(gs, k, t.length)
      if (c.op) return ex(pos)
      return pos === cur ? null : ex(clampNormal(t, pos))
    }
    case 'e':
    case 'E': {
      const big = spec.name === 'E'
      const gs = graphemes(t)
      let k = gIndex(gs, cur)
      for (let s = 0; s < n; s++) k = endWord(gs, k, big)
      const pos = posOf(gs, k, t.length)
      return pos === cur ? null : inc(pos)
    }
    case 'b':
    case 'B': {
      const big = spec.name === 'B'
      const gs = graphemes(t)
      let k = gIndex(gs, cur)
      for (let s = 0; s < n; s++) k = backWord(gs, k, big)
      const pos = posOf(gs, k, t.length)
      return pos === cur ? null : ex(pos)
    }
    case 'ge':
    case 'gE': {
      const big = spec.name === 'gE'
      const gs = graphemes(t)
      let k = gIndex(gs, cur)
      for (let s = 0; s < n; s++) k = backEnd(gs, k, big)
      const pos = posOf(gs, k, t.length)
      return pos === cur ? null : inc(pos)
    }
    case 'f':
    case 't':
    case 'F':
    case 'T': {
      const cmd = spec.name
      const ch = spec.arg!
      const pos = findInLine(t, cur, cmd, ch, n, false)
      if (pos === null) return null
      const find = { cmd, char: ch } as const
      return cmd === 'f' || cmd === 't' ? inc(pos, { lastFind: find }) : ex(pos, { lastFind: find })
    }
    case ';':
    case ',': {
      if (!c.lastFind) return null
      const base = c.lastFind.cmd
      const flip: Record<string, 'f' | 't' | 'F' | 'T'> = { f: 'F', F: 'f', t: 'T', T: 't' }
      const cmd = spec.name === ';' ? base : flip[base]!
      const pos = findInLine(t, cur, cmd, c.lastFind.char, n, true)
      if (pos === null) return null
      return cmd === 'f' || cmd === 't' ? inc(pos) : ex(pos)
    }
    case '%': {
      const pos = matchPair(t, cur)
      return pos === null ? null : inc(pos, { jump: true })
    }
    case '}': {
      let l = line
      for (let s = 0; s < n; s++) {
        while (l < lastLine && isBlankLine(t, lineOffset(t, l))) l++
        while (l < lastLine && !isBlankLine(t, lineOffset(t, l))) l++
      }
      if (l === lastLine && !isBlankLine(t, lineOffset(t, l))) {
        const end = t.length
        return c.op ? ex(end, { jump: true }) : inc(clampNormal(t, end), { jump: true })
      }
      return ex(lineOffset(t, l), { jump: true })
    }
    case '{': {
      let l = line
      for (let s = 0; s < n; s++) {
        while (l > 0 && isBlankLine(t, lineOffset(t, l))) l--
        while (l > 0 && !isBlankLine(t, lineOffset(t, l))) l--
      }
      return ex(lineOffset(t, l), { jump: true })
    }
    case 'n':
    case 'N': {
      if (!c.search) return null
      const forward = spec.name === 'n' ? c.search.forward : !c.search.forward
      const pos = findMatch(t, cur, forward, c.search, c.options, n)
      return pos === null ? null : ex(pos, { jump: true, search: c.search })
    }
    case '*':
    case '#':
    case 'g*':
    case 'g#': {
      const w = wordUnderCursor(t, cur)
      if (!w) return null
      const whole = !spec.name.startsWith('g')
      const forward = spec.name.endsWith('*')
      const search: Search = { pattern: patternForWord(t.slice(w.start, w.end), whole), forward }
      // * は単語の先頭から探す（カーソルが単語の途中でも次の一致へ進む）
      const pos = findMatch(t, forward ? w.start : w.start, forward, search, { ...c.options, smartcase: false }, n)
      return pos === null ? null : ex(pos, { jump: true, search })
    }
    case "'":
    case '`': {
      const mark = spec.arg === '`' ? "'" : spec.arg!
      const at = c.marks[mark]
      if (at === undefined) return null
      const pos = Math.min(at, t.length)
      return spec.name === "'" ? lw(firstNonBlank(t, pos), { jump: true }) : ex(clampNormal(t, pos), { jump: true })
    }
    default:
      return null
  }
}
