-- vim-prompt の同期用スクリプト。ユーザーの設定を読み込んだ headless nvim で実行し、
-- mod が使う値（キーマップ・オプション・色）を1行の JSON で標準出力に書いて終了する。
--
-- 実行例: nvim --headless -i NONE -l dump.lua
-- 出力は src/sync/sync.ts の parseDump が読む。項目を変えたら両方を直す。

local function hl(name)
  local ok, h = pcall(vim.api.nvim_get_hl, 0, { name = name, link = false })
  if not ok or type(h) ~= "table" then
    return vim.NIL
  end
  local out = {}
  if h.fg then out.fg = string.format("#%06x", h.fg) end
  if h.bg then out.bg = string.format("#%06x", h.bg) end
  if h.bold then out.bold = true end
  if next(out) == nil then
    return vim.NIL
  end
  return out
end

-- モードごとに問い合わせ、返ってきた項目のモードを問い合わせたモードに置き換える。
-- nvim_get_keymap("n") は "n" と " "（nvo）の両方を返すため、そのままだと重複する。
local keymaps = {}
for _, mode in ipairs({ "n", "x", "o", "i" }) do
  for _, m in ipairs(vim.api.nvim_get_keymap(mode)) do
    table.insert(keymaps, {
      mode = mode,
      lhs = m.lhs,
      rhs = m.rhs,
      noremap = m.noremap == 1,
      expr = m.expr == 1,
      -- Lua の関数は JSON にできないので、あるときだけ true を渡す（nil の項目は出力されない）
      callback = m.callback ~= nil or nil,
      desc = m.desc,
    })
  end
end

local groups = {}
for _, name in ipairs({
  "Normal", "Visual", "Search", "CurSearch", "IncSearch", "Cursor",
  "lualine_a_normal", "lualine_a_insert", "lualine_a_visual", "lualine_a_replace", "lualine_a_command",
}) do
  groups[name] = hl(name)
end

local data = {
  version = 1,
  leader = vim.g.mapleader or "\\",
  options = {
    timeoutlen = vim.o.timeoutlen,
    shiftwidth = vim.o.shiftwidth,
    expandtab = vim.o.expandtab,
    tabstop = vim.o.tabstop,
    ignorecase = vim.o.ignorecase,
    smartcase = vim.o.smartcase,
    clipboard = vim.o.clipboard,
  },
  keymaps = keymaps,
  highlights = groups,
}

io.stdout:write(vim.json.encode(data), "\n")
