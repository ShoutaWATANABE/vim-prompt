// nvim のキーマップを取り込み、エンジンで使える形にする。
// 取り込めないもの（<Cmd>・: で始まる右辺・lua の関数など）は理由をつけて捨てる。
import { UnsupportedKeyError, parseKeys } from './keys'
import type { Key } from './types'

/** エンジンのマッピングのモード。n=NORMAL、x=VISUAL、o=オペレータの後、i=INSERT / REPLACE */
export type MapMode = 'n' | 'x' | 'o' | 'i'

export interface Mapping {
  readonly lhs: readonly Key[]
  readonly rhs: readonly Key[]
  readonly noremap: boolean
}

export type MapTable = Readonly<Record<MapMode, readonly Mapping[]>>

export const EMPTY_TABLE: MapTable = { n: [], x: [], o: [], i: [] }

/** nvim_get_keymap の1件（使う項目だけ） */
export interface KeymapEntry {
  readonly mode: string
  readonly lhs: string
  readonly rhs?: string
  readonly noremap?: boolean | number
  readonly expr?: boolean | number
  readonly callback?: unknown
}

/** キーの表記を扱えないときの理由の書き出し（sync.ts の unsupported が見分けるのに使う） */
export const UNSUPPORTED_KEY = 'unsupported key'

export interface Skipped {
  readonly mode: string
  readonly lhs: string
  readonly reason: string
}

/** nvim のモードの文字を、エンジンのモードへ読み替える。対応しないモード（c s t など）は空 */
function engineModes(mode: string): MapMode[] {
  switch (mode) {
    case 'n':
      return ['n']
    case 'i':
    case '!':
      return ['i']
    case 'v':
    case 'x':
      return ['x']
    case 'o':
      return ['o']
    case ' ':
    case '':
      return ['n', 'x', 'o']
    default:
      return []
  }
}

/**
 * 右辺のうち、エンジンの機能で置き換えられるものを書き換える。
 * - :noh / <Cmd>noh<CR> → 内部キー <Noh>
 * - hlslens の <Cmd>lua …<CR>（検索の強調表示だけを足すもの）→ 取り除く
 * - <C-G>u（INSERT の undo の区切り）→ 取り除く。INSERT 1回を undo の1単位にしているため
 */
export function rewriteRhs(rhs: string): string {
  return rhs
    .replace(/(?:<Cmd>|:)\s*noh(?:lsearch)?\s*<CR>/gi, '<Noh>')
    .replace(/<Cmd>lua\b(?:(?!<CR>).)*hlslens(?:(?!<CR>).)*<CR>/gi, '')
    .replace(/<C-G>u/gi, '')
}

/** 取り込めない理由。取り込めるなら null */
function rejectReason(e: KeymapEntry, rhs: string, mode: MapMode): string | null {
  if (e.expr) return 'expr mapping'
  if (e.rhs === undefined || e.rhs === '') return e.callback !== undefined ? 'Lua function' : 'empty right-hand side'
  if (rhs === '') return 'empty right-hand side after rewriting'
  if (/^\s*:/.test(rhs)) return 'Ex command'
  if (/<C-R>=/i.test(rhs)) return 'expression register'
  if (mode !== 'i' && /<C-w>/i.test(rhs)) return 'window command'
  return null
}

function startsWith(a: readonly Key[], b: readonly Key[]): boolean {
  if (b.length > a.length) return false
  for (let k = 0; k < b.length; k++) if (a[k] !== b[k]) return false
  return true
}

/** 右辺のどこかに、捨てたマッピングの左辺が現れるか（remap のとき、それを呼べなくなる） */
function callsAny(rhs: readonly Key[], lhss: readonly (readonly Key[])[]): boolean {
  for (let i = 0; i < rhs.length; i++) {
    for (const l of lhss) if (l.length > 0 && startsWith(rhs.slice(i), l)) return true
  }
  return false
}

/**
 * nvim_get_keymap の結果からマッピングの表を作る。
 * leader は <Leader> を展開する文字列（nvim の出力では展開済みだが、手書きの設定のために受ける）。
 */
export function compileKeymaps(entries: readonly KeymapEntry[], leader = '\\'): { table: MapTable; skipped: Skipped[] } {
  const skipped: Skipped[] = []
  const kept: Record<MapMode, Mapping[]> = { n: [], x: [], o: [], i: [] }
  const dropped: Record<MapMode, Key[][]> = { n: [], x: [], o: [], i: [] }
  const keptFrom: Record<MapMode, Array<{ m: Mapping; e: KeymapEntry }>> = { n: [], x: [], o: [], i: [] }

  for (const e of entries) {
    const modes = engineModes(e.mode)
    if (modes.length === 0) continue
    let lhs: Key[]
    try {
      lhs = parseKeys(e.lhs, leader)
    } catch (err) {
      if (!(err instanceof UnsupportedKeyError)) throw err
      skipped.push({ mode: e.mode, lhs: e.lhs, reason: `${UNSUPPORTED_KEY} ${err.token}` })
      continue
    }
    if (lhs.length === 0) continue
    const rhsText = rewriteRhs(e.rhs ?? '')
    for (const mode of modes) {
      const reason = rejectReason(e, rhsText, mode)
      let rhs: Key[] | null = null
      let why = reason
      if (!why) {
        try {
          rhs = parseKeys(rhsText, leader)
        } catch (err) {
          if (!(err instanceof UnsupportedKeyError)) throw err
          why = `${UNSUPPORTED_KEY} ${err.token}`
        }
      }
      if (why || !rhs) {
        dropped[mode].push(lhs)
        if (!skipped.some(s => s.lhs === e.lhs && s.mode === e.mode)) skipped.push({ mode: e.mode, lhs: e.lhs, reason: why ?? 'unknown' })
        continue
      }
      // 同じ左辺は後のもので上書き（nvim と同じ）
      const prev = keptFrom[mode].findIndex(x => x.m.lhs.join('\u0000') === lhs.join('\u0000'))
      const m: Mapping = { lhs, rhs, noremap: Boolean(e.noremap) }
      if (prev >= 0) keptFrom[mode].splice(prev, 1)
      keptFrom[mode].push({ m, e })
    }
  }

  // remap の右辺が、捨てたマッピングを呼ぶなら、それも捨てる（ww → gcc など）。連鎖が止まるまで繰り返す
  for (const mode of ['n', 'x', 'o', 'i'] as const) {
    let changed = true
    while (changed) {
      changed = false
      for (let k = keptFrom[mode].length - 1; k >= 0; k--) {
        const { m, e } = keptFrom[mode][k]!
        if (m.noremap || !callsAny(m.rhs, dropped[mode])) continue
        keptFrom[mode].splice(k, 1)
        dropped[mode].push([...m.lhs])
        skipped.push({ mode: e.mode, lhs: e.lhs, reason: 'calls a mapping that could not be imported' })
        changed = true
      }
    }
    kept[mode] = keptFrom[mode].map(x => x.m)
  }
  return { table: kept, skipped }
}

/** buf と完全に一致するマッピングと、buf で始まるより長いマッピングがあるか */
export function lookup(list: readonly Mapping[], buf: readonly Key[]): { exact: Mapping | null; longer: boolean } {
  let exact: Mapping | null = null
  let longer = false
  for (const m of list) {
    if (m.lhs.length === buf.length && startsWith(m.lhs, buf)) exact = m
    else if (m.lhs.length > buf.length && startsWith(m.lhs, buf)) longer = true
  }
  return { exact, longer }
}

/** keys の先頭に一致する、いちばん長いマッピング */
export function longestMatch(list: readonly Mapping[], keys: readonly Key[]): Mapping | null {
  let best: Mapping | null = null
  for (const m of list) if (startsWith(keys, m.lhs) && (!best || m.lhs.length > best.lhs.length)) best = m
  return best
}

export function rhsStartsWithLhs(m: Mapping): boolean {
  return startsWith(m.rhs, m.lhs)
}
