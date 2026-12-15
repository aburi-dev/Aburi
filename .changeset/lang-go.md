---
"@aburi/lang-go": minor
"@aburi/types": minor
"@aburi/core": minor
"@aburi/cli": minor
"@aburi/config": patch
---

New package `@aburi/lang-go` reads `.go` files into the IR with the tree-sitter Go grammar `@vscode/tree-sitter-wasm` ships, under the language id `go` (`go:store/db.go#DB.Exec`). It emits a package's functions, methods named by their receiver's type (`Repo.Save`), structs, interfaces, defined types, aliases, constants and variables, exported by an upper-case first letter; the rules a body states (`if`, `for`, `switch`, type switches, `select`, `panic`, `return`), with `os.Exit`, `log.Fatal*` and a test's `t.Fatal` ending a guard; the calls it makes, with the receiver type a parameter, the receiver, a composite literal, a declared local, a struct field or a type assertion gives; and the imports those calls resolve through. An `iota` constant's rule holds the value it takes, so inserting a constant shows on each one it shifts. A comment, a string's quotes, a number's spelling and parentheses that group nothing leave the `syntax` fingerprint where it was. An import path resolves to the package directory of the workspace module whose `go.mod` path is its longest prefix, the modules found past what `.gitignore` excludes while `respectGitignore` holds; a `go.work`'s `use` directories, or without one every `go.mod` of the tree, become Components named by their module path, each recording the `gin`, `echo` or `fiber` framework it requires. `aburi init` now writes `lang-go` for a workspace whose sources are Go.

`LanguagePlugin`'s `moduleLayout` may declare `directoryPackage: true` in place of a directory module, for a language whose package is a directory: `@aburi/core` then reads the files of the language directly in one directory as one module, so a name another file of the package declares resolves without an import, a method declared apart from its type is the type's member, and a name two files declare is `ambiguous`. A Component's id is taken from a Go module path's last element, or the one before a major version's `/vN`. `**/*_test.go` joins the default `testFiles`, and LSP enrichment opens `.go` files under the language id `go`.
