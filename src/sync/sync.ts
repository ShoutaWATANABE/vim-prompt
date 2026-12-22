// nvim の設定との同期。dump.lua の出力（JSON）を読み、エンジンの設定・マッピングの表・色にする。
// nvim の実行とキャッシュの読み書きは呼び出し側（hooks/register.tsx）が渡す。ここは $ に依存しない。
import { compileKeymaps, EMPTY_TABLE, UNSUPPORTED_KEY, type KeymapEntry, type Skipped } from '../engine/mappings'
import { DEFAULT_OPTIONS, type Options } from '../engine/types'
import type { EngineCtx } from '../engine'

/** ハイライトの1グループ。色は '#rrggbb' */
export interface Hl {
  readonly fg?: string
  readonly bg?: string
  readonly bold?: boolean
}

/** dump.lua の出力。項目を変えたら dump.lua も直す */
export interface DumpData {
  readonly version: 1
  readonly leader: string
  readonly options: {
    readonly timeoutlen: number
    readonly shiftwidth: number
    readonly expandtab: boolean
    readonly tabstop: number
    readonly ignorecase: boolean
    readonly smartcase: boolean
    readonly clipboard: string
  }
  readonly keymaps: readonly KeymapEntry[]
  readonly highlights: Readonly<Record<string, Hl | null>>
}

export type ModeHl = 'normal' | 'insert' | 'visual' | 'replace' | 'command'

export interface Colors {
  /** NORMAL / VISUAL のブロックカーソル */
  readonly cursor: Required<Pick<Hl, 'fg' | 'bg'>>
  readonly visual: Hl
  readonly search: Hl
  /** lualine の a セクション（モード表示） */
  readonly modes: Readonly<Record<ModeHl, Hl>>
}

/** nvim から取れなかったときの色（Benokai と lualine の既定のテーマから取った値） */
export const DEFAULT_COLORS: Colors = {
  cursor: { fg: '#272822', bg: '#f8f8f0' },
  visual: { bg: '#49483e' },
  search: { fg: '#262626', bg: '#bcbcbc' },
  modes: {
    normal: { fg: '#202020', bg: '#dfff00', bold: true },
    insert: { fg: '#00005f', bg: '#00dfff', bold: true },
    visual: { fg: '#202020', bg: '#ffaf00', bold: true },
    replace: { fg: '#ffffff', bg: '#af0000', bold: true },
    command: { fg: '#202020', bg: '#00d700', bold: true },
  },
}

export type SyncSource = 'nvim' | 'cache' | 'default'

/** 同期の結果。エンジンに渡す ctx と、/vim-prompt status で見せる情報 */
export interface Synced {
  readonly ctx: EngineCtx
  readonly colors: Colors
  readonly skipped: readonly Skipped[]
  readonly mappings: number
  readonly source: SyncSource
  /** nvim から取れなかった理由（source が nvim でないとき） */
  readonly error: string | null
  /** 取り込んだ時刻（ミリ秒）。default のときは null */
  readonly at: number | null
}

/** $.store に置く形 */
export interface Cached {
  readonly at: number
  readonly data: DumpData
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)

function readHl(v: unknown): Hl | null {
  if (!isObj(v)) return null
  const out: { fg?: string; bg?: string; bold?: boolean } = {}
  if (isColor(v.fg)) out.fg = v.fg
  if (isColor(v.bg)) out.bg = v.bg
  if (v.bold === true) out.bold = true
  return out.fg || out.bg ? out : null
}

function readKeymap(v: unknown): KeymapEntry | null {
  if (!isObj(v) || typeof v.mode !== 'string' || typeof v.lhs !== 'string') return null
  return {
    mode: v.mode,
    lhs: v.lhs,
    rhs: typeof v.rhs === 'string' ? v.rhs : undefined,
    noremap: v.noremap === true,
    expr: v.expr === true,
    callback: v.callback === true ? true : undefined,
  }
}

/** dump.lua の出力（または $.store の値）を検めて読む。形が違えば null */
export function parseDump(v: unknown): DumpData | null {
  const raw = typeof v === 'string' ? safeJson(lastJsonLine(v)) : v
  if (!isObj(raw) || raw.version !== 1 || !isObj(raw.options) || !Array.isArray(raw.keymaps)) return null
  const o = raw.options
  const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : d)
  const highlights: Record<string, Hl | null> = {}
  if (isObj(raw.highlights)) for (const [k, h] of Object.entries(raw.highlights)) highlights[k] = readHl(h)
  return {
    version: 1,
    leader: typeof raw.leader === 'string' ? raw.leader : '\\',
    options: {
      timeoutlen: num(o.timeoutlen, DEFAULT_OPTIONS.timeoutlen),
      shiftwidth: num(o.shiftwidth, DEFAULT_OPTIONS.shiftwidth),
      expandtab: o.expandtab === true,
      tabstop: num(o.tabstop, DEFAULT_OPTIONS.tabstop) || DEFAULT_OPTIONS.tabstop,
      ignorecase: o.ignorecase === true,
      smartcase: o.smartcase === true,
      clipboard: typeof o.clipboard === 'string' ? o.clipboard : '',
    },
    keymaps: raw.keymaps.map(readKeymap).filter((k): k is KeymapEntry => k !== null),
    highlights,
  }
}

/** nvim が設定の読み込み中に何か書いても、最後の JSON の行だけを読む */
function lastJsonLine(s: string): string {
  const lines = s.split('\n').filter(l => l.trim().startsWith('{'))
  return lines[lines.length - 1] ?? ''
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}

export function toOptions(d: DumpData): Options {
  const o = d.options
  return {
    timeoutlen: o.timeoutlen,
    shiftwidth: o.shiftwidth === 0 ? o.tabstop : o.shiftwidth,
    expandtab: o.expandtab,
    tabstop: o.tabstop,
    ignorecase: o.ignorecase,
    smartcase: o.smartcase,
    unnamedplus: o.clipboard.split(',').some(c => c === 'unnamedplus' || c === 'unnamed'),
  }
}

export function toColors(d: DumpData): Colors {
  const h = d.highlights
  const D = DEFAULT_COLORS
  const mode = (name: ModeHl): Hl => {
    const v = h[`lualine_a_${name}`]
    return v?.bg ? v : D.modes[name]
  }
  const cur = h.Cursor
  return {
    cursor: cur?.bg ? { bg: cur.bg, fg: cur.fg ?? D.cursor.fg } : D.cursor,
    visual: h.Visual?.bg ? h.Visual : D.visual,
    search: h.Search?.bg ? h.Search : D.search,
    modes: {
      normal: mode('normal'),
      insert: mode('insert'),
      visual: mode('visual'),
      replace: mode('replace'),
      command: mode('command'),
    },
  }
}

export function build(data: DumpData | null, source: SyncSource, error: string | null, at: number | null): Synced {
  if (!data) {
    return {
      ctx: { options: DEFAULT_OPTIONS, maps: EMPTY_TABLE },
      colors: DEFAULT_COLORS,
      skipped: [],
      mappings: 0,
      source: 'default',
      error,
      at: null,
    }
  }
  const { table, skipped } = compileKeymaps(data.keymaps, data.leader)
  const mappings = table.n.length + table.x.length + table.o.length + table.i.length
  return { ctx: { options: toOptions(data), maps: table }, colors: toColors(data), skipped, mappings, source, error, at }
}

export interface SyncIo {
  /** nvim を実行して標準出力を返す。失敗は reject */
  readonly run: () => Promise<string>
  readonly load: () => Promise<unknown>
  readonly save: (c: Cached) => Promise<void>
  readonly now: () => Promise<number>
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/**
 * nvim から取り込む。失敗したら前回の値（$.store）、それも無ければ既定値で動く。
 * どの場合も reject しない（入力欄を壊さないため）。
 */
export async function loadSync(io: SyncIo): Promise<Synced> {
  let error: string
  try {
    const data = parseDump(await io.run())
    if (data) {
      // 時刻が取れない・保存できないだけなら、取り込めた値はそのまま使う
      const at = await io.now().catch(() => null)
      if (at !== null) await io.save({ at, data }).catch(() => undefined)
      return build(data, 'nvim', null, at)
    }
    error = 'could not read the output of nvim'
  } catch (err) {
    error = message(err)
  }
  try {
    const cached = await io.load()
    if (isObj(cached) && typeof cached.at === 'number') {
      const data = parseDump(cached.data)
      if (data) return build(data, 'cache', error, cached.at)
    }
  } catch (err) {
    error = `${error} / the cached config is unreadable too: ${message(err)}`
  }
  return build(null, 'default', error, null)
}

/**
 * 通知するべき「取り込めなかったマッピング」。<Cmd>・<Plug>・Ex コマンド・lua の関数・ウィンドウ操作は
 * 入力欄では意味がないので除き、キーの表記を扱えないもの（mod の未実装）だけを残す。
 */
export function unsupported(skipped: readonly Skipped[]): Skipped[] {
  return skipped.filter(s => s.reason.startsWith(UNSUPPORTED_KEY) && !/<(?:Cmd|Plug|SID|SNR)>/i.test(s.reason))
}
