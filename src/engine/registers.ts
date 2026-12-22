// レジスタ: 無名 "、"0（ヤンク）、"1〜"9 と "-（削除）、"a〜"z（大文字で追記）、"+（クリップボード）、"_（捨てる）。
import type { Effect, Options, Register, VimState } from './types'

export const VALID_REGISTERS = /^[a-zA-Z0-9"+*_\-.]$/

/** 書き込み先として指定できるか */
export function isWritable(name: string): boolean {
  return /^[a-zA-Z0-9"+*_\-]$/.test(name)
}

/**
 * レジスタへ書き込む。
 * kind=yank は "0、kind=delete は1行未満なら "-、それ以外は "1 へ（古いものを "2〜"9 へ送る）。
 * clipboard=unnamedplus なら、指定なしの書き込みは "+ にも入れて clipboard の Effect を出す。
 */
export function writeRegister(
  regs: Readonly<Record<string, Register>>,
  name: string | null,
  reg: Register,
  kind: 'yank' | 'delete',
  options: Options,
  effects: Effect[],
): Record<string, Register> {
  const out: Record<string, Register> = { ...regs }
  if (name === '_') return out
  if (name !== null && /^[a-z]$/.test(name)) {
    out[name] = reg
    out['"'] = reg
    return out
  }
  if (name !== null && /^[A-Z]$/.test(name)) {
    const lower = name.toLowerCase()
    const prev = out[lower]
    const merged: Register = prev
      ? prev.kind === 'line' || reg.kind === 'line'
        ? { text: `${prev.text}\n${reg.text}`, kind: 'line' }
        : { text: prev.text + reg.text, kind: prev.kind }
      : reg
    out[lower] = merged
    out['"'] = merged
    return out
  }
  if (name === '+' || name === '*') {
    out['+'] = reg
    out['"'] = reg
    effects.push({ type: 'clipboard', text: clipboardText(reg) })
    return out
  }
  // 指定なし（または "）
  out['"'] = reg
  if (kind === 'yank') {
    out['0'] = reg
  } else if (reg.kind === 'char' && !reg.text.includes('\n')) {
    out['-'] = reg
  } else {
    for (let n = 9; n > 1; n--) {
      const prev = out[String(n - 1)]
      if (prev) out[String(n)] = prev
    }
    out['1'] = reg
  }
  if (options.unnamedplus) {
    out['+'] = reg
    effects.push({ type: 'clipboard', text: clipboardText(reg) })
  }
  return out
}

/** クリップボードへ書く文字列。行単位は末尾に改行を付ける（nvim と同じ） */
export function clipboardText(reg: Register): string {
  return reg.kind === 'line' ? `${reg.text}\n` : reg.text
}

/** レジスタを読む。指定なしは clipboard=unnamedplus なら "+、そうでなければ " */
export function readRegister(state: VimState, name: string | null, options: Options): Register | null {
  const key = name === null || name === '"' ? (options.unnamedplus ? '+' : '"') : name === '*' ? '+' : name.toLowerCase()
  if (key === '.') return null
  return state.registers[key] ?? (key === '+' ? state.registers['"'] ?? null : null)
}

/**
 * OS から読んだクリップボードの中身を "+ に入れる（配線側が呼ぶ）。
 * いま入っているものと同じ文字列なら、行単位などの種類をそのまま保つ。
 */
export function setClipboard(state: VimState, text: string): VimState {
  const current = state.registers['+']
  if (current && clipboardText(current) === text) return state
  const reg: Register = text.endsWith('\n') ? { text: text.slice(0, -1), kind: 'line' } : { text, kind: 'char' }
  return { ...state, registers: { ...state.registers, '+': reg } }
}
