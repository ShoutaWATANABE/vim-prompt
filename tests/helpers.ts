// テストの補助。'|' でカーソル位置を表した文字列から状態を作り、キー表記を打ち込む。
import { DEFAULT_CTX, feed, initialState, timeout, type EngineCtx } from '../src/engine'
import { parseKeys } from '../src/engine/keys'
import type { Effect, Mode, VimState } from '../src/engine/types'

/** 'ab|c' → text 'abc'、cursor 2 */
export function at(marked: string, mode: Mode = 'normal'): VimState {
  const cursor = marked.indexOf('|')
  if (cursor < 0) throw new Error(`no cursor in ${marked}`)
  return { ...initialState(marked.slice(0, cursor) + marked.slice(cursor + 1), cursor), mode }
}

/** 状態をカーソル付きの文字列にする */
export function show(s: VimState): string {
  return `${s.text.slice(0, s.cursor)}|${s.text.slice(s.cursor)}`
}

/** キー表記（'dw'、'ciw<Esc>'）を順に打つ。最後に保留が残れば期限を過ぎたことにする */
export function type(s: VimState, keys: string, ctx: EngineCtx = DEFAULT_CTX): { state: VimState; effects: Effect[] } {
  let state = s
  const effects: Effect[] = []
  let now = 1_000
  for (const k of parseKeys(keys, ' ')) {
    const r = feed(state, k, now++, ctx)
    state = r.state
    effects.push(...r.effects)
  }
  if (state.mapBuf.length > 0) {
    const r = timeout(state, now + ctx.options.timeoutlen, ctx)
    state = r.state
    effects.push(...r.effects)
  }
  return { state, effects }
}

/** at → type → show をまとめたもの */
export function run(marked: string, keys: string, ctx: EngineCtx = DEFAULT_CTX, mode: Mode = 'normal'): string {
  return show(type(at(marked, mode), keys, ctx).state)
}
