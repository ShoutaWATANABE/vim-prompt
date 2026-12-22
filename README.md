# vim-prompt

English | [日本語](README.ja.md)

Vim-like modal editing for the [Claude Code](https://claude.com/claude-code) prompt, with keymaps, options and colors synced from your own Neovim config.

- NORMAL, INSERT, REPLACE, VISUAL, V-LINE and V-BLOCK modes, with operators, text objects, registers, macros, marks, search, undo and `.`
- Your Neovim mappings work in the prompt (see [what is synced](#neovim-sync))
- Word motions and block selections handle Japanese text and emoji
- Neovim is optional: without it, the mod uses built-in defaults

This is an unofficial, personal project. It is not affiliated with Anthropic or Neovim.

## Requirements

- Claude Code with support for mods. Developed and tested on 2.1.355
- macOS. Linux and WSL have clipboard support in the code, but it has not been tried on a real machine. Windows is not supported
- Neovim on your `PATH`, only if you want to sync your config

## Install

In the Claude Code prompt:

```
/plugin install vim-prompt --marketplace ShoutaWATANABE/vim-prompt
```

Or from a shell:

```bash
claude plugin install vim-prompt --marketplace ShoutaWATANABE/vim-prompt
```

## The Enter key

Choose what Enter does with the `enter` option, at install time or later in `/config`.

| Value | Enter | How to submit |
| --- | --- | --- |
| `submit` (default) | Sends the prompt in INSERT, and in NORMAL when no command is pending. It wins over your own `<CR>` mappings | Enter |
| `newline` | Inserts a newline in INSERT and runs your `<CR>` mapping in NORMAL | A key that your terminal sends as a submit |

With `submit`, insert a newline with Shift+Enter, Option (Alt)+Enter or Ctrl+J, if your terminal passes them through.

With `newline`, your terminal must send the sequence `\x1b[13;9u`, which Claude Code reads as a submit. In Ghostty, this binds it to Cmd+Enter:

```
keybind = cmd+enter=text:\x1b[13;9u
```

If you cannot submit, run `/config` in a new session to go back to `submit`. In both modes, Enter accepts the completion while you type a leading `/command` or an `@file` in INSERT.

## Commands

| Command | What it does |
| --- | --- |
| `/vim-prompt status` | Shows whether the mod is on, where the config came from, and mappings it could not read |
| `/vim-prompt sync` | Reads your Neovim config again |
| `/vim-prompt on` / `off` | Turns the mod on or off. The choice is kept across sessions |

## Supported keys

| Kind | Keys |
| --- | --- |
| Motions | `h j k l` `w W b B e E ge gE` `0 ^ $ g_ \| _ + -` `gg G` `f F t T ; ,` `% { }` `n N * # g* g#` |
| Operators | `d c y > < g~ gu gU`, doubled for lines |
| Text objects | `i` / `a` with `w W p`, quotes and brackets |
| Edits | `x X D C s S Y J gJ ~ r R p P gp gP`, `Ctrl+A` / `Ctrl+X` |
| Insert | `i a I A o O gi gI`, and in INSERT `Ctrl+W` `Ctrl+U` `Ctrl+R {register}` |
| Visual | `v V Ctrl+V gv`, with `I` / `A` on blocks |
| Repeat and history | `u Ctrl+R .`, `q` / `@` macros |
| Marks and search | `` m ' ` ``, `/ ?` |

Differences from Neovim:

- Search is literal text, not a regular expression. Only `\<` and `\>` are special
- There is no `:` command line
- One INSERT session is one undo step

Good to know:

- Each new prompt starts in INSERT
- While Claude is responding, Esc interrupts it from NORMAL, or from INSERT when the prompt is empty
- The current mode is shown above the status line, or in the hint row where there is no status line

## Neovim sync

At the start of each session the mod runs `nvim --headless`, **which executes your Neovim config**, and reads:

- NORMAL, VISUAL, operator-pending and INSERT mappings whose right-hand side is plain keys
- `timeoutlen`, `shiftwidth`, `expandtab`, `tabstop`, `ignorecase`, `smartcase`, `clipboard` and the leader key
- Colors for the cursor, selection, search and mode label (from lualine, if you use it)

Mappings to Lua functions, expressions, Ex commands or window commands are skipped. If the sync fails, the last successful result is used, then the defaults.

With `clipboard=unnamedplus` (or `unnamed`), yank and paste use the system clipboard: `pbcopy` / `pbpaste` on macOS. On Linux and WSL, pasting needs `wl-paste`, `xclip` or `xsel`.

The mod itself makes no network requests. The synced config is cached on your machine by Claude Code.

## Development

```bash
git clone https://github.com/ShoutaWATANABE/vim-prompt
claude plugin validate ./vim-prompt
claude plugin test ./vim-prompt
claude --plugin-dir ./vim-prompt
```

The editing engine in `src/engine` is made of pure functions. `hooks/register.tsx` connects it to Claude Code. Code comments are in Japanese.

## License

[MIT](LICENSE)
