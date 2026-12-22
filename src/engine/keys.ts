// キーの表記。Claude Code のキーイベントと、nvim のマッピングの左辺・右辺を、同じ Key の列にそろえる。
import type { Key } from './types'

/** Claude Code の ui.key が渡すキーの形（ClientKeyEvent の必要な部分） */
export interface ClientKey {
  readonly key: string
  readonly ctrl?: boolean
  readonly shift?: boolean
  readonly meta?: boolean
}

const CLIENT_NAMES: Readonly<Record<string, Key>> = {
  return: '<CR>',
  enter: '<CR>',
  escape: '<Esc>',
  backspace: '<BS>',
  delete: '<Del>',
  tab: '<Tab>',
  space: ' ',
  up: '<Up>',
  down: '<Down>',
  left: '<Left>',
  right: '<Right>',
  home: '<Home>',
  end: '<End>',
  pageup: '<PageUp>',
  pagedown: '<PageDown>',
}

/** ui.key のイベントを Key にする。表せないものは null */
export function fromClientKey(e: ClientKey): Key | null {
  const name = e.key
  if (name.length === 1 || [...name].length === 1) {
    if (e.ctrl) {
      const ch = name.toLowerCase()
      if (ch === '[') return '<Esc>'
      return `<C-${ch}>`
    }
    if (e.meta) return `<M-${name}>`
    return name
  }
  const base = CLIENT_NAMES[name.toLowerCase()]
  if (base === undefined) return null
  if (base === ' ') return e.ctrl ? '<C-Space>' : ' '
  const inner = base.slice(1, -1)
  const mods = `${e.ctrl ? 'C-' : ''}${e.meta ? 'M-' : ''}${e.shift ? 'S-' : ''}`
  return mods ? `<${mods}${inner}>` : base
}

const SPECIAL_NAMES: Readonly<Record<string, Key>> = {
  // エンジン内部のキー: 検索の強調を消す（nvim の :noh を置き換えたもの）
  noh: '<Noh>',
  cr: '<CR>',
  enter: '<CR>',
  return: '<CR>',
  nl: '<CR>',
  esc: '<Esc>',
  bs: '<BS>',
  backspace: '<BS>',
  del: '<Del>',
  delete: '<Del>',
  tab: '<Tab>',
  up: '<Up>',
  down: '<Down>',
  left: '<Left>',
  right: '<Right>',
  home: '<Home>',
  end: '<End>',
  pageup: '<PageUp>',
  pagedown: '<PageDown>',
  space: ' ',
  lt: '<',
  bar: '|',
  bslash: '\\',
}

/** 表記として扱えないもの（実行すると別の機能が要る） */
export class UnsupportedKeyError extends Error {
  constructor(readonly token: string) {
    super(`unsupported key: ${token}`)
  }
}

/** '<c-R>' や '<S-cr>' を正規の Key にする */
function normalizeSpecial(body: string, leader: string): Key[] {
  const lower = body.toLowerCase()
  if (lower === 'leader') return parseKeys(leader, ' ')
  if (lower === 'nop') return []
  const named = SPECIAL_NAMES[lower]
  if (named !== undefined) return [named]
  const m = /^((?:[cmsad]-)+)(.+)$/i.exec(body)
  if (m) {
    const mods = m[1]!.toUpperCase().replace(/[AD]-/g, 'M-')
    let rest = m[2]!
    const restNamed = SPECIAL_NAMES[rest.toLowerCase()]
    if (restNamed !== undefined && restNamed.length > 1) rest = restNamed.slice(1, -1)
    else if (rest.length === 1) {
      if (mods === 'C-' && rest === '[') return ['<Esc>']
      if (mods.includes('C-')) rest = rest.toLowerCase()
      if (mods === 'S-') return [rest.toUpperCase()]
    } else if (restNamed === ' ') rest = 'Space'
    else throw new UnsupportedKeyError(`<${body}>`)
    const order = ['C-', 'M-', 'S-'].filter(x => mods.includes(x)).join('')
    return [`<${order}${rest}>`]
  }
  if (/^f\d{1,2}$/i.test(body)) return [`<${body.toUpperCase()}>`]
  throw new UnsupportedKeyError(`<${body}>`)
}

/**
 * マッピングの左辺・右辺の表記（'A<CR><Esc>'、'<C-r><C-r>"'）を Key の列にする。
 * <Cmd> <Plug> <SID> などの機能は扱えないので UnsupportedKeyError を投げる。
 */
export function parseKeys(notation: string, leader = '\\'): Key[] {
  const out: Key[] = []
  const chars = [...notation]
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!
    if (ch === '<') {
      const close = chars.indexOf('>', i + 1)
      if (close > i + 1) {
        const body = chars.slice(i + 1, close).join('')
        if (/^[a-z0-9-]+$/i.test(body) || /^[cmsad]-.$/i.test(body)) {
          const lower = body.toLowerCase()
          if (lower === 'cmd' || lower === 'plug' || lower === 'sid' || lower === 'sno' || lower === 'lua' || lower === 'expr') {
            throw new UnsupportedKeyError(`<${body}>`)
          }
          out.push(...normalizeSpecial(body, leader))
          i = close
          continue
        }
      }
    }
    out.push(ch)
  }
  return out
}

/** Key の列を表記に戻す（表示とマクロの保存に使う） */
export function formatKeys(keys: readonly Key[]): string {
  return keys.map(k => (k === '<' ? '<lt>' : k)).join('')
}

/** 文字として入力されるキーか（'<CR>' などの特殊キーでない） */
export function isPrintable(k: Key): boolean {
  return [...k].length === 1 || (k.length > 1 && !k.startsWith('<'))
}

/** 文字を引数に取るコマンド（f r など）のキーを、入る文字にする */
export function keyToChar(k: Key): string {
  return k === '<CR>' ? '\n' : k === '<Tab>' ? '\t' : k
}

/** 文字を、キー列として再生するときのキーにする */
export function charToKey(c: string): Key {
  return c === '\n' ? '<CR>' : c
}
