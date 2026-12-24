---
"@aburi/core": minor
"@aburi/lang-go": minor
"@aburi/lang-rust": minor
"@aburi/cli": minor
---

Source in a directory named `build`, `out`, `target`, `coverage` or `vendor` is scanned. The built-in exclusions named all five at any depth, so `src/build/index.ts` had no Symbol and no place in `stats.totalFiles` or `stats.skippedFiles`, and nothing in the config brought it back. `.gitignore` keeps out what a tool writes there, as it does for git. `lang-go` leaves out the Go files under `vendor`, as the go tool does, and `lang-rust` no longer leaves out a crate's own `target` module.

A workspace whose `.gitignore` does not name its build output, or that commits third-party code under `vendor`, gains those files' Symbols: add the directory to `.gitignore` or to `ignore`. So does a scan with `respectGitignore` off.

A directory `.gitignore` excludes is no longer listed, so a large one costs a scan nothing, and `aburi watch` does not watch below it. An unusable `.gitignore` still ends the run where the scan asks about a file it governs: a source file of any language Aburi knows, a `package.json`, or a manifest a workspace tool searches for. In `@aburi/core`, `WorkspaceFilter.excludes` answers at once rather than with a promise, `neverReaches` tells whether the walk comes to a path at all, and `isRuleFile` whether the path is a `.gitignore` the scan goes by. `@aburi/lang-rust` no longer exports `RUST_FILE_DROP_PATTERNS`.
