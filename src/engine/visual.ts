// VISUAL（v）・行単位（V）・矩形（<C-v>）。
import { bell, setMark, type Env, type Work } from './history'
import { parseMotion, type MotionSpec } from './motions'
import { moveBy, readPrefix } from './normal'
import {
  applyBlockOperator,
  applyOperator,
  blockInsert,
  blockSegments,
  joinLines,
  paste,
  startInsert,
  toLines,
  type BlockRange,
  type OpRange,
} from './operators'
import { keyToChar } from './keys'
import { readRegister, writeRegister } from './registers'
import { patternForWord } from './search'
import { charAt, clampNormal, displayCol, firstNonBlank, lineIndex, lineStart, nextG, prevG, widthOf } from './text'
import { parseTextObject, runTextObject } from './textobjects'
import { isVisual, type Key, type Mode } from './types'

interface VisualCmd {
  readonly reg: string | null
  readonly count: number
  readonly hasCount: boolean
  readonly name: string
  readonly arg?: string
  readonly motion?: MotionSpec
}

type VParse =
  | { readonly status: 'incomplete'; readonly wantChar: boolean }
  | { readonly status: 'invalid' }
  | { readonly status: 'done'; readonly cmd: VisualCmd }

const SIMPLE = new Set([
  '<Esc>', '<C-c>', 'v', 'V', '<C-v>', 'o', 'O', 'd', 'x', '<Del>', 'X', 'D', 'y', 'Y', 'c', 's', 'C', 'S', 'R',
  'J', 'u', 'U', '~', '>', '<', 'p', 'P', 'I', 'A', '*', '#', '/', '?', '<Noh>', ':',
])
const G_CMDS = new Set(['~', 'u', 'U', 'J', 'v'])

export function parseVisual(keys: readonly Key[]): VParse {
  const p = readPrefix(keys)
  if (p.status === 'incomplete') return { status: 'incomplete', wantChar: true }
  if (p.status === 'invalid') return p
  const i = p.next
  const base = { reg: p.reg, count: p.count ?? 1, hasCount: p.count !== null }
  const k = keys[i]
  if (k === undefined) return { status: 'incomplete', wantChar: false }
  if (k === 'r') {
    const a = keys[i + 1]
    if (a === undefined) return { status: 'incomplete', wantChar: true }
    return { status: 'done', cmd: { ...base, name: 'r', arg: a } }
  }
  if (k === 'i' || k === 'a') {
    const to = parseTextObject(keys, i)
    if (to.status === 'incomplete') return { status: 'incomplete', wantChar: false }
    if (to.status === 'invalid') return to
    return { status: 'done', cmd: { ...base, name: k, arg: keys[i + 1] } }
  }
  if (SIMPLE.has(k)) return { status: 'done', cmd: { ...base, name: k } }
  if (k === 'g') {
    const k2 = keys[i + 1]
    if (k2 === undefined) return { status: 'incomplete', wantChar: false }
    if (G_CMDS.has(k2)) return { status: 'done', cmd: { ...base, name: `g${k2}` } }
  }
  const mo = parseMotion(keys, i)
  if (mo.status === 'incomplete') return { status: 'incomplete', wantChar: /^[fFtT'`]$/.test(k) }
  if (mo.status === 'invalid') return mo
  return { status: 'done', cmd: { ...base, name: 'motion', motion: mo.value } }
}

/** 文字単位・行単位の選択範囲 */
export function visualRange(w: Work): OpRange {
  const t = w.text
  const a = Math.min(w.anchor, w.cursor)
  const b = Math.max(w.anchor, w.cursor)
  if (w.mode === 'vline') return toLines(t, a, b)
  const end = b >= t.length ? t.length : nextG(t, b)
  return { start: a, end, linewise: false }
}

/** 矩形の選択範囲 */
export function blockRange(w: Work): BlockRange {
  const t = w.text
  const ca = displayCol(t, w.anchor)
  const cc = displayCol(t, w.cursor)
  const wa = Math.max(1, widthOf(charAt(t, w.anchor) === '\n' ? ' ' : charAt(t, w.anchor) || ' '))
  const wc = Math.max(1, widthOf(charAt(t, w.cursor) === '\n' ? ' ' : charAt(t, w.cursor) || ' '))
  const la = lineIndex(t, w.anchor)
  const lc = lineIndex(t, w.cursor)
  return {
    firstLine: Math.min(la, lc),
    lastLine: Math.max(la, lc),
    left: Math.min(ca, cc),
    right: Math.max(ca + wa - 1, cc + wc - 1),
    toEnd: w.curswant === Infinity,
  }
}

function exitVisual(w: Work): void {
  w.lastVisual = { anchor: w.anchor, cursor: w.cursor, mode: w.mode }
  const r = w.mode === 'vblock' ? null : visualRange(w)
  setMark(w, '<', r ? r.start : Math.min(w.anchor, w.cursor))
  setMark(w, '>', r ? Math.max(r.start, r.end - 1) : Math.max(w.anchor, w.cursor))
  w.mode = 'normal'
}

function toggle(w: Work, mode: Mode): void {
  if (w.mode === mode) {
    exitVisual(w)
    w.cursor = clampNormal(w.text, w.cursor)
  } else {
    w.mode = mode
  }
}

/**
 * 選択を、レジスタの中身で置き換える（v_p / v_P）。
 * 消した文字列は、P でなければ無名レジスタへ入る。
 */
function replaceSelection(w: Work, env: Env, cmd: VisualCmd, keepRegister: boolean): void {
  const r = readRegister(w, cmd.reg, env.options)
  if (!r) return bell(env)
  const regs = w.registers
  if (w.mode === 'vblock') {
    applyBlockOperator(w, env, 'd', blockRange(w), null)
    w.registers = { ...w.registers, '\u0000': r }
    paste(w, env, '\u0000', cmd.count, true, false)
    const { ['\u0000']: _tmp, ...rest } = w.registers
    w.registers = keepRegister ? regs : rest
    return
  }
  const range = visualRange(w)
  const t = w.text
  const removed = t.slice(range.start, range.end)
  if (!keepRegister) {
    const kind = range.linewise ? 'line' : 'char'
    w.registers = writeRegister(regs, null, { text: removed, kind }, 'delete', env.options, env.effects)
  }
  const body = Array.from({ length: cmd.count }, () => r.text).join(r.kind === 'line' ? '\n' : '')
  // 行単位の選択は行の中身だけを置き換える。文字単位の選択に行単位の中身を入れるときは、前後で改行する
  const piece = !range.linewise && r.kind === 'line' ? `\n${body}\n` : body
  w.text = t.slice(0, range.start) + piece + t.slice(range.end)
  if (range.linewise || r.kind === 'line') {
    w.cursor = firstNonBlank(w.text, range.start + (piece.startsWith('\n') ? 1 : 0))
  } else {
    w.cursor = clampNormal(w.text, piece === '' ? range.start : prevG(w.text, range.start + piece.length))
  }
  setMark(w, '.', w.cursor)
}

function selectionText(w: Work): string {
  const r = visualRange(w)
  return w.text.slice(r.start, r.end)
}

export function visualKey(w: Work, env: Env, key: Key): void {
  const keys = [...w.pending, key]
  const parsed = parseVisual(keys)
  if (parsed.status === 'incomplete') {
    w.pending = keys
    return
  }
  w.pending = []
  if (parsed.status === 'invalid') return bell(env)
  runVisual(w, env, parsed.cmd)
}

function runVisual(w: Work, env: Env, cmd: VisualCmd): void {
  const t = w.text
  const block = w.mode === 'vblock'
  const done = () => {
    if (isVisual(w)) exitVisual(w)
  }
  const op = (name: string, linewise = false, times = 1) => {
    w.lastVisual = { anchor: w.anchor, cursor: w.cursor, mode: w.mode }
    if (block && !linewise) applyBlockOperator(w, env, name, blockRange(w), cmd.reg, times)
    else {
      const r = visualRange(w)
      applyOperator(w, env, name, linewise ? toLines(t, r.start, Math.max(r.start, r.end - 1)) : r, cmd.reg, times)
    }
    if (w.mode !== 'insert') w.mode = 'normal'
  }
  switch (cmd.name) {
    case '<Esc>':
    case '<C-c>':
      done()
      w.cursor = clampNormal(w.text, w.cursor)
      return
    case 'v':
      return toggle(w, 'visual')
    case 'V':
      return toggle(w, 'vline')
    case '<C-v>':
      return toggle(w, 'vblock')
    case 'o':
    case 'O': {
      const a = w.anchor
      w.anchor = w.cursor
      w.cursor = a
      w.curswant = null
      return
    }
    case 'd':
    case 'x':
    case '<Del>':
      return op('d')
    case 'X':
    case 'D':
      if (block && cmd.name === 'D') {
        applyBlockOperator(w, env, 'd', { ...blockRange(w), toEnd: true }, cmd.reg)
        w.mode = 'normal'
        return
      }
      return op('d', true)
    case 'y':
      return op('y')
    case 'Y':
      return op('y', !block)
    case 'c':
    case 's':
      return op('c')
    case 'C':
    case 'S':
    case 'R':
      if (block && cmd.name === 'C') {
        applyBlockOperator(w, env, 'c', { ...blockRange(w), toEnd: true }, cmd.reg)
        return
      }
      return op('c', true)
    case 'u':
    case 'gu':
      return op('gu')
    case 'U':
    case 'gU':
      return op('gU')
    case '~':
    case 'g~':
      return op('g~')
    case '>':
    case '<':
      return op(cmd.name, true, cmd.count)
    case 'r': {
      const arg = cmd.arg!
      if (arg === '<Esc>' || arg === '<C-c>') return done()
      const ch = keyToChar(arg)
      if ([...ch].length !== 1) return bell(env)
      const ranges = block ? blockSegments(t, blockRange(w)) : [visualRange(w)]
      let out = t
      for (let k = ranges.length - 1; k >= 0; k--) {
        const r = ranges[k]!
        const replaced = [...out.slice(r.start, r.end)].map(c => (c === '\n' ? c : ch)).join('')
        out = out.slice(0, r.start) + replaced + out.slice(r.end)
      }
      const start = ranges[0]!.start
      done()
      w.text = out
      w.cursor = clampNormal(out, start)
      return
    }
    case 'J':
    case 'gJ': {
      const a = lineIndex(t, Math.min(w.anchor, w.cursor))
      const b = lineIndex(t, Math.max(w.anchor, w.cursor))
      done()
      w.cursor = lineStart(t, Math.min(w.anchor, w.cursor))
      if (!joinLines(w, Math.max(2, b - a + 1), cmd.name === 'J')) bell(env)
      return
    }
    case 'p':
    case 'P':
      w.lastVisual = { anchor: w.anchor, cursor: w.cursor, mode: w.mode }
      replaceSelection(w, env, cmd, cmd.name === 'P')
      w.mode = 'normal'
      return
    case 'I':
    case 'A': {
      if (block) {
        const b = blockRange(w)
        done()
        return blockInsert(w, b, cmd.name === 'A')
      }
      const r = visualRange(w)
      done()
      return startInsert(w, cmd.name === 'I' ? r.start : r.end)
    }
    case '*':
    case '#': {
      const text = selectionText(w)
      done()
      if (text.includes('\n') || text === '') return bell(env)
      w.search = { pattern: patternForWord(text, false), forward: cmd.name === '*' }
      w.hlsearch = true
      env.queue.unshift({ key: 'n', remap: false })
      return
    }
    case '/':
    case '?':
      w.searchInput = { text: '', forward: cmd.name === '/', prefix: [], returnMode: w.mode }
      w.mode = 'search'
      return
    case '<Noh>':
      w.hlsearch = false
      return
    case 'gv': {
      const lv = w.lastVisual
      if (!lv) return bell(env)
      w.lastVisual = { anchor: w.anchor, cursor: w.cursor, mode: w.mode }
      w.anchor = Math.min(lv.anchor, w.text.length)
      w.cursor = clampNormal(w.text, lv.cursor)
      w.mode = lv.mode
      return
    }
    case 'i':
    case 'a': {
      const r = runTextObject({ around: cmd.name === 'a', kind: cmd.arg! }, t, w.cursor, cmd.count)
      if (!r) return bell(env)
      if (r.linewise && w.mode === 'visual') w.mode = 'vline'
      if (w.anchor === w.cursor || w.anchor > r.start) w.anchor = r.start
      w.cursor = r.end > r.start ? prevG(t, r.end) : r.start
      return
    }
    case 'motion': {
      return moveBy(w, env, cmd.motion!, cmd.count, cmd.hasCount)
    }
    case ':':
      return bell(env)
  }
}
