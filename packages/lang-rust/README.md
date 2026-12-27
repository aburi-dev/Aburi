# @aburi/lang-rust

Rust language plugin for `@aburi/core`. Parses `.rs` files with tree-sitter
WASM (no native build step, no Rust toolchain needed) and emits the
`SymbolCandidate`s, calls, rules and imports the core pipeline classifies. It
is the first plugin to write the `fp:` vocabulary: enums as algebraic data
types, `match` arms as rules, and `async` or `Future` results as effect
wrappers.

Responsibilities:

- **`parseFile`** — tree-sitter parse with syntactic error recovery.
- **`extractSymbols`** — a crate's functions, the methods its `impl` blocks
  and traits declare (named under the type, `User.save`), structs, unions,
  enums, traits, aliases, constants, statics, inline modules and `extern`
  functions; `pub`, `pub(crate)` and the like decide the visibility. An enum
  is `fp:adt:sum`, `fp:adt:product` or `fp:adt:enum`, its variants its
  signature; a function whose body is one `match` is `fp:match`, or
  `fp:match:exhaustive` when its arms name every variant; an `async fn` or
  one returning a `Future` or a `Stream` is `fp:effect:future` or
  `fp:effect:stream`. How a method takes `self` is its signature's `receiver`,
  and a `#[test]` function or an item under `#[cfg(test)]` is marked as test
  code.
- **`walkBody`** — the rules a body states (`if`, `if let`, `let … else`,
  `match` and each arm, loops, `return` and a block's tail, `?`, `panic!` and
  the assertion macros) and the calls it makes, with the receiver type `self`, a
  parameter, a struct literal, a constructor, a declared local or a struct
  field gives. A `match` whose arms name distinct variants is read in variant
  order, so reordering its arms leaves the `logic` fingerprint where it was.
- **`normalizeAst`** — the canonical text behind the `syntax` fingerprint:
  formatting, comments, a string's escapes or raw form, a number's spelling
  and redundant parentheses do not move it.
- **`describeShape`** — a struct's fields, an enum's variants, a trait's
  items and an alias's type, with their attributes and the traits a `derive`
  lists, so a change to a data model reads as one.
- **`createImportResolver`** — a `use` path resolves from the crate root for
  `crate::`, from the file's module for `self::` and a bare path, from the
  module above for `super::`, and to another workspace package's library for
  its crate name; the standard library and registry crates are outside the
  workspace.
- **`detectWorkspaces`** — a Cargo `[workspace]`'s members, or without one
  every package of the tree, whether or not the root is one; each becomes a Component named by its
  `package.name`, recording the axum, actix-web, Rocket or warp framework it
  depends on.
  [`@aburi/framework-axum`](https://github.com/aburi-dev/Aburi/tree/main/packages/framework-axum#readme) reads axum's routes.

Symbol ids use the `rs:` language prefix: `rs:src/shapes.rs#Shape.area`.

## Install

```bash
pnpm add -D @aburi/lang-rust
```

## Usage

```json
{
  "languages": ["lang-typescript", "lang-rust"]
}
```

`aburi init` proposes it for a workspace with Rust sources. From code, pass
`langRustPlugin` to `@aburi/core`'s scan beside any other language plugin.
With `rust-analyzer` under `lsp.servers.rs`, the LSP enrichment adds the columns
each declaration starts and ends at. It resolves no Rust call.

## See also

- [`docs/design/lang-rust.md`](../../docs/design/lang-rust.md)
- [`docs/design/fp-extension-impl.md`](../../docs/design/fp-extension-impl.md)
- [`docs/design/lang-plugin.md`](../../docs/design/lang-plugin.md)
