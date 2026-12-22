// 作業用の状態（1回の feed の間だけ書き換える）と、undo / redo・マーク・ベル。
import { clampNormal, lineStart } from './text'
import type { Effect, InsertSession, Key, Options, Snapshot, VimState } from './types'

export type Work = { -readonly [K in keyof VimState]: VimState[K] }

/** 処理待ちのキー。remap=false はマッピングを通さない（noremap の右辺、. の再生） */
export interface QueueItem {
  readonly key: Key
  readonly remap: boolean
  /** マッピングを展開した深さ（再帰の上限に使う） */
  readonly depth?: number
}

export interface Env {
  readonly options: Options
  readonly effects: Effect[]
  /** 先頭から処理する。@ と . はここへキーを差し込む */
  readonly queue: QueueItem[]
  /** 1キーの処理の間だけ使う記録 */
  readonly meta: {
    /** NORMAL で実行し終えたコマンドのキー列（. の記録に使う） */
    cmdKeys: readonly Key[] | null
    /** u / <C-r> を実行した（undo の記録をしない） */
    undid: boolean
  }
}

export function toWork(s: VimState): Work {
  return { ...s }
}

export function snapshot(w: Work): Snapshot {
  return { text: w.text, cursor: w.cursor }
}

export function bell(env: Env): void {
  env.effects.push({ type: 'bell' })
}

const UNDO_LIMIT = 200

/** 変更前の状態を undo に積む */
export function pushUndo(w: Work, before: Snapshot): void {
  const undo = [...w.undo, before]
  if (undo.length > UNDO_LIMIT) undo.shift()
  w.undo = undo
  w.redo = []
}

/** 2つの文字列で最初に違う位置 */
function firstDiff(a: string, b: string): number {
  const n = Math.min(a.length, b.length)
  let k = 0
  while (k < n && a.charCodeAt(k) === b.charCodeAt(k)) k++
  return k
}

export function undo(w: Work, env: Env, count: number): void {
  env.meta.undid = true
  for (let n = 0; n < count; n++) {
    const prev = w.undo[w.undo.length - 1]
    if (!prev) {
      if (n === 0) bell(env)
      return
    }
    w.undo = w.undo.slice(0, -1)
    w.redo = [...w.redo, snapshot(w)]
    // vim と同じく、変更前のカーソルが変わった行にあればそこへ戻す。なければ変わった位置へ
    const at = firstDiff(w.text, prev.text)
    w.text = prev.text
    const sameLine = lineStart(w.text, Math.min(prev.cursor, w.text.length)) === lineStart(w.text, Math.min(at, w.text.length))
    w.cursor = clampNormal(w.text, sameLine ? prev.cursor : at)
  }
}

export function redo(w: Work, env: Env, count: number): void {
  env.meta.undid = true
  for (let n = 0; n < count; n++) {
    const next = w.redo[w.redo.length - 1]
    if (!next) {
      if (n === 0) bell(env)
      return
    }
    w.redo = w.redo.slice(0, -1)
    w.undo = [...w.undo, snapshot(w)]
    const at = firstDiff(w.text, next.text)
    w.text = next.text
    w.cursor = clampNormal(w.text, at)
  }
}

export function setMark(w: Work, name: string, pos: number): void {
  w.marks = { ...w.marks, [name]: pos }
}

export function newInsert(start: number, count: number, extra: Partial<InsertSession> = {}): InsertSession {
  return {
    count,
    start,
    repeatPrefix: '',
    keys: [],
    replaced: [],
    block: null,
    awaitingRegister: false,
    awaitingCtrlG: false,
    ...extra,
  }
}
