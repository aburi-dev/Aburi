---
"@aburi/core": minor
"@aburi/cli": minor
---

`aburi serve` no longer asks the language server about every file on every save. With `lsp.enabled` on, each scan started the server again and asked it about the whole workspace, though the scan itself read only what the save touched. The session now keeps what the server answered: a save asks about the file saved and the files whose types rest on it through their imports, a scan with nothing to ask starts no server, and a commit asks nothing about the base. `--no-cache` keeps no answers.

- `aburi serve` takes `--lsp` and `--no-lsp`, as `aburi scan` does.
- `scan()` from `@aburi/core` takes `lspAnswers`, the answers an earlier scan returned under the same name, and `runScan` passes them through. A scan given none asks about every file, as before.
