---
"@aburi/cli": minor
---

`aburi init` writes an `lsp` block naming `typescript-language-server` for `lang-typescript`, `"lsp": { "enabled": false, "servers": { "ts": { "command": "typescript-language-server", "args": ["--stdio"] } } }`, so turning LSP enrichment on is one switch rather than a shape to look up. It stays off whatever is installed. `init` probes for the command on `PATH` and in the workspace root's `node_modules/.bin`, and says what it found: `lsp: off (ts: typescript-language-server, found)` or `… not found`. Under `--with-suggestions`, a server that was not found gets `lsp install: <command>`, which installs `typescript-language-server`, and `typescript` unless the workspace holds it, with the workspace's package manager.
