# @aburi/lang-go

Go language plugin for `@aburi/core`. Parses `.go` files with tree-sitter WASM
(no native build step, no Go toolchain needed) and emits the
`SymbolCandidate`s, calls, rules and imports the core pipeline classifies.

Responsibilities:

- **`parseFile`** — tree-sitter parse with syntactic error recovery, up to
  Go 1.27's syntax: `new` given a value and a method's type parameters, which
  the grammar has no rule for, are read by a second parse.
- **`extractSymbols`** — a package's functions, methods with their receivers
  (a pointer's or a value's is in the signature),
  types (structs, interfaces, defined types and aliases), constants and
  variables; an upper-case first letter decides what is exported. A
  package is its directory, so a name another file of the package declares
  resolves without an import.
- **`walkBody`** — the rules a body states (`if`, `for`, `switch`, type
  switches, `select`, `panic`, `return`, `defer`, `go`) and the calls it makes, with the
  receiver type a parameter, a receiver, a composite literal, a declared
  local, a struct field or a type assertion gives. `os.Exit`, `log.Fatal*`
  and a test's `t.Fatal` end a guard as a `return` does.
- **`normalizeAst`** — the canonical text behind the `syntax` fingerprint:
  formatting, comments, a string's quotes and escapes, a number's spelling
  and redundant parentheses do not move it.
- **`describeShape`** — a struct's fields with their tags, an interface's
  methods and embedded types, and a defined type's underlying type, so a
  change to a data model reads as one.
- **`createImportResolver`** — an import path resolves to the package
  directory of the workspace module whose `go.mod` path is its longest
  prefix; the standard library and other modules are outside the workspace.
- **`detectWorkspaces`** — a `go.work`'s `use` directories, or without one
  every `go.mod` of the tree, whether or not the root has one; each module becomes a Component named by its
  path, recording the gin, Echo or Fiber framework it requires.
  [`@aburi/framework-gin`](https://github.com/aburi-dev/Aburi/tree/main/packages/framework-gin#readme) reads gin's routes.

Symbol ids use the `go:` language prefix: `go:store/db.go#DB.Exec`.

## Install

```bash
pnpm add -D @aburi/lang-go
```

## Usage

```json
{
  "languages": ["lang-typescript", "lang-go"]
}
```

`aburi init` proposes it for a workspace with Go sources. From code, pass
`langGoPlugin` to `@aburi/core`'s scan beside any other language plugin.
With `gopls` under `lsp.servers.go`, the LSP enrichment adds the columns each
declaration starts and ends at. It resolves no Go call.

## See also

- [`docs/design/lang-go.md`](../../docs/design/lang-go.md)
- [`docs/design/lang-plugin.md`](../../docs/design/lang-plugin.md)
