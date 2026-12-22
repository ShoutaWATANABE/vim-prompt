// Enter で送信するかの判定。$ に依存しない純粋関数だけを置く。
import type { Key, VimState } from './engine'
import { isInsertLike } from './engine'

/** 設定 enter の値。submit は Enter で送信、newline は Enter を nvim と同じ改行（と <CR> のマッピング）に使う */
export type EnterMode = 'submit' | 'newline'

export function readEnterMode(v: unknown): EnterMode {
  return v === 'newline' ? 'newline' : 'submit'
}

/**
 * このキーを入力欄に渡して送信させるか。
 * レジスタ名や f / r の文字を待っているとき、検索の入力中、選択中の Enter は、エンジンが使う。
 */
export function enterSubmits(s: VimState, key: Key, mode: EnterMode): boolean {
  if (mode !== 'submit' || key !== '<CR>') return false
  if (isInsertLike(s)) return !s.insert?.awaitingRegister && !s.insert?.awaitingCtrlG
  return s.mode === 'normal' && s.pending.length === 0
}
