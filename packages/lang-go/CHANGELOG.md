# @aburi/lang-go

## 0.3.0

### Minor Changes

- 4f5cd5f: A function that uses `new` with a value (Go 1.26) or a method with type parameters (Go 1.27) is read. Either was a syntax error to the grammar, and the function around it could leave the IR without a trace, so a guard removed from it was in no report. A generic method's type parameters are in its signature, a call that writes its type arguments, `c.Get[int](key)`, reaches it, and `new(T{…})` gives a value the type `T` and `new(open())` what `open` returns.
  
  A call through a field an embedded struct promotes, or a field of a struct written in place, `s.repo.Save()`, reaches the method of the field's type as one through a declared struct's own field does.

### Patch Changes

- Updated dependencies: `@aburi/core@0.13.0`, `@aburi/types@0.13.0`

## 0.2.0

### Minor Changes

- 2937bd0: Renaming a parameter inside a type no longer reads as an API change. `cb: (x: string) => void` → `cb: (item: string) => void`, a tuple's label, an index signature's key, a method's parameter in an object type, and a parameter a TypeScript return type reads by name (`(a: Pet): a is Cat` → `(pet: Pet): pet is Cat`) moved the `api` fingerprint and tripped `--fail-on api-changed`, although no caller can tell the two apart; in a parameter's type each is now a syntax-only change. Go's function types (`func(ctx context.Context) error`) and Rust's function pointers (`fn(id: i32) -> bool`) are read the same way.
  
  A signature carries the reading the fingerprint hashes in a new optional field, `positionalTypes`: for each type that names a parameter, the `type` as recorded and the `positional` one without the names. `@aburi/types` exports `typeByPosition`, which gives it. The diff compares types by it when it pairs a renamed symbol by its signature and when it explains a logic change by a renamed parameter.
  
  Compared with a stored IR, each symbol whose signature names a parameter in a type reports an API change once.
- 2937bd0: A character a reader cannot see, or a run of spaces, inside a template literal, a regular expression, a string with an escape that has no value, JSX or a Go rune now reaches the `logic` fingerprint. The rule texts were written as in the source and then had their whitespace collapsed, so an ideographic space replaced by a plain one (`` name === `a　b` ``), `/a  b/` → `/a b/` or `'　'` → `' '` in a condition was reported as a syntax-only change. Such a character is now escaped, as a string's is: `` `a\u3000b` ``, `/a \u0020b/`, `&#x3000;` in JSX, and `\n` for a line break in a template. The indentation of a template laid out over lines and the ASCII whitespace of JSX still collapse, since a formatter writes them.
  
  Compared with a stored IR, a rule holding such a literal reports a logic change once.
- 565d05b: A Go call that instantiates a generic function resolves whatever number of arguments it takes. `list.New[int]()` and `list.Of[int](1, 2)` were read as a call of an element, `list.New.<computed>`, so neither they nor the methods called on their results resolved; only a call with one argument did. A diff against a stored IR reports these calls, and the dependencies and effects they bring, as added once.
  
  A name indexed by a value is an element's call even where the file does not declare the name: `handlers[i](x)`, with `handlers` in another file of the package, was read as the function `handlers` and is `handlers.<computed>`.
- 977833e: Go modules and Cargo packages are Components wherever in the repository they are, unless a `go.work` or a Cargo workspace at the root says which are, and so are Python projects below a root that declares none. They were found only while the workspace root held a `go.mod`, a `Cargo.toml` or a `pyproject.toml`, so a Go service beside an npm workspace had Symbols in no Component, and two Poetry projects under `services/` were one Component named after the checkout. A Python project that belongs to no uv, Hatch or Poetry workspace is a Component too, under the manager `python`, where the root declares neither a Python project nor a uv or Hatch workspace. A `go.mod` below the root that does not parse is passed over with a warning, where it used to end the scan.
  
  Where such a search is all that finds a Component, the workspace root is one as well if it holds source files of its own.
  
  The files no Component holds are no longer passed over in silence. `aburi init` lists the plugins for their languages and says how many files of each there are, `aburi scan` warns when no loaded plugin reads them, and so does `aburi doctor`. Each speaks of a language with at least ten files, and at least 5% of those in no Component.
  
  A diff against a stored IR of such a repository reports the new Components as added once, with the Symbols moving into them. A config that lists `components[]` keeps its list, and a scan names each project the list leaves out.
  
  For plugin authors: a `workspaceDetectors[]` entry may set `search: true` to be asked whatever the root holds, and `DetectedWorkspace` is a union: a `DeclaredWorkspace`, with the `manifest` that declares its members, or a `SearchedWorkspace`, with neither `manifest` nor `patterns`. `UnreadLanguage.component` is `null` for the files no Component holds, and `@aburi/core` exports `languagesInNoComponent`.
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
- de3b658: An import path through a module no longer names a package in a directory that has a `go.mod` of its own. `example.com/app/legacy/store` resolved into `legacy/store` although `legacy/go.mod` makes that directory another module, which the go tool does not find under `example.com/app`. The same holds where the `go.work` leaves the inner module out, or its `go.mod` does not parse.
  
  A `replace` that names a directory of the workspace is followed. With `replace example.com/app/legacy => ./legacy` in the module's `go.mod`, in that of a module the `go.work` uses or in the `go.work` itself, `example.com/app/legacy/store` is the package at `legacy/store`, whatever path the `go.mod` there declares.
  
  A method called on what a package's function gives back, `store.New().Save(v)`, now resolves to the method. It did only when a variable held the result.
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

- 13c4fff: New package `@aburi/lang-go` reads `.go` files into the IR with the tree-sitter Go grammar `@vscode/tree-sitter-wasm` ships, under the language id `go` (`go:store/db.go#DB.Exec`). It emits a package's functions, methods named by their receiver's type (`Repo.Save`), structs, interfaces, defined types, aliases, constants and variables, exported by an upper-case first letter; the rules a body states (`if`, `for`, `switch`, type switches, `select`, `panic`, `return`), with `os.Exit`, `log.Fatal*`, `log.Panic*`, `runtime.Goexit`, `goto` and a test's `t.Fatal`, `FailNow` or `Skip*` ending a guard; the calls it makes, with the receiver type a parameter, the receiver, a composite literal, `new(T)`, a declared local, a struct field, a type switch's alias or a type assertion gives, and a call through a map or slice element (`handlers[k](w, r)`) read as the element's; and the imports those calls resolve through. An external test package (`package store_test`) is read apart from the package it tests, so its helpers leave the tested package's calls resolved. An `iota` constant's rule holds the value it takes, so inserting a constant shows on each one it shifts. A comment, a string's quotes, a number's spelling and parentheses that group nothing leave the `syntax` fingerprint where it was, while strings that differ in a byte no UTF-8 sequence takes stay apart. A `go.work`'s `use` directories, or without one every `go.mod` of the tree found past what `.gitignore` excludes while `respectGitignore` holds, become Components named by their module path, each recording the `gin`, `echo` or `fiber` framework it requires; an import path resolves to the package directory of the one of those modules whose path is its longest prefix. A `go.work` that uses no module or a directory without a `go.mod`, and a `go.mod` or `go.work` with a quote or a block left open, fail detection naming the file and line. `aburi init` now writes `lang-go` for a workspace whose sources are Go.
  
  `LanguagePlugin`'s `moduleLayout` may declare `directoryPackage: true` in place of a directory module, for a language whose package is a directory: `@aburi/core` then reads the files of the language directly in one directory as one module, so a name another file of the package declares resolves without an import, a method declared apart from its type is the type's member, and a name two files declare is `ambiguous`. `ParseResult.separatePackage` names the package a file declares apart from its directory's, which the call graph keys apart, and a value that is not a non-empty string without NUL withdraws the file with `separate-package-malformed`. A method two declarations give one type is now `ambiguous`, with both recorded, when a call reaches it through its receiver's declared type or an embedding struct, where it was left as `local-scope` or `no-match`. A Component's id is taken from a Go module path's last element, or the one before a major version's `/vN`. `**/*_test.go` joins the default `testFiles`, and LSP enrichment opens `.go` files under the language id `go`.

### Patch Changes

- 834380a: `aburi scan` no longer stops with exit 1 and `markdown-projection invariant violated: what required on Rule(type=throw, …)` (or `condition required on Rule(type=switch, …)`, `condition required on Rule(type=guard, …)`) on Python, Go and Rust code that throws, switches or asserts on nothing. A bare `raise` outside an `except` block, Rust's `unreachable!()`, `todo!()`, `unimplemented!()` and `panic!()` given nothing, `assert!()` and `assert_eq!()` given nothing, and Go's `switch {` and `select {` now write their payload as `""`, which the report prints as `(empty)`, where they wrote a `null` the schema refuses. The TypeScript plugin does the same for a `switch` or a `case` whose value a syntax error left out.
  
  A plugin's `walkBody` answer the schema refuses (`rules` that is not a list, or a rule with a key no rule has, a type outside the enum, a line below 1, `null` where its type requires a string, a payload its type does not take) now withdraws that file with `code: "rule-malformed"` and a message naming the plugin, the Symbol, the rule and the field, so the run exits 3 with the rest scanned and reported where it used to exit 1 with no report. `@aburi/core` exports `makeRule`, which takes a payload typed by the rule's type and writes `null` in every field the type does not take, with the `ConditionRuleType`, `ExpressionRuleType`, `LoopKind` and `RuleSite` types it is called with, and `ruleViolation`, which says why the schema refuses a rule and is null when it is a Rule.
- Updated dependencies: `@aburi/core@0.11.0`, `@aburi/types@0.11.0`
