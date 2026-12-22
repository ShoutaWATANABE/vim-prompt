// vim-prompt が $.state に置く値の契約。ターミナルのステータス行（StatusLine）と、ほかの画面のヒント行（PromptHint）はこれを読んで描く。

/** 色の組。'#rrggbb' */
export type VimPromptColor = { fg?: string; bg?: string; bold?: boolean }

/** モードの表示に出す内容 */
export type VimPromptView = {
  /** NORMAL / INSERT / VISUAL / V-LINE / V-BLOCK / REPLACE */
  mode: string
  color: VimPromptColor
  /** 途中まで打ったキー（マッピングの保留を含む） */
  pending: string
  /** 記録中のマクロのレジスタ */
  recording: string | null
  /** / ? の入力行（'/foo'）。入力中でなければ null */
  search: string | null
}

declare module 'claude-code' {
  interface PluginState {
    'vim-prompt': { view: VimPromptView | null }
  }
}
