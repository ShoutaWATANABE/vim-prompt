// vim エンジンの状態と出力の型。エンジンは純粋関数で、外部とのやり取りは Effect で返す。

/** vim 表記のキー1つ。印字できる文字はその文字のまま（'<' や ' ' も1文字）、それ以外は '<CR>' '<Esc>' '<C-r>' など。 */
export type Key = string

export type Mode = 'normal' | 'insert' | 'replace' | 'visual' | 'vline' | 'vblock' | 'search'

/** 打った文字がそのまま入るモード */
export const isInsertLike = (s: { readonly mode: Mode }): boolean => s.mode === 'insert' || s.mode === 'replace'
/** 選択中のモード */
export const isVisual = (s: { readonly mode: Mode }): boolean => s.mode === 'visual' || s.mode === 'vline' || s.mode === 'vblock'

export type RegisterKind = 'char' | 'line' | 'block'

export interface Register {
  /** 行単位（line）のときは末尾の改行を含まない */
  readonly text: string
  readonly kind: RegisterKind
  /** マクロとして記録したキー列（q で記録したときだけ） */
  readonly keys?: readonly Key[]
}

export interface Snapshot {
  readonly text: string
  readonly cursor: number
}

export interface Search {
  /** JS の正規表現のソース */
  readonly pattern: string
  readonly forward: boolean
}

export interface Options {
  readonly timeoutlen: number
  readonly shiftwidth: number
  readonly expandtab: boolean
  readonly tabstop: number
  readonly ignorecase: boolean
  readonly smartcase: boolean
  /** clipboard=unnamedplus: 無名レジスタの読み書きを "+ に向ける */
  readonly unnamedplus: boolean
}

export const DEFAULT_OPTIONS: Options = {
  timeoutlen: 1000,
  shiftwidth: 8,
  expandtab: false,
  tabstop: 8,
  ignorecase: false,
  smartcase: false,
  unnamedplus: false,
}

/** 矩形の I / A / c で、Esc のときに残りの行へ入れる位置 */
export interface BlockInsert {
  readonly firstLine: number
  readonly lastLine: number
  /** 入れる表示列 */
  readonly col: number
  /** 最初の行で入力を始めた位置 */
  readonly start: number
  /** 短い行を空白で埋めて入れる（A） */
  readonly pad: boolean
  /** 各行の行末に入れる（$ を使った A） */
  readonly toEnd: boolean
}

/** INSERT / REPLACE の1回分の情報 */
export interface InsertSession {
  /** 3i のような回数。Esc で残りを繰り返す */
  readonly count: number
  /** 入力を始めた位置（回数の繰り返しで、ここからカーソルまでを複製する） */
  readonly start: number
  /** 繰り返すときに前に付ける文字列（o / O は改行） */
  readonly repeatPrefix: string
  /** この INSERT で打ったキー（回数の繰り返しと . に使う） */
  readonly keys: Key[]
  /** REPLACE で上書きした元の文字（BS で戻す） */
  readonly replaced: string[]
  /** 矩形の I / A / c: Esc のときに他の行へ同じ文字列を入れる */
  readonly block: BlockInsert | null
  /** <C-r> の次のキー待ち */
  readonly awaitingRegister: boolean
  /** <C-g> の次のキー待ち（<C-g>u は何もしない） */
  readonly awaitingCtrlG: boolean
}

export interface SearchInput {
  readonly text: string
  readonly forward: boolean
  /** "/" の前に打っていた NORMAL / VISUAL のキー（d/foo<CR> の d など） */
  readonly prefix: readonly Key[]
  readonly returnMode: Mode
  /** <C-r> の次のキー待ち */
  readonly awaitingRegister?: boolean
}

export interface VimState {
  readonly text: string
  /** UTF-16 のオフセット。常に書記素の境界にある */
  readonly cursor: number
  readonly mode: Mode
  /** NORMAL / VISUAL で途中まで打ったコマンド */
  readonly pending: readonly Key[]
  /** VISUAL の起点 */
  readonly anchor: number
  /** 上下移動で保つ表示列。$ のあとは Infinity */
  readonly curswant: number | null
  readonly registers: Readonly<Record<string, Register>>
  readonly undo: readonly Snapshot[]
  readonly redo: readonly Snapshot[]
  /** いま進行中の変更の開始時点（INSERT 1回で undo 1単位にするため） */
  readonly changeStart: Snapshot | null
  readonly marks: Readonly<Record<string, number>>
  readonly recording: { readonly reg: string; readonly keys: readonly Key[] } | null
  readonly lastMacro: string | null
  /** . で繰り返すキー列 */
  readonly lastChange: readonly Key[] | null
  /** 記録中の変更（INSERT を抜けるまで続く） */
  readonly changeKeys: readonly Key[] | null
  readonly lastFind: { readonly cmd: 'f' | 't' | 'F' | 'T'; readonly char: string } | null
  readonly search: Search | null
  readonly hlsearch: boolean
  readonly searchInput: SearchInput | null
  readonly insert: InsertSession | null
  readonly lastVisual: { readonly anchor: number; readonly cursor: number; readonly mode: Mode } | null
  /** マッピングの判定待ちのキー */
  readonly mapBuf: readonly Key[]
  readonly mapSince: number
}

export type Effect =
  /** "+ への書き込み */
  | { readonly type: 'clipboard'; readonly text: string }
  /** この時刻に timeout() を呼ぶ */
  | { readonly type: 'timeout'; readonly at: number }
  | { readonly type: 'bell' }
  /** エンジンが扱わないキー。入力欄の既定の動作に任せる */
  | { readonly type: 'passthrough'; readonly key: Key }

export interface FeedResult {
  readonly state: VimState
  readonly effects: readonly Effect[]
}

export function initialState(text = '', cursor = 0): VimState {
  return {
    text,
    cursor,
    mode: 'insert',
    pending: [],
    anchor: 0,
    curswant: null,
    registers: {},
    undo: [],
    redo: [],
    changeStart: null,
    marks: {},
    recording: null,
    lastMacro: null,
    lastChange: null,
    changeKeys: null,
    lastFind: null,
    search: null,
    hlsearch: false,
    searchInput: null,
    insert: null,
    lastVisual: null,
    mapBuf: [],
    mapSince: 0,
  }
}
