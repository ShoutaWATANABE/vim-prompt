// INSERT / REPLACE と、/ ? の検索入力。
import { bell, newInsert, setMark, type Env, type Work } from './history'
import { finishBlockInsert } from './operators'
import { readRegister } from './registers'
import { patternFromInput } from './search'
import { charToKey, isPrintable } from './keys'
import {
  BLANK,
  charClass,
  clampNormal,
  displayCol,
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
} from './text'
import type { InsertSession, Key } from './types'

function insertStr(w: Work, s: string): void {
  w.text = w.text.slice(0, w.cursor) + s + w.text.slice(w.cursor)
  w.cursor += s.length
}

/** 改行して、前の行のインデントを引き継ぐ（autoindent） */
function newline(w: Work): void {
  const ls = lineStart(w.text, w.cursor)
  const indent = /^[ \t]*/.exec(w.text.slice(ls, w.cursor))![0]
  insertStr(w, `\n${indent}`)
}

/** カーソルの前の単語を消す範囲の先頭（<C-w>） */
function wordBackStart(t: string, cursor: number): number {
  const ls = lineStart(t, cursor)
  if (cursor === ls) return cursor > 0 ? cursor - 1 : cursor
  const gs = graphemes(t)
  let k = gIndex(gs, cursor) - 1
  while (k >= 0 && gs[k]!.i >= ls && charClass(gs[k]!.g, false) === BLANK) k--
  if (k < 0 || gs[k]!.i < ls) return ls
  const c = charClass(gs[k]!.g, false)
  while (k > 0 && gs[k - 1]!.i >= ls && gs[k - 1]!.g !== '\n' && charClass(gs[k - 1]!.g, false) === c) k--
  return gs[k]!.i
}

function tabText(w: Work, env: Env): string {
  if (!env.options.expandtab) return '\t'
  const ts = env.options.tabstop
  const col = displayCol(w.text, w.cursor)
  return ' '.repeat(ts - (col % ts))
}

function vertical(w: Work, delta: number): void {
  const t = w.text
  const line = lineIndex(t, w.cursor) + delta
  if (line < 0 || line >= lineCount(t)) return
  const want = w.curswant ?? displayCol(t, w.cursor)
  w.cursor = offsetAtCol(t, lineOffset(t, line), want, true)
  w.curswant = want
}

/** 1キー分の編集。record が false のときは繰り返しの再生（キーを記録しない） */
function applyKey(w: Work, env: Env, key: Key, s: InsertSession, record: boolean): InsertSession {
  const keys = record ? [...s.keys, key] : s.keys
  const t = w.text
  if (key !== '<Up>' && key !== '<Down>') w.curswant = null
  if (s.awaitingRegister) {
    if (key === '<C-r>' || key === '<C-o>' || key === '<C-p>') return { ...s, keys }
    const r = key === '<Esc>' ? null : readRegister(w, key, env.options)
    if (r) insertStr(w, r.kind === 'line' ? `${r.text}\n` : r.text)
    return { ...s, keys, awaitingRegister: false }
  }
  if (s.awaitingCtrlG) {
    // <C-g>u（undo の区切り）は、INSERT 1回を1単位にしているので何もしない
    return { ...s, keys, awaitingCtrlG: false }
  }
  switch (key) {
    case '<CR>':
    case '<M-CR>':
    case '<S-CR>':
    case '<C-m>':
    case '<C-j>':
      newline(w)
      return { ...s, keys }
    case '<BS>':
    case '<C-h>': {
      if (w.mode === 'replace' && s.replaced.length > 0 && w.cursor > s.start) {
        const orig = s.replaced[s.replaced.length - 1]!
        const prev = prevG(t, w.cursor)
        w.text = t.slice(0, prev) + orig + t.slice(w.cursor)
        w.cursor = prev
        return { ...s, keys, replaced: s.replaced.slice(0, -1) }
      }
      if (w.mode === 'replace') {
        if (w.cursor > 0) w.cursor = prevG(t, w.cursor)
        return { ...s, keys }
      }
      if (w.cursor === 0) return { ...s, keys }
      const prev = prevG(t, w.cursor)
      w.text = t.slice(0, prev) + t.slice(w.cursor)
      w.cursor = prev
      return { ...s, keys, start: Math.min(s.start, prev) }
    }
    case '<Del>': {
      if (w.cursor >= t.length) return { ...s, keys }
      w.text = t.slice(0, w.cursor) + t.slice(nextG(t, w.cursor))
      return { ...s, keys }
    }
    case '<C-w>': {
      const from = wordBackStart(t, w.cursor)
      w.text = t.slice(0, from) + t.slice(w.cursor)
      w.cursor = from
      return { ...s, keys, start: Math.min(s.start, from) }
    }
    case '<C-u>': {
      const ls = lineStart(t, w.cursor)
      let from = ls
      while (from < w.cursor && (t[from] === ' ' || t[from] === '\t')) from++
      if (from >= w.cursor) from = ls
      w.text = t.slice(0, from) + t.slice(w.cursor)
      w.cursor = from
      return { ...s, keys, start: Math.min(s.start, from) }
    }
    case '<Tab>':
      insertStr(w, tabText(w, env))
      return { ...s, keys }
    case '<C-r>':
      return { ...s, keys, awaitingRegister: true }
    case '<C-g>':
      return { ...s, keys, awaitingCtrlG: true }
    case '<Left>':
      if (w.cursor > lineStart(t, w.cursor)) w.cursor = prevG(t, w.cursor)
      return { ...s, keys }
    case '<Right>':
      if (w.cursor < lineEnd(t, w.cursor)) w.cursor = nextG(t, w.cursor)
      return { ...s, keys }
    case '<Home>':
      w.cursor = lineStart(t, w.cursor)
      return { ...s, keys }
    case '<End>':
      w.cursor = lineEnd(t, w.cursor)
      return { ...s, keys }
    case '<Up>':
      vertical(w, -1)
      return { ...s, keys }
    case '<Down>':
      vertical(w, 1)
      return { ...s, keys }
  }
  if (!isPrintable(key)) {
    env.effects.push({ type: 'passthrough', key })
    return s
  }
  if (w.mode === 'replace' && w.cursor < lineEnd(t, w.cursor)) {
    const nx = nextG(t, w.cursor)
    const orig = t.slice(w.cursor, nx)
    w.text = t.slice(0, w.cursor) + key + t.slice(nx)
    w.cursor += key.length
    return { ...s, keys, replaced: [...s.replaced, orig] }
  }
  insertStr(w, key)
  return { ...s, keys, replaced: w.mode === 'replace' ? [...s.replaced, ''] : s.replaced }
}

/** INSERT を抜ける: 回数の繰り返し、矩形の残りの行、カーソルを1つ左へ */
function exitInsert(w: Work, env: Env, s: InsertSession): void {
  let session = s
  for (let n = 1; n < s.count; n++) {
    if (s.repeatPrefix === '\n') newline(w)
    for (const k of s.keys) session = applyKey(w, env, k, session, false)
  }
  w.insert = session
  finishBlockInsert(w)
  setMark(w, '^', w.cursor)
  setMark(w, '.', w.cursor)
  w.mode = 'normal'
  w.insert = null
  const ls = lineStart(w.text, w.cursor)
  w.cursor = clampNormal(w.text, w.cursor > ls ? prevG(w.text, w.cursor) : w.cursor)
  w.curswant = null
}

export function insertKey(w: Work, env: Env, key: Key): void {
  const s = w.insert ?? newInsert(w.cursor, 1)
  if ((key === '<Esc>' || key === '<C-c>') && !s.awaitingRegister) return exitInsert(w, env, s)
  w.insert = applyKey(w, env, key, s, true)
}

/** 外から入った文字列（貼り付け・IME の確定）を INSERT の入力として入れる */
export function insertExternal(w: Work, text: string): void {
  const s = w.insert ?? newInsert(w.cursor, 1)
  insertStr(w, text)
  w.insert = { ...s, keys: [...s.keys, ...[...text].map(charToKey)] }
}

/** 検索入力（/ ?）の1キー */
export function searchKey(w: Work, env: Env, key: Key): void {
  const si = w.searchInput
  if (!si) {
    w.mode = 'normal'
    return
  }
  const cancel = () => {
    w.mode = si.returnMode
    w.searchInput = null
  }
  if (si.awaitingRegister) {
    const r = key === '<Esc>' ? null : readRegister(w, key, env.options)
    w.searchInput = { ...si, text: si.text + (r ? r.text.replace(/\n/g, '') : ''), awaitingRegister: false }
    return
  }
  switch (key) {
    case '<Esc>':
    case '<C-c>':
      return cancel()
    case '<BS>':
    case '<C-h>':
      if (si.text === '') return cancel()
      w.searchInput = { ...si, text: [...si.text].slice(0, -1).join('') }
      return
    case '<C-u>':
      w.searchInput = { ...si, text: '' }
      return
    case '<C-w>':
      w.searchInput = { ...si, text: si.text.slice(0, wordBackStart(si.text, si.text.length)) }
      return
    case '<C-r>':
      w.searchInput = { ...si, awaitingRegister: true }
      return
    case '<CR>': {
      const pattern = si.text === '' ? w.search?.pattern : patternFromInput(si.text)
      w.mode = si.returnMode
      w.searchInput = null
      if (pattern === undefined) return bell(env)
      w.search = { pattern, forward: si.forward }
      w.hlsearch = true
      // 確定した検索は n と同じ動き。d/foo<CR> なら d に n を続ける
      env.queue.unshift(...[...si.prefix, 'n'].map(k => ({ key: k, remap: false })))
      return
    }
  }
  if (key === '<Tab>') {
    w.searchInput = { ...si, text: `${si.text}\t` }
    return
  }
  if (isPrintable(key)) w.searchInput = { ...si, text: si.text + key }
}
