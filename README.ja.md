# vim-prompt

[English](README.md) | 日本語

[Claude Code](https://claude.com/claude-code) の入力欄を Vim 風に操作する mod です。キーマップ、オプション、色を、自分の Neovim の設定から取り込みます。

- NORMAL / INSERT / REPLACE / VISUAL / V-LINE / V-BLOCK の各モードと、オペレータ、テキストオブジェクト、レジスタ、マクロ、マーク、検索、undo、`.` に対応
- Neovim のマッピングを入力欄でも使用可能（[取り込む内容](#neovim-の設定の取り込み)）
- 日本語や絵文字を含む文でも、単語移動と矩形選択に対応
- Neovim は任意。ない場合は既定値で動作

個人で作成した非公式の mod です。Anthropic や Neovim とは関係ありません。

## 必要条件

- mod に対応した Claude Code（2.1.355 で開発・テスト）
- macOS。Linux と WSL 向けのクリップボード処理もありますが、実機では未確認です。Windows は対象外です
- Neovim（設定を取り込む場合のみ。`PATH` に必要）

## インストール

Claude Code の入力欄で実行します。

```
/plugin install vim-prompt --marketplace ShoutaWATANABE/vim-prompt
```

シェルからもインストールできます。

```bash
claude plugin install vim-prompt --marketplace ShoutaWATANABE/vim-prompt
```

## Enter キーの設定

Enter の動作は `enter` オプションで選びます。インストール時に選べるほか、あとから `/config` で変更できます。

| 値 | Enter の動作 | 送信方法 |
| --- | --- | --- |
| `submit`（既定） | INSERT と、打ちかけのコマンドがない NORMAL で送信する。自分の `<CR>` マッピングより優先する | Enter |
| `newline` | INSERT では改行し、NORMAL では `<CR>` マッピングを実行する | 端末が送信として送るキー |

`submit` では、Shift+Enter、Option（Alt）+Enter、Ctrl+J で改行します。端末がこれらのキーを渡す設定になっている必要があります。

`newline` では、Claude Code が送信として扱う `\x1b[13;9u` を端末から送る設定が必要です。Ghostty で Cmd+Enter に割り当てる例です。

```
keybind = cmd+enter=text:\x1b[13;9u
```

送信できなくなった場合は、新しいセッションの `/config` で `submit` に戻してください。どちらの設定でも、INSERT で先頭の `/コマンド` や `@ファイル` を入力している途中の Enter は、候補を確定します。

## コマンド

| コマンド | 内容 |
| --- | --- |
| `/vim-prompt status` | 有効かどうか、設定の取り込み元、読み取れなかったマッピングを表示する |
| `/vim-prompt sync` | Neovim の設定を取り込み直す |
| `/vim-prompt on` / `off` | 有効 / 無効を切り替える。次のセッションにも引き継ぐ |

## 対応するキー

| 種類 | キー |
| --- | --- |
| 移動 | `h j k l` `w W b B e E ge gE` `0 ^ $ g_ \| _ + -` `gg G` `f F t T ; ,` `% { }` `n N * # g* g#` |
| オペレータ | `d c y > < g~ gu gU`（重ねると行単位） |
| テキストオブジェクト | `i` / `a` と `w W p`、引用符、括弧 |
| 編集 | `x X D C s S Y J gJ ~ r R p P gp gP`、`Ctrl+A` / `Ctrl+X` |
| 挿入 | `i a I A o O gi gI`、INSERT 中の `Ctrl+W` `Ctrl+U` `Ctrl+R {レジスタ}` |
| 選択 | `v V Ctrl+V gv`、矩形での `I` / `A` |
| 繰り返しと履歴 | `u Ctrl+R .`、マクロの `q` / `@` |
| マークと検索 | `` m ' ` ``、`/ ?` |

Neovim との違いは次のとおりです。

- 検索は正規表現ではなく、文字どおりに一致する文字列を探す。特別に扱うのは `\<` と `\>` のみ
- `:` のコマンドラインはない
- INSERT 1回分を undo の1単位として扱う

使うときのポイントは次のとおりです。

- 新しい入力は INSERT から始まる
- 応答中の Esc は、NORMAL のとき、または INSERT で入力欄が空のときに応答を中断する
- 現在のモードはステータス行の上に表示する。ステータス行がない画面ではヒント行に表示する

## Neovim の設定の取り込み

セッションの開始時に `nvim --headless` を実行し、次の内容を読み取ります。**このとき Neovim の設定ファイルも実行します。**

- NORMAL / VISUAL / オペレータ待ち / INSERT のマッピングのうち、右辺が通常のキー列のもの
- `timeoutlen`、`shiftwidth`、`expandtab`、`tabstop`、`ignorecase`、`smartcase`、`clipboard`、leader キー
- カーソル、選択範囲、検索、モード表示の色（モード表示は lualine を使っている場合）

Lua 関数、式、Ex コマンド、ウィンドウ操作へのマッピングは取り込みません。取り込みに失敗したときは前回の結果を使い、それもなければ既定値を使います。

`clipboard=unnamedplus`（または `unnamed`）の場合は、ヤンクと貼り付けに OS のクリップボードを使います。macOS では `pbcopy` / `pbpaste` を使います。Linux と WSL での貼り付けには `wl-paste`、`xclip`、`xsel` のいずれかが必要です。

この mod 自体はネットワーク通信をしません。取り込んだ設定は、Claude Code が手元のマシンに保存します。

## 開発

```bash
git clone https://github.com/ShoutaWATANABE/vim-prompt
claude plugin validate ./vim-prompt
claude plugin test ./vim-prompt
claude --plugin-dir ./vim-prompt
```

`src/engine` の編集エンジンは純粋関数で構成し、`hooks/register.tsx` で Claude Code につないでいます。

## ライセンス

[MIT](LICENSE)
