---
"@aburi/cli": minor
"@aburi/core": minor
---

`aburi init` says when `ts` is a default rather than a finding: `languages: ts (none detected; the default)` in a directory with no source. The config it writes is the same.

It also starts a `tsc` it finds and asks it to initialize as a language server. A TypeScript before 7 installs the command without the server, and was reported as found, with no `lsp install:` line under `--with-suggestions`. It is now named with the reason it is no server to turn on, and the line says what to install.

`InitReport` of `@aburi/cli` gains `defaultedLanguages`, and each of its `languageServers` a `refusal`. `detectComponents` of `@aburi/core` answers `withoutLanguage`, the Components that hold no file of a language it knows.
