// NORMAL モード: ["{reg}][count] に続くオペレータ（+ 移動・テキストオブジェクト）か、単独のコマンドを読んで実行する。
import { bell, redo, setMark, undo, type Env, type Work } from './history'
import { parseMotion, runMotion, type MotionCtx, type MotionResult, type MotionSpec } from './motions'
import {
  OPERATORS,
  applyOperator,
  increment,
  joinLines,
  paste,
  replaceChars,
  startInsert,
  tildeChars,
  toLines,
  type OpRange,
} from './operators'
import { charToKey, keyToChar } from './keys'
import { isWritable, VALID_REGISTERS } from './registers'
import {
  BLANK,
  charAt,
  charClass,
  clampNormal,
  displayCol,
  lineEnd,
  lineIndex,
  lineOffset,
  lineStart,
  nextG,
} from './text'
import { parseTextObject, runTextObject, type TextObjectSpec } from './textobjects'
import type { Key, Mode } from './types'

export interface NormalCmd {
  readonly reg: string | null
  readonly count: number
  readonly hasCount: boolean
  /** オペレータ（d c y > < g~ gu gU） */
  readonly op?: string
  /** dd yy cc >> のように、同じキーの繰り返し（行単位） */
  readonly line?: boolean
  readonly motion?: MotionSpec
  readonly textobj?: TextObjectSpec
  /** 単独のコマンド（x p i など） */
  readonly cmd?: string
  readonly arg?: string
}

export type ParseResult =
  | {
      readonly status: 'incomplete'
      /** 次のキーは文字の引数（f t r m q " @ の後）。マッピングを当てない */
      readonly wantChar: boolean
      /** オペレータの後の移動待ち（o モードのマッピングを当てる） */
      readonly opPending: boolean
    }
  | { readonly status: 'invalid' }
  | { readonly status: 'done'; readonly cmd: NormalCmd }

const SIMPLE = new Set([
  'x', 'X', 's', 'S', 'D', 'C', 'Y', 'J', '~', 'p', 'P', 'u', '<C-r>', '.', 'i', 'a', 'I', 'A', 'o', 'O', 'R',
  'v', 'V', '<C-v>', '<Del>', '<Insert>', '<C-a>', '<C-x>', '<Esc>', '<Noh>', '<C-l>', '<C-e>', '<C-y>', '<C-g>', 'U', '&',
  '/', '?',
])
const WITH_CHAR = new Set(['r', 'm', '@'])
const G_SIMPLE = new Set(['v', 'i', 'J', 'p', 'P', 'I'])

function readCount(keys: readonly Key[], i: number): { count: number | null; next: number } {
  let j = i
  let s = ''
  while (j < keys.length && /^[0-9]$/.test(keys[j]!) && !(s === '' && keys[j] === '0')) s += keys[j++]
  return { count: s === '' ? null : Number(s), next: j }
}

export type Prefix =
  | { readonly status: 'incomplete' }
  | { readonly status: 'invalid' }
  | { readonly status: 'done'; readonly reg: string | null; readonly count: number | null; readonly next: number }

/** 先頭の "{レジスタ}{回数}。incomplete は " の後のレジスタ名を待っている */
export function readPrefix(keys: readonly Key[]): Prefix {
  let i = 0
  let reg: string | null = null
  if (keys[0] === '"') {
    const r = keys[1]
    if (r === undefined) return { status: 'incomplete' }
    if (!VALID_REGISTERS.test(r)) return { status: 'invalid' }
    reg = r
    i = 2
  }
  const c = readCount(keys, i)
  return { status: 'done', reg, count: c.count, next: c.next }
}

const INCOMPLETE = { status: 'incomplete', wantChar: false, opPending: false } as const
const WANT_CHAR = { status: 'incomplete', wantChar: true, opPending: false } as const
const OP_PENDING = { status: 'incomplete', wantChar: false, opPending: true } as const

/** recording は q の扱い（記録中なら q 単独で止める）に使う */
export function parseNormal(keys: readonly Key[], recording: boolean): ParseResult {
  const c1 = readPrefix(keys)
  if (c1.status === 'incomplete') return WANT_CHAR
  if (c1.status === 'invalid') return c1
  let i = c1.next
  const k = keys[i]
  if (k === undefined) return INCOMPLETE
  const base = { reg: c1.reg, count: c1.count ?? 1, hasCount: c1.count !== null }

  // オペレータ
  let op: string | null = null
  let opLen = 0
  if (OPERATORS.has(k)) {
    op = k
    opLen = 1
  } else if (k === 'g') {
    const k2 = keys[i + 1]
    if (k2 === undefined) return INCOMPLETE
    if (k2 === '~' || k2 === 'u' || k2 === 'U') {
      op = `g${k2}`
      opLen = 2
    }
  }
  if (op) {
    let j = i + opLen
    const c2 = readCount(keys, j)
    j = c2.next
    const count = (c1.count ?? 1) * (c2.count ?? 1)
    const hasCount = c1.count !== null || c2.count !== null
    const m = keys[j]
    if (m === undefined) return OP_PENDING
    // dd cc yy >> << g~~ guu gUU g~g~ gugu gUgU
    const last = op[op.length - 1]!
    if (m === last) return { status: 'done', cmd: { ...base, count, hasCount, op, line: true } }
    if (op.length === 2 && m === 'g') {
      const m2 = keys[j + 1]
      if (m2 === undefined) return OP_PENDING
      if (m2 === op[1]) return { status: 'done', cmd: { ...base, count, hasCount, op, line: true } }
    }
    if (m === 'i' || m === 'a') {
      const to = parseTextObject(keys, j)
      if (to.status === 'incomplete') return OP_PENDING
      if (to.status === 'invalid') return to
      return to.next === keys.length ? { status: 'done', cmd: { ...base, count, hasCount, op, textobj: to.value } } : { status: 'invalid' }
    }
    if (m === '/' || m === '?') return { status: 'done', cmd: { ...base, count, hasCount, op, cmd: m } }
    const mo = parseMotion(keys, j)
    if (mo.status === 'incomplete') return { status: 'incomplete', wantChar: j < keys.length && /^[fFtT'`]$/.test(keys[j]!), opPending: true }
    if (mo.status === 'invalid') return mo
    return mo.next === keys.length ? { status: 'done', cmd: { ...base, count, hasCount, op, motion: mo.value } } : { status: 'invalid' }
  }

  if (k === 'q') {
    if (recording) return { status: 'done', cmd: { ...base, cmd: 'q' } }
    const r = keys[i + 1]
    if (r === undefined) return WANT_CHAR
    return { status: 'done', cmd: { ...base, cmd: 'q', arg: r } }
  }
  if (WITH_CHAR.has(k)) {
    const r = keys[i + 1]
    if (r === undefined) return WANT_CHAR
    return { status: 'done', cmd: { ...base, cmd: k, arg: r } }
  }
  if (SIMPLE.has(k)) return { status: 'done', cmd: { ...base, cmd: k } }
  if (k === 'g') {
    const k2 = keys[i + 1]!
    if (G_SIMPLE.has(k2)) return { status: 'done', cmd: { ...base, cmd: `g${k2}` } }
  }
  if (k === 'z' || k === 'Z') {
    if (keys[i + 1] === undefined) return INCOMPLETE
    return { status: 'done', cmd: { ...base, cmd: '<Nop>' } }
  }
  const mo = parseMotion(keys, i)
  if (mo.status === 'incomplete') return /^[fFtT'`]$/.test(k) ? WANT_CHAR : INCOMPLETE
  if (mo.status === 'invalid') return mo
  return { status: 'done', cmd: { ...base, motion: mo.value } }
}

export function motionCtx(w: Work, env: Env, count: number, hasCount: boolean, op: string | null): MotionCtx {
  return {
    text: w.text,
    cursor: w.cursor,
    count,
    hasCount,
    curswant: w.curswant,
    op,
    lastFind: w.lastFind,
    search: w.search,
    marks: w.marks,
    options: env.options,
  }
}

/** 移動の結果を状態へ反映する（カーソル以外: 検索・f の記録・ジャンプのマーク） */
export function noteMotion(w: Work, r: MotionResult): void {
  if (r.lastFind) w.lastFind = r.lastFind
  if (r.search) {
    w.search = r.search
    w.hlsearch = true
  }
  if (r.jump) setMark(w, "'", w.cursor)
}

/** 移動だけのコマンド: カーソルを動かし、検索・f の記録・ジャンプのマークを残す */
export function moveBy(w: Work, env: Env, motion: MotionSpec, count: number, hasCount: boolean): void {
  const r = runMotion(motion, motionCtx(w, env, count, hasCount, null))
  if (!r) return bell(env)
  noteMotion(w, r)
  w.cursor = clampNormal(w.text, r.pos)
  w.curswant = r.curswant !== undefined ? r.curswant : null
}

/** cw / cW: 単語の上なら ce として扱う（単語の末尾にいるときはその1文字だけ） */
function changeWordEnd(w: Work, env: Env, big: boolean, count: number): number {
  const t = w.text
  let pos = w.cursor
  for (let n = 0; n < count; n++) {
    const cur = charAt(t, pos)
    const nx = nextG(t, pos)
    const nextCh = charAt(t, nx)
    const atEnd = nextCh === '' || nextCh === '\n' || charClass(nextCh, big) !== charClass(cur, big)
    if (n === 0 && atEnd) continue
    const r = runMotion({ name: big ? 'E' : 'e' }, { ...motionCtx(w, env, 1, false, 'c'), cursor: pos })
    if (!r) break
    pos = r.pos
  }
  return nextG(t, pos)
}

/** 移動から、オペレータの範囲を作る */
export function motionRange(w: Work, env: Env, cmd: NormalCmd): { range: OpRange; result: MotionResult } | null {
  const spec = cmd.motion!
  const t = w.text
  const ch = charAt(t, w.cursor)
  if (cmd.op === 'c' && (spec.name === 'w' || spec.name === 'W') && ch !== '' && ch !== '\n' && charClass(ch, false) !== BLANK) {
    const end = changeWordEnd(w, env, spec.name === 'W', cmd.count)
    return { range: { start: w.cursor, end, linewise: false }, result: { pos: end, linewise: false, inclusive: false } }
  }
  const r = runMotion(spec, motionCtx(w, env, cmd.count, cmd.hasCount, cmd.op ?? null))
  if (!r) return null
  const a = Math.min(w.cursor, r.pos)
  const b = Math.max(w.cursor, r.pos)
  if (r.linewise) return { range: toLines(t, a, b), result: r }
  let end = r.inclusive ? nextG(t, b) : b
  // 排他的な移動の終点が行頭なら、前の行の行末までにする
  if (!r.inclusive && end > a && t[end - 1] === '\n' && lineStart(t, end) === end) {
    end -= 1
  }
  return { range: { start: a, end, linewise: false }, result: r }
}

function enterVisual(w: Work, mode: Mode): void {
  w.mode = mode
  w.anchor = w.cursor
}

/** 単独のコマンド（オペレータでも移動でもないもの） */
function runCommand(w: Work, env: Env, cmd: NormalCmd, keys: readonly Key[]): void {
  const n = cmd.count
  const t = w.text
  const op = (o: string, motion: string) =>
    runNormal(w, env, { ...cmd, op: o, motion: { name: motion }, cmd: undefined }, keys)
  switch (cmd.cmd) {
    case 'x':
    case '<Del>':
      if (lineEnd(t, w.cursor) === w.cursor) return
      return op('d', 'l')
    case 'X':
      if (lineStart(t, w.cursor) === w.cursor) return
      return op('d', 'h')
    case 'D':
      return op('d', '$')
    case 'C':
      return op('c', '$')
    case 's':
      if (lineEnd(t, w.cursor) === w.cursor) return startInsert(w, w.cursor)
      return op('c', 'l')
    case 'S':
      return runNormal(w, env, { ...cmd, op: 'c', line: true, cmd: undefined }, keys)
    case 'Y':
      return runNormal(w, env, { ...cmd, op: 'y', line: true, cmd: undefined }, keys)
    case 'J':
    case 'gJ':
      if (!joinLines(w, n, cmd.cmd === 'J')) bell(env)
      return
    case '~':
      if (!tildeChars(w, n)) bell(env)
      return
    case 'r': {
      const arg = cmd.arg!
      if (arg === '<Esc>' || arg === '<C-c>') return
      const ch = keyToChar(arg)
      if ([...ch].length !== 1 && ch !== '\n') return bell(env)
      if (!replaceChars(w, ch, n)) bell(env)
      return
    }
    case 'p':
    case 'P':
    case 'gp':
    case 'gP':
      if (!paste(w, env, cmd.reg, n, cmd.cmd.endsWith('P'), cmd.cmd.startsWith('g'))) bell(env)
      return
    case 'u':
      return undo(w, env, n)
    case '<C-r>':
      return redo(w, env, n)
    case '.': {
      const last = w.lastChange
      if (!last) return bell(env)
      let keysToRun = last
      if (cmd.hasCount) {
        // 記録したキーの回数を、新しい回数に置き換える
        const p = readPrefix(last)
        if (p.status === 'done') keysToRun = [...last.slice(0, p.reg === null ? 0 : 2), ...String(n), ...last.slice(p.next)]
      }
      env.queue.unshift(...keysToRun.map(key => ({ key, remap: false })))
      return
    }
    case 'i':
    case '<Insert>':
      return startInsert(w, w.cursor, n)
    case 'a':
      return startInsert(w, lineEnd(t, w.cursor) === w.cursor ? w.cursor : nextG(t, w.cursor), n)
    case 'I':
      return startInsert(w, nonBlankOrEnd(t, w.cursor), n)
    case 'gI':
      return startInsert(w, lineStart(t, w.cursor), n)
    case 'A':
      return startInsert(w, lineEnd(t, w.cursor), n)
    case 'o':
    case 'O': {
      const ls = lineStart(t, w.cursor)
      const indent = /^[ \t]*/.exec(t.slice(ls, lineEnd(t, w.cursor)))![0]
      if (cmd.cmd === 'o') {
        const le = lineEnd(t, w.cursor)
        w.text = `${t.slice(0, le)}\n${indent}${t.slice(le)}`
        return startInsert(w, le + 1 + indent.length, n, { repeatPrefix: '\n' })
      }
      w.text = `${t.slice(0, ls)}${indent}\n${t.slice(ls)}`
      return startInsert(w, ls + indent.length, n, { repeatPrefix: '\n' })
    }
    case 'R':
      startInsert(w, w.cursor, n)
      w.mode = 'replace'
      return
    case 'gi': {
      const at = w.marks['^']
      return startInsert(w, at === undefined ? w.cursor : Math.min(at, w.text.length), n)
    }
    case 'v':
      return enterVisual(w, 'visual')
    case 'V':
      return enterVisual(w, 'vline')
    case '<C-v>':
      return enterVisual(w, 'vblock')
    case 'gv': {
      const lv = w.lastVisual
      if (!lv) return bell(env)
      w.mode = lv.mode
      w.anchor = Math.min(lv.anchor, w.text.length)
      w.cursor = clampNormal(w.text, lv.cursor)
      return
    }
    case 'm': {
      const name = cmd.arg!
      if (!/^[a-zA-Z'`]$/.test(name)) return bell(env)
      setMark(w, name === '`' ? "'" : name, w.cursor)
      return
    }
    case 'q': {
      if (w.recording) {
        // 止めた q 自体は記録に含めない
        const rec = w.recording.keys.slice(0, -1)
        const name = w.recording.reg
        const text = rec.join('')
        w.registers = { ...w.registers, [name]: { text, kind: 'char', keys: rec } }
        w.recording = null
        return
      }
      const name = cmd.arg!
      if (!/^[a-zA-Z0-9"]$/.test(name)) return bell(env)
      w.recording = { reg: name.toLowerCase(), keys: [] }
      return
    }
    case '@': {
      let name = cmd.arg!
      if (name === '@') {
        if (!w.lastMacro) return bell(env)
        name = w.lastMacro
      }
      const reg = w.registers[name.toLowerCase()]
      if (!reg) return bell(env)
      w.lastMacro = name.toLowerCase()
      const ks = reg.keys ?? [...reg.text].map(charToKey)
      const all: Key[] = []
      for (let k = 0; k < n; k++) all.push(...ks)
      env.queue.unshift(...all.map(key => ({ key, remap: true })))
      return
    }
    case '<C-a>':
    case '<C-x>':
      if (!increment(w, cmd.cmd === '<C-a>' ? n : -n)) bell(env)
      return
    case '/':
    case '?': {
      const prefix = keys.slice(0, -1)
      w.searchInput = { text: '', forward: cmd.cmd === '/', prefix, returnMode: w.mode }
      w.mode = 'search'
      return
    }
    case '<Noh>':
      w.hlsearch = false
      return
    case 'U':
    case '&':
      return bell(env)
    default:
      // <Esc> <C-l> zz など: 何もしない
      return
  }
}

function nonBlankOrEnd(t: string, i: number): number {
  const ls = lineStart(t, i)
  const le = lineEnd(t, i)
  let k = ls
  while (k < le && (t[k] === ' ' || t[k] === '\t')) k++
  return k
}

/** 解析済みのコマンドを実行する。keys は解析したキー列（/ の前置きに使う） */
export function runNormal(w: Work, env: Env, cmd: NormalCmd, keys: readonly Key[]): void {
  if (cmd.reg !== null && cmd.op && !isWritable(cmd.reg)) return bell(env)
  if (cmd.cmd) return runCommand(w, env, cmd, keys)
  if (!cmd.op) return moveBy(w, env, cmd.motion!, cmd.count, cmd.hasCount)
  const t = w.text
  let range: OpRange
  if (cmd.line) {
    const line = lineIndex(t, w.cursor)
    // 回数が残りの行より多いときは、vim と同じく最後の行までにする
    const lastOff = lineOffset(t, Math.min(line + cmd.count - 1, lineIndex(t, t.length)))
    range = toLines(t, lineStart(t, w.cursor), lastOff)
  } else if (cmd.textobj) {
    const r = runTextObject(cmd.textobj, t, w.cursor, cmd.count)
    if (!r) return bell(env)
    range = r.linewise ? toLines(t, r.start, Math.max(r.start, r.end - 1)) : r
  } else {
    const mr = motionRange(w, env, cmd)
    if (!mr) return bell(env)
    noteMotion(w, mr.result)
    range = mr.range
  }
  const want = displayCol(t, w.cursor)
  applyOperator(w, env, cmd.op, range, cmd.reg)
  if (cmd.op === 'y' && cmd.line) w.curswant = want
  else w.curswant = null
}
