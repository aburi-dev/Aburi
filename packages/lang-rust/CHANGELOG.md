# @aburi/lang-rust

## 0.2.1

### Patch Changes

- Updated dependencies: `@aburi/core@0.13.0`, `@aburi/types@0.13.0`

## 0.2.0

### Minor Changes

- 2937bd0: Renaming a parameter inside a type no longer reads as an API change. `cb: (x: string) => void` → `cb: (item: string) => void`, a tuple's label, an index signature's key, a method's parameter in an object type, and a parameter a TypeScript return type reads by name (`(a: Pet): a is Cat` → `(pet: Pet): pet is Cat`) moved the `api` fingerprint and tripped `--fail-on api-changed`, although no caller can tell the two apart; in a parameter's type each is now a syntax-only change. Go's function types (`func(ctx context.Context) error`) and Rust's function pointers (`fn(id: i32) -> bool`) are read the same way.
  
  A signature carries the reading the fingerprint hashes in a new optional field, `positionalTypes`: for each type that names a parameter, the `type` as recorded and the `positional` one without the names. `@aburi/types` exports `typeByPosition`, which gives it. The diff compares types by it when it pairs a renamed symbol by its signature and when it explains a logic change by a renamed parameter.
  
  Compared with a stored IR, each symbol whose signature names a parameter in a type reports an API change once.
- 6987123: The literal a constant hands to a collection's constructor is read as the constant's value. `export const ADMIN_ROLES = new Set(["owner"])` gained `"guest"`, or `Object.freeze({ attempts: 3 })` became `attempts: 0`, as a syntax-only change, where the same edit to a plain array or object is a logic change that `--fail-on logic-changed` stops at.
  
  - TypeScript: `new Set`, `new Map`, `new WeakSet` and `new WeakMap` of an array give one `value` rule per element, so an entry added at the end of a long table is read too. `Object.freeze` gives the rules its argument would without it, at any depth, and an object entry such as `roles: new Set(["admin"])` is a value of its own.
  - Python: `frozenset`, `set`, `list`, `tuple`, `dict`, `deque`, `OrderedDict` and `MappingProxyType` of a literal, by name or through their module (`collections.deque`), and `dict(a=1)` and `OrderedDict(a=1)`, give one per element, entry or keyword.
  - Rust: `HashSet::from([…])` and the `from` of the other collections, in a `LazyLock` or out of one, give one per element.
  
  An element that calls or holds a function is left out, and what any other call is handed (`createClient({ retries: 3 })`) is read as before, by `syntax` alone. The `logic` fingerprint of each such constant moves once.
- 977833e: Go modules and Cargo packages are Components wherever in the repository they are, unless a `go.work` or a Cargo workspace at the root says which are, and so are Python projects below a root that declares none. They were found only while the workspace root held a `go.mod`, a `Cargo.toml` or a `pyproject.toml`, so a Go service beside an npm workspace had Symbols in no Component, and two Poetry projects under `services/` were one Component named after the checkout. A Python project that belongs to no uv, Hatch or Poetry workspace is a Component too, under the manager `python`, where the root declares neither a Python project nor a uv or Hatch workspace. A `go.mod` below the root that does not parse is passed over with a warning, where it used to end the scan.
  
  Where such a search is all that finds a Component, the workspace root is one as well if it holds source files of its own.
  
  The files no Component holds are no longer passed over in silence. `aburi init` lists the plugins for their languages and says how many files of each there are, `aburi scan` warns when no loaded plugin reads them, and so does `aburi doctor`. Each speaks of a language with at least ten files, and at least 5% of those in no Component.
  
  A diff against a stored IR of such a repository reports the new Components as added once, with the Symbols moving into them. A config that lists `components[]` keeps its list, and a scan names each project the list leaves out.
  
  For plugin authors: a `workspaceDetectors[]` entry may set `search: true` to be asked whatever the root holds, and `DetectedWorkspace` is a union: a `DeclaredWorkspace`, with the `manifest` that declares its members, or a `SearchedWorkspace`, with neither `manifest` nor `patterns`. `UnreadLanguage.component` is `null` for the files no Component holds, and `@aburi/core` exports `languagesInNoComponent`.
- de3b658: A Rust function, constant or static that shares its name with a type or a module is read whichever of the two is written first. Rust keeps the two in namespaces of their own, but they are one Symbol here, and the first written led it: `struct Point { x: f64 }` before `fn Point(x: f64) -> Point` made the Symbol a data class, dropped as a pure DTO with the function's rules and calls. The value now leads, and the Symbol also carries the attributes of both, the traits the type implements and the type's shape, so a changed field still reads as a change to the data model. It has the widest visibility of its declarations.
  
  Such a Symbol carries `merged-kind:class`, `merged-kind:namespace` and the like in `derivedBy`, the kind of the type or the module, so calls through a value of the type, a trait it implements or a path into the module resolve as they do where no function shares the name. A language plugin of your own can write the entry with `MERGED_KIND_DERIVED_BY_PREFIX` of `@aburi/types`.
  
  Compared with a stored IR, such a Symbol reports as changed or added once.
- de3b658: A project the scan searches the tree for is no Component when it sits in a directory `ignore` names. With `vendor/**` in `ignore`, as the guide recommends for third-party code a repository commits, every crate under `vendor/` was still a Component of its own, holding no Symbol and read as TypeScript. The nx, Cargo, Go and Python searches now pass over the directories `ignore` names, as they pass over what `.gitignore` excludes. A member that a manifest declares stays one, and a pattern that names files, such as `**/*.toml`, leaves out no project.
  
  `@aburi/types` adds `configIgnore` to `WorkspaceDetectionContext` and `ImportResolverContext`, and `findWorkspaceManifests` of `@aburi/core` takes it, so a language plugin of your own can do the same. `detectManagers` takes the patterns as `ignore`.
  
  A warning a scan repeats word for word is printed once. A `Cargo.toml`, a `go.mod` or a `pyproject.toml` that could not be parsed was warned about twice, by the search for Components and by the one that resolves imports.
- 468b345: Source in a directory named `build`, `out`, `target`, `coverage` or `vendor` is scanned. The built-in exclusions named all five at any depth, so `src/build/index.ts` had no Symbol and no place in `stats.totalFiles` or `stats.skippedFiles`, and nothing in the config brought it back. `.gitignore` keeps out what a tool writes there, as it does for git. `lang-go` leaves out the Go files under `vendor`, as the go tool does, and `lang-rust` no longer leaves out a crate's own `target` module.
  
  A workspace whose `.gitignore` does not name its build output, or that commits third-party code under `vendor`, gains those files' Symbols: add the directory to `.gitignore` or to `ignore`. So does a scan with `respectGitignore` off.
  
  A directory `.gitignore` excludes is no longer listed, so a large one costs a scan nothing, and `aburi watch` does not watch below it. An unusable `.gitignore` still ends the run where the scan asks about a file it governs: a source file of any language Aburi knows, a `package.json`, or a manifest a workspace tool searches for. In `@aburi/core`, `WorkspaceFilter.excludes` answers at once rather than with a promise, `neverReaches` tells whether the walk comes to a path at all, and `isRuleFile` whether the path is a `.gitignore` the scan goes by. `@aburi/lang-rust` no longer exports `RUST_FILE_DROP_PATTERNS`.

### Patch Changes

- db941f4: Source that nests thousands of levels deep no longer overflows the stack. A union of thousands of members, a string concatenated from thousands of lines, a long `&&` condition and a long `else if` chain each nest one level per term in the syntax tree, and the plugins read them one call per level, so such a file was withdrawn with every Symbol in it and `aburi scan` exited 3. The four language plugins now read a tree of any depth, and so do the Express, Hono, React and React Router plugins that classify what it declares.
  
  A long chain of calls is read once instead of once per call: a chain of 1,000 calls took a Go file 14 seconds, past the default `parseTimeoutMs`, and takes a tenth of a second. Resolving the calls of such a chain neither overflows the stack nor grows with the cube of its length.
  
  `@aburi/core` exports what the plugins read deep source with: `walkNodes`, a walk down a tree of any depth; `Descent`, `descend` and `resultOf`, for a walk that goes on with a level once what is below it is read; and `isStringValue`, whether an expression is a string however many `+` join it.
  
  What the IR holds of a file that was read before is unchanged, but for two things in Rust. A body that ends with a block or a `match`, a comment and then a `;` no longer has its last value read as what the function returns. An `if` whose block returns, panics or exits only from inside the value an inner loop's `break` carries (`break match it.next() { Some(v) => v, None => return 0 }`) is a `guard` rather than a `branch`.
  
  A Python annotation that joins names with an operator other than `|` (`a + b`, `Optional[A & B]`) names no type, where it withdrew the file.
- 2937bd0: Re-indenting a string written over lines no longer reads as a logic change when it is indented with tabs or gains its first indentation. Go's raw string, Python's `"""` and a Rust string holding a line break kept a tab as `\t` and an unindented line without a space, so only a change between numbers of spaces was a syntax-only change. A line is now written after `\n` and one space whatever indents it.
  
  Compared with a stored IR, a rule holding such a string reports a logic change once.
- 49a56c0: The README says what a configured `gopls` or `rust-analyzer` adds: the columns each declaration starts and ends at. It resolves no call, as the LSP enrichment asks a server only about `this.` and `super.` calls.
- 353b1ff: Every first-party plugin's manifest now carries the version of the package it ships in, where each said `0.0.0`. The IR's `generator.plugins[]`, `aburi vocab` and `aburi doctor` name the release that ran, and `aburi diff --base <ir> --head <ir>` warns when the two sides loaded different releases of a plugin, whose changed classification otherwise read as edits. A stored extraction cache is filled again once, since its entries are checked against the manifests.
  
  `defineEffectsManifest` of `@aburi/plugin-registry/plugin-input` takes the plugin's version as a required third argument, and `EffectsPluginManifest["version"]` is a `string`. A call without it is refused when the plugin loads.
- 6987123: An edit to the whitespace inside a literal is read. The text a fingerprint reads, and a rule's as it enters the IR, has each run of whitespace collapsed to one space, so `mode: "fast  lane"` → `mode: "fast lane"`, which no longer compiles for its callers, moved `syntax` alone and `--fail-on api-changed` passed over it, as an edit to a guard's `x === "a  b"` moved no `logic`. A plugin now writes each space of a run after the first as an escape its language has, `"fast \u0020lane"`, in a type, a decorator, a member and a rule. TypeScript's template literal types write theirs the same way. The spaces that indent a line of a string written over lines, as a query in Python's `"""` or a Go raw string, and the text of a template outside a type are still read as one space each; those after a line break a string escapes (`"a\n  b"`) are not.
  
  `@aburi/lang-go` and `@aburi/lang-rust` also escape a character a reader cannot see in a string, such as a no-break space, as the other two do. A string of bytes is written with `\x20` and `\xa0`.
  
  The fingerprints of a Symbol that holds such a literal move once: `api` or `shape` for a type or a decorator, `logic` for a rule, and in Rust `syntax`.
- Updated dependencies: `@aburi/core@0.12.0`, `@aburi/types@0.12.0`

## 0.1.0

### Minor Changes

- 735c1d5: New package `@aburi/lang-rust` reads `.rs` files into the IR with the tree-sitter Rust grammar `@vscode/tree-sitter-wasm` ships, under the language id `rs` (`rs:src/shapes.rs#Shape.area`), and is the first plugin to write the `fp:` vocabulary. It emits a crate's functions, the methods its `impl` blocks and traits declare, named under the type (`User.save`), structs, unions, enums, traits, aliases, constants, statics, inline modules and `extern` functions, with the visibility `pub`, `pub(crate)` and the like give and each attribute as a decorator. An enum is `fp:adt:sum`, `fp:adt:product` or `fp:adt:enum`, its variants its signature, so adding one moves its api fingerprint, exported or not; a function whose body is one `match` is `fp:match`, or `fp:match:exhaustive` when its arms name every variant of an enum the module declares or of `Option` or `Result`; an `async fn`, or one returning a `Future` or a `Stream`, is `fp:effect:future` or `fp:effect:stream`. A body's rules are its `if`, `if let`, `let … else`, `match` and each arm, loops, `return` and tail values, `panic!` and the assertion macros; a `match` whose arms name distinct variants is read in variant order, so reordering those arms leaves `logic` where it was. Calls carry the receiver type `self`, a parameter, a struct literal, a constructor, a declared local or a struct field gives, and resolve through `use`, `mod`, `crate::`, `self::`, `super::`, `::` and crate-name paths, across a Cargo workspace's packages, from the root of the target Cargo compiles each file into and as the package's edition reads a bare path, so a dependency's name stays the dependency's where a module of the crate shares it. A comment, a string's escapes or raw form, a number's spelling and parentheses that group nothing leave the `syntax` fingerprint where it was. A Cargo `[workspace]`'s members, or without one every package of the tree, become Components named by their `package.name`, each recording the `axum`, `actix`, `rocket` or `warp` framework it depends on; a `Cargo.toml` the search of the tree finds that Cargo would refuse, TOML that does not parse or a key of the wrong shape, is passed over with a warning, and both that search and the resolver's honour `.gitignore` as `respectGitignore` says. `aburi init` now writes `lang-rust` for a workspace whose sources are Rust.
  
  `@aburi/core` resolves a call through a receiver whose type is an enum to the method the enum declares (a function of a TypeScript namespace merged into the enum is no member of its values), and through a trait to the enum that implements it, as it does for a class; a target whose head an import binds is read through that import even when the head is `super`, which Rust's `super::f()` writes for the module above. LSP enrichment opens `.rs` files under the language id `rust`.

### Patch Changes

- 834380a: `aburi scan` no longer stops with exit 1 and `markdown-projection invariant violated: what required on Rule(type=throw, …)` (or `condition required on Rule(type=switch, …)`, `condition required on Rule(type=guard, …)`) on Python, Go and Rust code that throws, switches or asserts on nothing. A bare `raise` outside an `except` block, Rust's `unreachable!()`, `todo!()`, `unimplemented!()` and `panic!()` given nothing, `assert!()` and `assert_eq!()` given nothing, and Go's `switch {` and `select {` now write their payload as `""`, which the report prints as `(empty)`, where they wrote a `null` the schema refuses. The TypeScript plugin does the same for a `switch` or a `case` whose value a syntax error left out.
  
  A plugin's `walkBody` answer the schema refuses (`rules` that is not a list, or a rule with a key no rule has, a type outside the enum, a line below 1, `null` where its type requires a string, a payload its type does not take) now withdraws that file with `code: "rule-malformed"` and a message naming the plugin, the Symbol, the rule and the field, so the run exits 3 with the rest scanned and reported where it used to exit 1 with no report. `@aburi/core` exports `makeRule`, which takes a payload typed by the rule's type and writes `null` in every field the type does not take, with the `ConditionRuleType`, `ExpressionRuleType`, `LoopKind` and `RuleSite` types it is called with, and `ruleViolation`, which says why the schema refuses a rule and is null when it is a Rule.
- 834380a: A raw identifier no longer withdraws its file: `fn r#async()` was refused with `qualified name "StderrReader.r#async" contains the non-identifier segment "r#async"`, which cost the file its Symbols and the scan its clean exit. It is now named by what it names, `StderrReader.async`, and so are calls, paths, bindings and types that write one, so `StderrReader::r#async(…)` resolves to it and `use crate::r#impl::f` reaches `impl.rs`.
- Updated dependencies: `@aburi/core@0.11.0`, `@aburi/types@0.11.0`
