---
"@aburi/cli": minor
"@aburi/core": minor
---

`aburi init` writes an `lsp` block naming the server for `lang-typescript`, so turning LSP enrichment on is one switch rather than a shape to look up. It stays off whatever is installed. The server fits the TypeScript the workspace resolves: `"ts": { "command": "typescript-language-server", "args": ["--stdio"] }` beside one that ships `lib/tsserver.js`, and TypeScript's own `"ts": { "command": "tsc", "args": ["--lsp", "--stdio"] }` beside TypeScript 7 or later, which ships none, or where there is none. `init` looks for the command where a scan does, and says what it found: `lsp: off (ts: typescript-language-server, found)` or `… not found`. Under `--with-suggestions`, a server whose command was not found gets `lsp install: <command>`, which installs its package (`typescript-language-server`, or `typescript`) with the workspace's package manager.

A scan looks for a server named by its command in the workspace root's `node_modules/.bin`, then on `PATH`, and spawns it from the file found, so a server the workspace installs starts however the CLI is run, the GitHub Action and the MCP server included. On Windows the command is found with one of `PATHEXT`'s endings, and npm's `.cmd` shim runs through the shell, its path quoted. `@aburi/core` exports the search as `commandSearchOf`, `serverCommandSearch` and `findCommand`. A hover's `@throws {@link X}` is read from TypeScript 7's server as it is from typescript-language-server.
