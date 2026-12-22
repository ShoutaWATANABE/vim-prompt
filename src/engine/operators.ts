// オペレータ（d c y gu gU g~ > <）と、貼り付け（p P）・置換（r）・連結（J）。
import { newInsert, setMark, type Env, type Work } from './history'
import { readRegister, writeRegister } from './registers'
import {
  clampNormal,
  displayCol,
  firstNonBlank,
  graphemeStarts,
  lineCount,
  lineEnd,
  lineIndex,
  lineOffset,
  lineStart,
  nextG,
  offsetAtCol,
  prevG,
  widthOf,
} from './text'
import type { Register } from './types'

/** 文字単位・行単位の範囲。[start, end)。行単位のときは行頭から行末（改行を含まない） */
export interface OpRange {
  readonly start: number
  readonly end: number
  readonly linewise: boolean
}

/** 矩形の範囲。列は表示列で、right は含む */
export interface BlockRange {
  readonly firstLine: number
  readonly lastLine: number
  readonly left: number
  readonly right: number
  /** $ で各行の行末まで */
  readonly toEnd: boolean
}

export interface Segment {
  readonly start: number
  readonly end: number
  /** 行が left より短い */
  readonly short: boolean
  readonly lineStart: number
}

export const OPERATORS = new Set(['d', 'c', 'y', '>', '<', 'g~', 'gu', 'gU'])

/** 行単位の範囲を、行頭から行末までに広げる */
export function toLines(t: string, start: number, end: number): OpRange {
  return { start: lineStart(t, start), end: lineEnd(t, Math.max(start, end)), linewise: true }
}

/** 矩形の各行の範囲 */
export function blockSegments(t: string, b: BlockRange): Segment[] {
  const out: Segment[] = []
  for (let l = b.firstLine; l <= b.lastLine; l++) {
    const ls = lineOffset(t, l)
    const le = lineEnd(t, ls)
    const line = t.slice(ls, le)
    const starts = graphemeStarts(line)
    let col = 0
    let s = -1
    let e = -1
    for (let k = 0; k + 1 < starts.length; k++) {
      const w = widthOf(line.slice(starts[k]!, starts[k + 1]!))
      if (s < 0 && col + w > b.left) s = ls + starts[k]!
      if (s >= 0 && (b.toEnd || col <= b.right)) e = ls + starts[k + 1]!
      col += w
      if (!b.toEnd && col > b.right) break
    }
    if (s < 0) out.push({ start: le, end: le, short: true, lineStart: ls })
    else out.push({ start: s, end: Math.max(s, e), short: false, lineStart: ls })
  }
  return out
}

function replaceRange(w: Work, start: number, end: number, text: string): void {
  w.text = w.text.slice(0, start) + text + w.text.slice(end)
}

/** 行単位の削除の範囲（改行も含める）と、削除後にカーソルを置く位置 */
function lineDeleteSpan(t: string, r: OpRange): { start: number; end: number } {
  if (r.end < t.length) return { start: r.start, end: r.end + 1 }
  // 最後の行を含むときは、前の行の改行を消す
  return { start: Math.max(0, r.start - 1), end: r.end }
}

function shiftLine(line: string, dir: 1 | -1, times: number, env: Env): string {
  const m = /^[ \t]*/.exec(line)![0]
  if (line.length === m.length && dir > 0) return line
  let width = 0
  for (const ch of m) width = ch === '\t' ? (Math.floor(width / env.options.tabstop) + 1) * env.options.tabstop : width + 1
  const sw = env.options.shiftwidth
  const target = dir > 0 ? (Math.floor(width / sw) + times) * sw : Math.max(0, (Math.ceil(width / sw) - times) * sw)
  const indent = env.options.expandtab
    ? ' '.repeat(target)
    : '\t'.repeat(Math.floor(target / env.options.tabstop)) + ' '.repeat(target % env.options.tabstop)
  return indent + line.slice(m.length)
}

function changeCase(s: string, op: string): string {
  if (op === 'gu') return s.toLowerCase()
  if (op === 'gU') return s.toUpperCase()
  let out = ''
  for (const ch of s) {
    const up = ch.toUpperCase()
    out += ch === up ? ch.toLowerCase() : up
  }
  return out
}

/** INSERT を始める */
export function startInsert(w: Work, pos: number, count = 1, extra: Parameters<typeof newInsert>[2] = {}): void {
  w.cursor = pos
  w.mode = 'insert'
  w.insert = newInsert(pos, count, extra)
  w.curswant = null
}

/**
 * 文字単位・行単位の範囲にオペレータを当てる。
 * times は > < の回数（VISUAL の 3>）。
 */
export function applyOperator(w: Work, env: Env, op: string, r: OpRange, reg: string | null, times = 1): void {
  const t = w.text
  const text = t.slice(r.start, r.end)
  const regValue: Register = { text, kind: r.linewise ? 'line' : 'char' }
  switch (op) {
    case 'y': {
      w.registers = writeRegister(w.registers, reg, regValue, 'yank', env.options, env.effects)
      if (!r.linewise) w.cursor = r.start
      else if (lineIndex(t, r.start) < lineIndex(t, w.cursor)) w.cursor = offsetAtCol(t, r.start, displayCol(t, w.cursor), false)
      w.cursor = clampNormal(w.text, w.cursor)
      return
    }
    case 'd': {
      w.registers = writeRegister(w.registers, reg, regValue, 'delete', env.options, env.effects)
      if (r.linewise) {
        const span = lineDeleteSpan(t, r)
        replaceRange(w, span.start, span.end, '')
        const at = Math.min(span.start, w.text.length)
        w.cursor = firstNonBlank(w.text, span.start === r.start ? at : lineStart(w.text, at))
      } else {
        replaceRange(w, r.start, r.end, '')
        w.cursor = clampNormal(w.text, r.start)
      }
      setMark(w, '.', w.cursor)
      return
    }
    case 'c': {
      w.registers = writeRegister(w.registers, reg, regValue, 'delete', env.options, env.effects)
      if (r.linewise) {
        // 行の中身を消して、最初の行のインデントを残す（autoindent）
        const indent = /^[ \t]*/.exec(t.slice(r.start, lineEnd(t, r.start)))![0]
        replaceRange(w, r.start, r.end, indent)
        startInsert(w, r.start + indent.length)
      } else {
        replaceRange(w, r.start, r.end, '')
        startInsert(w, r.start)
      }
      return
    }
    case 'g~':
    case 'gu':
    case 'gU': {
      replaceRange(w, r.start, r.end, changeCase(text, op))
      w.cursor = clampNormal(w.text, r.linewise ? Math.min(w.cursor, firstNonBlank(w.text, r.start)) : r.start)
      setMark(w, '.', w.cursor)
      return
    }
    case '>':
    case '<': {
      const ls = lineStart(t, r.start)
      const le = lineEnd(t, Math.max(r.start, r.end - (r.linewise ? 0 : 1)))
      const lines = t.slice(ls, le).split('\n').map(l => shiftLine(l, op === '>' ? 1 : -1, times, env))
      replaceRange(w, ls, le, lines.join('\n'))
      w.cursor = firstNonBlank(w.text, ls)
      setMark(w, '.', w.cursor)
      return
    }
  }
}

/** 矩形にオペレータを当てる（d y c、大文字小文字、> <） */
export function applyBlockOperator(w: Work, env: Env, op: string, b: BlockRange, reg: string | null, times = 1): void {
  const t = w.text
  const segs = blockSegments(t, b)
  const topLeft = segs[0]!.start
  switch (op) {
    case 'y':
    case 'd':
    case 'c': {
      const text = segs.map(s => t.slice(s.start, s.end)).join('\n')
      w.registers = writeRegister(w.registers, reg, { text, kind: 'block' }, op === 'y' ? 'yank' : 'delete', env.options, env.effects)
      if (op === 'y') {
        w.cursor = clampNormal(t, topLeft)
        return
      }
      let out = t
      for (let k = segs.length - 1; k >= 0; k--) out = out.slice(0, segs[k]!.start) + out.slice(segs[k]!.end)
      w.text = out
      if (op === 'd') {
        w.cursor = clampNormal(w.text, topLeft)
        setMark(w, '.', w.cursor)
        return
      }
      startInsert(w, topLeft, 1, {
        block: { firstLine: b.firstLine, lastLine: b.lastLine, col: b.left, start: topLeft, pad: false, toEnd: false },
      })
      return
    }
    case 'g~':
    case 'gu':
    case 'gU': {
      let out = t
      for (let k = segs.length - 1; k >= 0; k--) {
        const s = segs[k]!
        out = out.slice(0, s.start) + changeCase(out.slice(s.start, s.end), op) + out.slice(s.end)
      }
      w.text = out
      w.cursor = clampNormal(w.text, topLeft)
      return
    }
    case '>':
    case '<': {
      applyOperator(w, env, op, toLines(t, lineOffset(t, b.firstLine), lineOffset(t, b.lastLine)), reg, times)
      return
    }
  }
}

/** 矩形の I / A を始める */
export function blockInsert(w: Work, b: BlockRange, append: boolean): void {
  const t = w.text
  const segs = blockSegments(t, b)
  const first = segs[0]!
  if (!append) {
    startInsert(w, first.start, 1, {
      block: { firstLine: b.firstLine, lastLine: b.lastLine, col: b.left, start: first.start, pad: false, toEnd: false },
    })
    return
  }
  let pos = first.short ? first.start : first.end
  let text = t
  if (!b.toEnd && first.short) {
    // 最初の行が短ければ空白で埋める
    const pad = ' '.repeat(Math.max(0, b.right + 1 - displayCol(t, first.start)))
    text = t.slice(0, pos) + pad + t.slice(pos)
    pos += pad.length
  } else if (b.toEnd) {
    pos = lineEnd(t, first.lineStart)
  }
  w.text = text
  startInsert(w, pos, 1, {
    block: { firstLine: b.firstLine, lastLine: b.lastLine, col: b.right + 1, start: pos, pad: true, toEnd: b.toEnd },
  })
}

/** 矩形の I / A / c の Esc: 最初の行で入れた文字列を残りの行にも入れる */
export function finishBlockInsert(w: Work): void {
  const b = w.insert?.block
  if (!b) return
  const t = w.text
  if (lineIndex(t, w.cursor) !== b.firstLine || w.cursor < b.start) return
  const inserted = t.slice(b.start, w.cursor)
  if (inserted === '' || inserted.includes('\n')) return
  let out = t
  for (let l = b.lastLine; l > b.firstLine; l--) {
    const ls = lineOffset(out, l)
    const le = lineEnd(out, ls)
    if (b.toEnd) {
      out = out.slice(0, le) + inserted + out.slice(le)
      continue
    }
    const width = displayCol(out, le)
    if (width < b.col) {
      if (!b.pad) continue
      out = out.slice(0, le) + ' '.repeat(b.col - width) + inserted + out.slice(le)
      continue
    }
    const at = offsetAtCol(out, ls, b.col, true)
    out = out.slice(0, at) + inserted + out.slice(at)
  }
  w.text = out
}

/** p P gp gP。register が null なら無名レジスタ */
export function paste(w: Work, env: Env, reg: string | null, count: number, before: boolean, gp: boolean): boolean {
  const r = readRegister(w, reg, env.options)
  if (!r) return false
  const t = w.text
  const cur = w.cursor
  if (r.kind === 'line') {
    const body = Array.from({ length: count }, () => r.text).join('\n')
    if (before) {
      const ls = lineStart(t, cur)
      w.text = t.slice(0, ls) + body + '\n' + t.slice(ls)
      const after = ls + body.length + 1
      w.cursor = gp ? Math.min(after, w.text.length) : firstNonBlank(w.text, ls)
    } else {
      const le = lineEnd(t, cur)
      w.text = t.slice(0, le) + '\n' + body + t.slice(le)
      const first = le + 1
      const after = first + body.length + 1
      w.cursor = gp ? (after <= w.text.length ? after : lineStart(w.text, w.text.length)) : firstNonBlank(w.text, first)
    }
    setMark(w, '.', w.cursor)
    return true
  }
  if (r.kind === 'block') {
    pasteBlock(w, r.text, count, before)
    return true
  }
  const body = r.text.repeat(count)
  const at = before || lineEnd(t, cur) === cur ? cur : nextG(t, cur)
  w.text = t.slice(0, at) + body + t.slice(at)
  const endPos = at + body.length
  if (gp) w.cursor = endPos
  else if (body.includes('\n')) w.cursor = at
  else w.cursor = body.length > 0 ? prevG(w.text, endPos) : at
  w.cursor = gp ? Math.min(w.cursor, w.text.length) : clampNormal(w.text, w.cursor)
  setMark(w, '.', w.cursor)
  return true
}

function pasteBlock(w: Work, text: string, count: number, before: boolean): void {
  const rows = text.split('\n')
  const rowWidth = (r: string) => [...r].reduce((acc, ch) => acc + widthOf(ch), 0)
  const maxW = Math.max(...rows.map(rowWidth))
  let t = w.text
  const cur = w.cursor
  const line0 = lineIndex(t, cur)
  const col = before || lineEnd(t, cur) === cur ? displayCol(t, cur) : displayCol(t, nextG(t, cur))
  for (let k = 0; k < rows.length; k++) {
    const l = line0 + k
    while (lineCount(t) <= l) t += '\n'
    const ls = lineOffset(t, l)
    const le = lineEnd(t, ls)
    const width = displayCol(t, le)
    const row = rows[k]!
    const padded = row + ' '.repeat(maxW - rowWidth(row))
    // 行末に入れるときは、後ろの埋め草を付けない
    const atEnd = width <= col
    const piece = padded.repeat(count - 1) + (atEnd ? row : padded)
    const at = atEnd ? le : offsetAtCol(t, ls, col, true)
    const lead = atEnd ? ' '.repeat(col - width) : ''
    t = t.slice(0, at) + lead + piece + t.slice(at)
  }
  w.text = t
  w.cursor = clampNormal(t, offsetAtCol(t, lineOffset(t, line0), col, false))
}

/** r{c}: count 文字を置き換える。足りなければ false */
export function replaceChars(w: Work, ch: string, count: number): boolean {
  const t = w.text
  const le = lineEnd(t, w.cursor)
  let end = w.cursor
  for (let n = 0; n < count; n++) {
    if (end >= le) return false
    end = nextG(t, end)
  }
  if (ch === '\n') {
    w.text = t.slice(0, w.cursor) + '\n' + t.slice(end)
    w.cursor = w.cursor + 1
  } else {
    w.text = t.slice(0, w.cursor) + ch.repeat(count) + t.slice(end)
    w.cursor = w.cursor + ch.length * (count - 1)
  }
  setMark(w, '.', w.cursor)
  return true
}

/** J / gJ: count 行（最低2行）を連結する */
export function joinLines(w: Work, count: number, spaces: boolean): boolean {
  const t = w.text
  const line = lineIndex(t, w.cursor)
  if (line + 1 >= lineCount(t)) return false
  const joins = Math.min(lineCount(t) - 1, line + Math.max(2, count) - 1) - line
  let out = t
  let cursor = w.cursor
  for (let n = 0; n < joins; n++) {
    const ls = lineOffset(out, line)
    const le = lineEnd(out, ls)
    const nextStart = le + 1
    if (!spaces) {
      out = out.slice(0, le) + out.slice(nextStart)
      cursor = le
      continue
    }
    const nextEnd = lineEnd(out, nextStart)
    let k = nextStart
    while (k < nextEnd && (out[k] === ' ' || out[k] === '\t')) k++
    const left = out.slice(ls, le)
    const right = out.slice(k, nextEnd)
    const sep = right === '' || left === '' || /[ \t]$/.test(left) || right.startsWith(')') ? '' : ' '
    out = out.slice(0, le) + sep + out.slice(k)
    cursor = le
  }
  w.text = out
  w.cursor = clampNormal(out, cursor)
  setMark(w, '.', w.cursor)
  return true
}

/** ~ : カーソルから count 文字の大文字と小文字を入れ替えて進む */
export function tildeChars(w: Work, count: number): boolean {
  const t = w.text
  const le = lineEnd(t, w.cursor)
  if (w.cursor >= le) return false
  let end = w.cursor
  for (let n = 0; n < count && end < le; n++) end = nextG(t, end)
  const swapped = changeCase(t.slice(w.cursor, end), 'g~')
  w.text = t.slice(0, w.cursor) + swapped + t.slice(end)
  w.cursor = clampNormal(w.text, w.cursor + swapped.length)
  setMark(w, '.', w.cursor)
  return true
}

/** <C-a> / <C-x>: カーソル位置以降で最初の数を増減する */
export function increment(w: Work, delta: number): boolean {
  const t = w.text
  const ls = lineStart(t, w.cursor)
  const le = lineEnd(t, w.cursor)
  const line = t.slice(ls, le)
  const re = /-?\d+/g
  let m: RegExpExecArray | null
  while ((m = re.exec(line)) !== null) {
    const s = ls + m.index
    const e = s + m[0].length
    if (e > w.cursor) {
      const neg = m[0].startsWith('-') && !(m.index > 0 && /[\p{L}\p{N}_]/u.test(line[m.index - 1]!))
      const digits = neg ? m[0] : m[0].replace(/^-/, '')
      const start = neg ? s : e - digits.length
      const value = BigInt(digits) + BigInt(delta)
      const text = value.toString()
      w.text = t.slice(0, start) + text + t.slice(e)
      w.cursor = start + text.length - 1
      setMark(w, '.', w.cursor)
      return true
    }
  }
  return false
}
