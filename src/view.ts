// 表示まわり。エンジンの状態から、入力欄の装飾と、モード表示（ステータス行やヒント行の先頭）の中身を求める。
// $ に依存しない純粋関数だけを置く。
import type { PromptDecoration } from 'claude-code'
import type { VimPromptView } from '../types'
import { formatKeys, isVisual, type Options, type VimState } from './engine'
import { blockSegments } from './engine/operators'
import { allMatches } from './engine/search'
import { charAt, nextG } from './engine/text'
import { blockRange, visualRange } from './engine/visual'
import { toWork } from './engine/history'
import type { Colors, Hl, ModeHl } from './sync/sync'

function paint(start: number, end: number, hl: Hl): PromptDecoration {
  return {
    start,
    end,
    ...(hl.fg ? { color: hl.fg } : {}),
    ...(hl.bg ? { backgroundColor: hl.bg } : {}),
    ...(hl.bold ? { bold: true } : {}),
  }
}

/** 選択範囲の [開始, 終了) の列 */
function selection(s: VimState): Array<readonly [number, number]> {
  const w = toWork(s)
  if (s.mode === 'vblock') {
    return blockSegments(s.text, blockRange(w))
      .filter(seg => !seg.short && seg.end > seg.start)
      .map(seg => [seg.start, seg.end] as const)
  }
  const r = visualRange(w)
  return r.end > r.start ? [[r.start, r.end]] : []
}

/**
 * 入力欄に重ねる装飾。後に置いたものが勝つので、検索の一致 → 選択範囲 → カーソルの順に並べる。
 * INSERT のカーソルは入力欄のものをそのまま使う。
 */
export function decorations(s: VimState, colors: Colors, options: Options): PromptDecoration[] {
  const out: PromptDecoration[] = []
  if (s.hlsearch && s.search && s.text !== '') {
    for (const [a, b] of allMatches(s.text, s.search, options)) out.push(paint(a, b, colors.search))
  }
  if (isVisual(s)) {
    for (const [a, b] of selection(s)) out.push(paint(a, b, colors.visual))
  }
  if (s.mode === 'normal' || isVisual(s)) {
    const ch = charAt(s.text, s.cursor)
    if (ch === '' || ch === '\n') {
      // 行末や空の行: 文字が無いので、空白を1つ描いてカーソルにする（空の入力欄には描かれない）
      out.push({ start: s.cursor, end: s.cursor, virtualText: ' ', backgroundColor: colors.cursor.bg })
    } else {
      out.push(paint(s.cursor, nextG(s.text, s.cursor), colors.cursor))
    }
  }
  return out
}

const LABELS: Readonly<Record<VimState['mode'], readonly [string, ModeHl]>> = {
  normal: ['NORMAL', 'normal'],
  insert: ['INSERT', 'insert'],
  replace: ['REPLACE', 'replace'],
  visual: ['VISUAL', 'visual'],
  vline: ['V-LINE', 'visual'],
  vblock: ['V-BLOCK', 'visual'],
  search: ['COMMAND', 'command'],
}

/** モード表示に出す内容 */
export function modeView(s: VimState, colors: Colors): VimPromptView {
  const [label, hl] = LABELS[s.mode]
  const si = s.searchInput
  return {
    mode: label,
    color: colors.modes[hl],
    pending: formatKeys([...s.pending, ...s.mapBuf]),
    recording: s.recording?.reg ?? null,
    search: si ? `${si.forward ? '/' : '?'}${si.text}` : null,
  }
}

export function sameView(a: VimPromptView | null, b: VimPromptView | null): boolean {
  if (a === null || b === null) return a === b
  return (
    a.mode === b.mode &&
    a.color === b.color &&
    a.pending === b.pending &&
    a.recording === b.recording &&
    a.search === b.search
  )
}
