---
description: "aburi serve: a language server that shows in your editor what Aburi sees, the effects each function reaches, who calls it, and what your change did."
---

# Editor integration

`aburi serve` is a language server. Started by your editor in the workspace, it puts what the
review report will say beside the code while you write it:

- **Hover** over a function or class: what [`aburi explain`](../reference/cli.md#aburi-explain)
  prints for it, what changed in it since `HEAD`, and the [Slice](./reading-the-report.md#a-slice)
  it belongs to.
- **Code lens** above each function that reaches an effect: `effects: db.write, network.http`.
- **Call hierarchy**: who calls a function and what it calls, as Aburi resolved the calls.
- **Diagnostics**: a note on each function your uncommitted edits did more than reformat, such as
  `cancelOrder: new function with network.http`, with the lines its report entry will show.

It scans when the editor connects and again each time you save, taking every file you did not
change from the extraction cache, so a scan after a save reads only what the save touched. Saves
that come close together are one scan, and a change to a file the scan skips, such as a build
output your `.gitignore` names, starts none. It answers about saved files: an unsaved edit shows
once it is saved.

## Set it up

Install the CLI and the plugins your `aburi.json` names in the workspace, as for
[getting started](./getting-started.md). The editor then runs `npx aburi serve --stdio` from the
workspace root.

### Neovim

Neovim 0.11 or later:

```lua
vim.lsp.config("aburi", {
  cmd = { "npx", "aburi", "serve", "--stdio" },
  filetypes = { "typescript", "typescriptreact", "javascript", "javascriptreact" },
  root_markers = { "aburi.jsonc", "aburi.json" },
})
vim.lsp.enable("aburi")

-- Neovim 0.12 and later draw code lenses, and redraw them after each scan, once enabled.
vim.lsp.codelens.enable(true)
```

Neovim 0.11 draws them only when asked:

```lua
vim.api.nvim_create_autocmd({ "LspAttach", "BufWritePost" }, {
  callback = function(args)
    vim.lsp.codelens.refresh({ bufnr = args.buf })
  end,
})
```

`vim.lsp.buf.hover()`, `vim.lsp.buf.incoming_calls()` and `vim.lsp.buf.outgoing_calls()` ask the
other questions. The server runs beside your TypeScript server, not instead of it.

### Helix

In `languages.toml`, define the server and add it to each language, after the servers the
language already uses:

```toml
[language-server.aburi]
command = "npx"
args = ["aburi", "serve", "--stdio"]

[[language]]
name = "typescript"
language-servers = ["typescript-language-server", "aburi"]
```

### Other editors

Any editor that can start a language server from a command works the same way: the command is
`npx aburi serve --stdio`, run in the workspace root. VS Code starts one through an extension;
Aburi does not publish its own yet.

## Compare with your branch's base

By default the changes are your uncommitted edits, compared with `HEAD`. To see what the whole
branch does, as its pull request's report will show it, pass the base:

```
npx aburi serve --stdio --base main
```

Where the editor watches files for the server, as Neovim, Helix and VS Code do, the server notices
a commit, a checkout or a fetch and scans again, so the changes it shows follow the branch. In a
linked worktree, or a workspace in a subdirectory of its repository, the refs live outside the
workspace: an editor that can watch a pattern outside it (`relativePatternSupport`) is asked to
watch them, and with any other editor a commit shows from the next save.

## On a large repository

The first scan reads both sides: the base, checked out in a temporary worktree, and the working
tree. After that, a save scans the working tree alone, taking the files you did not change from
the extraction cache, and reads the base from the scan before. The base is scanned again when its
commit moves, when `aburi.json` changes, or when the CLI or a plugin is rebuilt or upgraded.
`--no-cache` keeps neither, so every save scans both sides in full.

With `lsp.enabled` on, the first scan also asks your language server about every file, once for each
side. After that a save asks only about the files it can affect: the one you saved, and those whose
types rest on it through their imports. `--no-lsp` leaves the language server out of the editor's
scans, whatever `aburi.json` says; the calls only it resolves are then missing from the answers.

What git ignores, such as a generated client or a package's build output, is not watched. When you
regenerate one and a call through it still shows its old target, restart the server.

## When something is missing

- **No diagnostics, and a message that Aburi compares nothing.** The workspace has no commit to
  compare with, `--base` names no commit, or the clone is shallow or sparse. Every other answer
  still works.
- **A message that the scan failed.** The answers are those of the last scan that worked, and the
  next save scans again. The message says what failed: often a config that does not parse, or a
  plugin that cannot be loaded.
- **Nothing at all.** The editor's log for the server shows its stderr: the scans' warnings, and
  anything a plugin prints. `--log-level info` adds more.

The [design document](../design/language-server.md) has the full contract.
