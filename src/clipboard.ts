// OS のクリップボードを扱うコマンド。$ に依存しない純粋関数だけを置く。

/** $.session.info() の platform */
export type Platform = 'macos' | 'windows' | 'wsl' | 'linux' | 'unknown'

/** 読み出しに使うコマンドの候補。先頭から試す。空なら OS のクリップボードは読まない */
export function pasteCommands(platform: Platform): ReadonlyArray<readonly string[]> {
  switch (platform) {
    case 'macos':
      return [['pbpaste']]
    case 'linux':
    case 'wsl':
      return [
        ['wl-paste', '--no-newline'],
        ['xclip', '-selection', 'clipboard', '-o'],
        ['xsel', '--clipboard', '--output'],
      ]
    default:
      return []
  }
}

/**
 * 書き込みに使うコマンド。null なら Claude Code の $.ui.copy に任せる
 * （xclip などは裏に残り続けて process.run が終わらないため、Linux では直接呼ばない）。
 */
export function copyCommand(platform: Platform): readonly string[] | null {
  return platform === 'macos' ? ['pbcopy'] : null
}
