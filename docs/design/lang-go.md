# Go Language Plugin

`@aburi/lang-go` reads Go into the IR: a package's functions, methods and their receivers, types, constants and variables, the imports a call resolves through, the rules a body states, and the modules a `go.work` or the tree's `go.mod` files declare. It implements the contract of [lang-plugin.md](./lang-plugin.md); this document says how Go's constructs map onto it, and where Go asks for a reading TypeScript does not.

References:

- [lang-plugin.md](./lang-plugin.md) — the language plugin contract, and the tests every plugin passes (§9).
- [call-resolution.md](./call-resolution.md) §4.4 — import scope, and module layouts in which a package is a directory.
- [fingerprint.md](./fingerprint.md) §5, §7.7.1 — what `normalizeAst` describes, and the syntax contract.
- [component-detect.md](./component-detect.md) §3.2, §4.1, §6 — the workspace detector and a module's id.
- [drop-list.md](./drop-list.md) — Category B and C drops.
- [lsp-enrichment.md](./lsp-enrichment.md) — what `gopls` adds.

---

## 1. Scope

| In | Out, for a later plugin or release |
|---|---|
| `.go` files up to Go 1.27's syntax, parsed with the tree-sitter Go grammar `@vscode/tree-sitter-wasm` ships (§2.1) | cgo's C declarations, assembly files |
| Functions, methods with their receivers, types, constants and package-level variables | ORM effects (GORM), and the routing of Echo and Fiber. gin's is the framework plugin's: `@aburi/framework-gin` ([lang-plugin.md](./lang-plugin.md) §5.2.5–§5.2.8) |
| Imports, for call resolution across a module's packages and a workspace's modules | A module the workspace does not hold (the standard library, the module cache) |
| Rules: `if`, `for`, `switch`, type switches, `select`, `panic`, `return` | Type inference beyond declarations, composite literals and first results, which `gopls` does not add either (§5.4) |
| `go.work` workspaces, and every `go.mod` of a tree without one | `GOPATH` mode and `vendor/` trees |

The language id is `go`, so a Symbol id reads `go:store/db.go#DB.Exec`. The manifest declares the `derivedBy` prefix `go`; every rationale the plugin writes is a `go:*` token, besides `ambient-declaration`, which the core reads off any language (§3.5).

The plugin parses in process with tree-sitter rather than through `go/packages`, so a scan needs no Go toolchain and reads a file the compiler rejects. What a type checker would add, the type of an expression the file does not declare, is the LSP enrichment's to supply.

## 2. Files and parsing

The plugin claims `.go`. The Go files the go tool itself passes over are dropped whole (`fileDropPatterns`): anything under a `testdata` or a `vendor` directory or under a directory whose name starts with `_` or `.`, and a file whose name starts with `_` or `.`. The patterns drop no other language's files ([drop-list.md](./drop-list.md) §3.2), so a TypeScript file under `__tests__/` or `.storybook/` is read beside them. Its Go files are dropped even where a `go.work` uses the directory as a module. A `_test.go` file is read, and its Symbols are marked as a test file's by the configuration's default `testFiles` ([config.md](./config.md) §4.1). One whose `package` clause names its directory's package with `_test` appended (`package store_test`) is the external test package, a package of its own: the parse result names it as `separatePackage` (lang-plugin.md §4.2), and §4.2 reads it apart.

A syntax error is reported where tree-sitter placed it, recoverable, so the file's other declarations are still read. The grammar is vendored into the package's `wasm/` by its build, byte for byte as `@vscode/tree-sitter-wasm` ships it, beside a NOTICE naming that package's version and the upstream grammar's commit; `grammarRevision` records the same version.

### 2.1 Syntax newer than the grammar

The grammar has no rule for two forms Go took up after it was written. A syntax error in a function's head or in its body can lose the whole declaration, so without a reading of its own each form would take the function that uses it out of the IR.

| Go | Form | What the grammar is given |
|---|---|---|
| 1.26 | `new(n + 1)`, `new` given a value | the call under a name of the same length that is no builtin's, since the grammar reads the first argument of `new` as a type |
| 1.27 | `func (c *Cache) Get[T any](key string) T`, type parameters on a method | the method with blanks where its type parameters are |

A file is parsed a second time only where the first parse left an error and the file writes one of the forms. Each replacement is as long as what it replaces, so every position is the source's, and the second tree is kept only if it holds less damage than the first. The tree's text is the source's own: a rule, a fingerprint or a signature reads `new`, never the name that stood in for it. The type parameters blanked out of a method are read off its head parsed as a function's, by the grammar's own rule for those, and are the method's wherever the plugin reads type parameters (§5.1, §5.3).

Whether `new` was given a value is asked of the call alone: its argument is one if the call does not parse with it as a type and does as an expression. `new(limit)` parses as either, so its argument is read as a name, and what the file says of the name decides (§5.1). The `make(100)` of a file that declares a `make` of its own is read the same way.

A reparse that throws keeps the first tree, and the failure is one of the file's parse errors.

## 3. Symbols

### 3.1 What is a Symbol

| Go | `kind` | Qualified name | `derivedBy` |
|---|---|---|---|
| `func F()` | `function` | `F` | `go:function-declaration` |
| `func (r *Repo) Save()`, `func (Repo) Save()`, `func (l *List[T]) Push()` | `method` | `Repo.Save`, `List.Push` | `go:method-declaration` |
| `type User struct { … }` | `class` | `User` | `go:type-declaration`, `go:struct` |
| `type Store interface { … }` | `interface` | `Store` | `go:type-declaration`, `go:interface` |
| `type Status int`, `type Handler func(int) error` | `class` | `Status` | `go:type-declaration` |
| `type ID = string` | `type` | `ID` | `go:type-alias` |
| `const Max = 10` | `const` | `Max` | `go:const-declaration` |
| `var Default = 1` | `variable` | `Default` | `go:var-declaration` |

A defined type is a `class` whatever its underlying type, since a method can be declared on any of them, and a call through a value of the type resolves to the method as through a class instance (call-resolution.md §4.7.1). Each name of a grouped declaration (`type ( … )`, `const ( … )`, `var x, y = 1, 2`) is a Symbol of its own; a declaration written alone has the range of the whole declaration, keyword included, and one of a group the range of its spec. The blank identifier `_` names no Symbol, and neither does anything declared inside a function: its calls and rules are the function's.

### 3.2 One name declared more than once

A package's `init` functions, which Go runs one after another, are one Symbol led by the first written, carrying `go:declaration-merged` (lang-plugin.md §4.3.1). Two files of a package that declare one name, as files under different build constraints do, give two Symbols, one in each file; a call to the name is ambiguous between them (§4.2).

### 3.3 Visibility

A name whose first letter is an upper-case letter is exported: `public`. Any other is the package's: `package`. A method follows its own name, whatever its receiver's.

### 3.4 What a type says about itself

- A struct that embeds a type has that type as its `superclass`, the first one written, as `*Base` or `pkg.Base` names it: Go promotes the embedded type's methods, so a call through the struct resolves to them as to an inherited method (call-resolution.md §4.7.1). `instanceMembers` then lists the struct's field names, an embedded one by its type's name, each of which hides a promoted member of that name.
- `fields` lists each field by name, with its declaration as written: `a, b int` gives `a` and `b`, an embedded field is named by its type, a predeclared one included (`error`), which promotes no method the call graph follows and so is no `superclass`.
- An interface's `interfaces` lists the interfaces it embeds, each written alone; a union or an approximation (`~int`) constrains, and names none.

### 3.5 Values and declarations without a body

A constant's or variable's `bodyNode` is its value when the value holds code that runs as the package initializes: a call, a function literal or a channel receive. Otherwise it has no body, and its value is a `value` rule (§5.2). `var a, b = f()` runs `f` once, so the first name takes the value.

`valueType` is a variable's declared type, or the type its value constructs (`&Repo{}`, `Repo{}`, `new(Repo)`), pointer and type arguments aside. `valueCall` is the call its value holds when it constructs nothing. `returns` names the value when it is a name (`var handle = serve`), so a call through the variable reaches the function.

A function declared without a body is implemented outside Go, in assembly or through `go:linkname`: it carries `ambient-declaration` and is kept, as a TypeScript `declare function` is.

## 4. Imports

### 4.1 Edges

| Go | Edge |
|---|---|
| `import "example.com/app/store"` | `example.com/app/store`, bound whole to `store` |
| `import db "example.com/app/store"` | the same path, bound whole to `db` |
| `import _ "github.com/lib/pq"` | the path, binding nothing |
| `import . "example.com/dsl"` | the path, binding nothing (§9) |

An import without a name binds the package's name, which the plugin reads off the path, since the imported package's own `package` clause is in another file: the last element, past a major version's `/vN` and a `.vN` suffix, as `gopkg.in` paths write the major version on any host's path, without a `go-` prefix or a `-go` or `.go` suffix, any other character that is no letter, digit or `_` written as `_`. `github.com/mattn/go-sqlite3` binds `sqlite3`, `example.com/billing/v2` binds `billing`.

### 4.2 Where a package is

A package is a directory, so the plugin declares the module layout `{ extensions: ["go"], directoryPackage: true }` (lang-plugin.md §4.1): a specifier naming a directory resolves to the package whose files are directly in it, and every file of the package is one module to the call graph. A function, type or method another file of the package declares is reached as the file's own are, without an import; a name two files declare is ambiguous (call-resolution.md §4.4.3), through a typed receiver as through a bare name. The files of the external test package (§2) are a package of their own in the same directory: a helper it declares beside the tested package's function of the same name leaves calls on both sides resolved to their own, it reaches the tested package only through the import it writes, and a path naming the directory reaches the tested package alone.

An import path goes to the plugin's resolver, which maps it to the directory of the workspace module whose path is the longest prefix of it: `example.com/app/internal/db` under the module `example.com/app` at `services/app` is `services/app/internal/db`. The modules are the members §6 detects: those the `go.work` uses, or without one every `go.mod` the workspace holds, honouring `.gitignore` as `respectGitignore` says and passing over the directories `config.ignore` names; a nested module answers for its own packages before the module around it does, whatever directory it sits in (`example.com/app/api` at `services/api`). A directory that holds a `go.mod` of its own, or lies below one that does, is no part of the module around it, whatever that `go.mod` says and whether or not it is a module of the workspace: an import path through the outer module names no package there, as the go tool has it. A `replace` that names a directory of the workspace adds a module of the path it replaces, read from that directory: `replace example.com/app/legacy => ./legacy` makes `example.com/app/legacy/store` the package at `legacy/store`, whatever path `legacy/go.mod` declares. Under a `go.work`, its own `replace` directives and those of the modules it uses apply to every file, as those modules build as one; without one, a module's apply to its own files alone, before the modules of the tree. The version a `replace` names is not read. A path with a `.` or `..` element names no package. A `go.mod` that declares no `module` path holds no import path, which is warned about once for each such file. A path no workspace module holds, the standard library's or a dependency's, is outside the workspace, and a call through it is `external`. The resolver reads the modules once per scan; a failure to read them, a `go.mod` with a quote or a block left open among them, is warned about once, and imports are resolved without them.

## 5. Bodies

### 5.1 Calls

A call is recorded under its callee's dotted target, as lang-plugin.md §4.4 normalizes one:

| Call | `target` | Also |
|---|---|---|
| `f()`, `a.b.C()` | `f`, `a.b.C` | |
| `open().Save()` | `open.Save` | `dynamicReceiver`, `receiverCall` naming `open` |
| `q.Where(1).Order().First()` | `q.Where`, `q.Where.Order`, `q.Where.Order.First` | `chainedCalls` on each: the members called down the chain past it |
| `items[0].Save()` | `items.<computed>.Save` | `dynamicReceiver` |
| `fns[i](x)`, `handlers[k](w, r)`, `s.fns[i](x)` | `fns.<computed>`, `handlers.<computed>`, `s.fns.<computed>` | `dynamicReceiver` |
| `(*fp)(x)` | `<computed>` | |
| `func() { … }()` | `<computed>` | |
| `Repo{}.Save()`, `(&Repo{}).Save()`, `new(Repo).Save()`, `new(Repo{}).Save()` | `Repo.Save` | |
| `new(open()).Save()` | `open.Save` | `dynamicReceiver`, `receiverCall` naming `open` |
| `x.(Saver).Save()` | `x.Save` | `receiverType` = `Saver` |
| `Map[int](xs)`, `store.Map[int](xs)`, `New[int]()`, `store.Of[int](1, 2)`, `c.Get[int](k)` | `Map`, `store.Map`, `New`, `store.Of`, `c.Get` | |

A conversion is no call: `int(x)`, `[]byte(s)`, `(*T)(p)` unless `T` names a value, and `T(x)` or `T[int](x)` for a type the file declares or a predeclared one. A generic function instantiated before its call reads as a conversion to the grammar, so it is a call unless the file declares its name as a type. So does an element called where its index is a name, `fns[i](x)`; Go instantiates no variable or constant, so where the base is one the function or the file declares, the call is read as the element's, `fns.<computed>`. A selection off a value, `c.Get[K](x)`, may be a generic method as well as a field that holds functions: it is the element's where the file writes the value's type as a struct with a field of that name, and the method's otherwise. That type is read off a declaration or a constructed value, a struct written in place included, and through a field, an element, a pointer, a type assertion and a local that holds any of them, so `s.reg.handlers[K](x)` is an element where the file declares both structs. A field an embedded struct promotes counts, unless a method the file declares takes its name first. With no argument or several the grammar reads both as an element called, `New[int]()` as `fns[i]()`, and the same rule tells them apart. A base nothing in the file binds, or an import's, is read as the generic function another file or package may declare, unless its index is itself a value, a literal or a computation (`others[i]()`, `store.Handlers["get"](w, r)`), since a function is instantiated with types alone. A member of a name nothing binds, `Other[uuid.UUID](id)`, is read as a type: the import that binds the package can name it otherwise than its path does (§4.1). `(*fp)(x)` calls through a pointer where `fp` names a value as such a base does; a name nothing binds is more often another file's type than a pointer to a function, and reads as a conversion. `new(T).M()` with the builtin `new` calls `T`'s method, as `T{}.M()` does, and `new(v).M()` calls the method of the value `new` copies, as `v.M()` does: `new(xs[i]).M()` that of the element, `xs.<computed>.M`.

`receiverType` is set for `v.M()` where `v` is a parameter, the method's receiver, a local declared with a type (`var r *Repo`) or bound to a composite literal, `new(T)` or `new(T{…})`, a type switch's alias in a case that lists one type, or a package-level variable the file declares once; for `v.f.M()` where `v`'s type is a struct the file writes and `f` is one of its fields, a promoted one included and an embedded one by its type's name; and through a type assertion. It names the type as the file binds it (`Repo`, `store.Repo`), pointer and type arguments aside. A type parameter and a variadic parameter give none. A local bound by a call's first result (`r, err := Open()`) carries that call as its `receiverCall`, so the call's `returns` names the type (§5.3), and so does one bound by the copy `new(Open())`. One bound by `new(limit)`, `new(*p)` or `new(xs[i])`, where `limit`, `p` and `xs` are values, has no type.

`importedReceiver` marks a member call on a name an import binds, and not a member of what a call of one gives back (`store.Open().Save()`), whose receiver the `receiverCall` names. `localHead` marks a call whose head a binding of the function shadows from where it is declared on: a parameter, the receiver, a named result, `:=`, `var`, `const`, a `type` declared in the function, a `range` clause, a type switch's alias, a `select` case's receive. `unboundHead` marks one whose head is a builtin, a predeclared type or a predeclared value (`len`, `panic`, `nil`). A name no declaration of the file binds is left unmarked, since another file of the package may declare it.

`literalArgs` reads strings by value, interpreted and raw alike, and numbers, runes, `true`, `false` and `nil` as written. A struct or map literal written with keys (`&Options{Path: "/users"}`, `map[string]any{"mode": "fast"}`) is read into `objectArgs` by each key's name; one with an element written without a key is not.

`passed` (lang-plugin.md §4.4) lists the names and selectors a call is handed where a function literal could be written: an argument (`mux.HandleFunc("/a", s.handle)`, `store.List`), what a conversion converts (`http.HandlerFunc(list)`), an element or a field's value of a composite literal, behind `&` too, and what `...` spreads of one. A generic function given its type arguments (`Conv[int]`, `store.Conv[int, string]`) is its name.

### 5.2 Rules

| Go | Rule |
|---|---|
| `if c {` whose block leaves: `return`, `goto`, `panic`, a `break` or `continue` that is labelled or whose loop, `switch` or `select` is outside the block, or a call that never returns (`os.Exit`, `log.Fatal*`, `log.Panic*`, `runtime.Goexit`, a `testing` `T`'s, `B`'s, `F`'s or `TB`'s `Fatal*`, `FailNow` or `Skip*`, and what the vocabulary registry marks as exiting) | `guard` on `c`, written `init; c` where the `if` has an initializer |
| any other `if c {`, an `else if` among them | `branch` on `c` |
| `panic(v)` through the builtin | `throw`, `what` = `v` |
| `return e` | `return`, unless `e` is trivial (names, `iota`, literals, selectors and index expressions of them, a unary operator other than a receive on one, `-n` or `&v`, and their lists) or a lone call, which the calls record |
| `for init; c; post {`, `for c {`, `for k, v := range xs {`, `for {` | `loop` `for`, header `init; c; post`, `c`, `k, v := range xs`, none |
| `switch v {`, `switch x := v.(type) {`, `switch {`, `select {` | `switch` on `v`, on `x := v.(type)`, on `""`, on `""`; written `init; v` where the `switch` has an initializer, and `init` where it has one and no value |
| `case a, b:`, `case int, string:`, `case n := <-ch:`, `default:` | `case` on `a, b`, `int, string`, `n := <-ch`, `default` |
| `defer f(x)`, `go f(x)` | `defer`, `spawn` on `f(…)`, the call without what it is given: `s.mu.Unlock()`, `func(id string) {…}(…)` |
| a package-level constant or variable without a body | `value` on its value |

A function literal's body runs where the literal is called, not where it is written, so a `return` in one does not make its `if` a guard.

`defer` and `go` say when a call runs, which nothing else of the IR does: `defer s.mu.Unlock()` made `s.mu.Unlock()` holds no lock over the rest of the body, and `audit(id)` made `go audit(id)` runs beside its caller. The call itself, and the calls and rules of a function literal, are recorded as they are without the keyword. What the call is given is left out of the rule, since an argument is no rule anywhere else ([fingerprint.md](./fingerprint.md) §4.6).

A constant of an `iota` block writes `iota`'s value into its rule (`Exec` in `Read Mode = 1 << iota; Write; Exec` is `1 << 2`), and one written without a value repeats the expression of the spec before it, so inserting a constant shows on each constant whose value it shifts.

No rule carries `given` ([ir-schema.md](./ir-schema.md) §8.3): Go has no local that keeps the value it is given but a constant, and `err` holds another call's error at every check.

### 5.3 Signature

`receiver` is `pointer` for a method declared on `*T` and `value` for one declared on `T`: a method on a value works on a copy, and one on a pointer is not in the method set of a `T`, so a type can stop satisfying an interface. The receiver's name is no contract, so it is `receiverName`, which no fingerprint reads, and its type is the one the method is named under. `inputs` are the parameters, one for each name (`a, b int` gives two), less a method's receiver; a parameter written without a name is `_`, and a variadic one (`opts ...Option`) is `rest`, typed as its element. `outputs` are the results, one for each, a named result's type included. Go has no exceptions, so `throws` is empty: a `panic` is a `throw` rule (§5.2), and an error result is an output. `async` and `generator` are false. `typeParameters` are written one for each name with its constraint (`K comparable`, `V any`), a method's own as a function's are; its receiver's are not among them. A function type is written with the names of its parameters and its results, and `positionalTypes` says how it reads without them ([lang-plugin.md](./lang-plugin.md) LP11g).

`returns` is the named type of the first result, pointer and type arguments aside: `(*Repo, error)` gives `Repo`, `store.DB` gives `store.DB`. A predeclared type, a type parameter (the function's or its receiver's) and any other type literal give none.

### 5.4 What gopls adds

Columns, and no type. The LSP enrichment asks a server about a call only where it is written through `this` or `super` ([lsp-enrichment.md](./lsp-enrichment.md) §5), and no Go call is: a receiver has a name of its own, as in `s.store.Save(id)`. So `gopls` gives each declaration's `startColumn` and `endColumn` and resolves no call, and a call the syntax leaves unresolved, such as one on an interface or on a value of a type no file of the module declares, stays so with it.

`aburi init` writes no language server for Go, since `gopls` is installed with the Go toolchain and not from npm. A project that installs it enables the enrichment with `"lsp": { "enabled": true, "servers": { "go": { "command": "gopls" } } }`; `.go` files are opened under the LSP language id `go` (lsp-enrichment.md LE29).

## 6. Workspaces

The manifest declares one detector (component-detect.md §3.2), `go`, with the markers `go.work` and `go.mod`, which searches the tree and so is asked whatever the root holds (component-detect.md §3.6), and lists the frameworks below as the ones it can record (component-detect.md §6.1):

- With a `go.work` at the root, its `use` directives, in a line or a block, quoted or not, name the members: each a directory, not a pattern, holding a `go.mod`, `.` the root's, a `\` read as `/`. A directory outside the workspace (`../shared`) is passed over with a warning, since the scan does not read it. A `go.work` that uses no module, or uses a directory without a `go.mod`, fails detection (`workspace-detector-failed`), as the go tool refuses it.
- Without one, every `go.mod` of the tree is a member, the root's among them where it has one, found by the search the nx detector makes, honouring `.gitignore` and passing over the directories `config.ignore` names, `vendor`, `testdata`, `node_modules` and directories whose name starts with `_`: a `go.mod` below another module's root starts a module the root's does not hold. One below the root that has a quote or a parenthesized block left open is no module the go tool would build, as a fixture may be, and is passed over with a warning naming the file and the line, which `aburi scan` and `aburi init` print and `aburi doctor` lists.

A `go.work`, a `go.mod` it uses or the root's own `go.mod` with a quote or a block left open fails detection the same way, naming the file and the line, rather than read a module path with its last character cut or a block that swallows the rest of the file. A member is named by its `go.mod`'s `module` path, from which component-detect.md §4.1 takes its id: the path's last element, past a major version's `/vN`, kebab-cased (`github.com/acme/billing/v2` is `billing`). It records the frameworks component-detect.md §4.5 maps the modules it requires directly to, a major version's suffix aside: `gin`, `echo` and `fiber`. A requirement marked `// indirect` is one of its dependencies' and names none.

## 7. Data models and drops

| Declaration | Drop hint |
|---|---|
| A struct with fields | `pure DTO`: its methods are Symbols of their own |
| A defined type that is not a struct (`type Status int`, `type Handler func(int) error`) | `defined type` |
| A function or method whose block holds no statement | `empty body` |

An interface and an alias are dropped by the core, as TypeScript's are (drop-list.md). A struct without fields holds only methods and is kept; a function without a body is kept (§3.5). `init` functions are dropped only when every one of them is empty.

`describeShape` describes a type declaration: a struct's fields, one for each name (`ID int "json:\"id\""`), an embedded one named by its type (`*Base`); an interface's methods (`Get(ctx context.Context, id string) (*User, error)`) and embedded types and constraints (`io.Closer`, `~int | ~string`); any other type's underlying type (`= int`); and the type parameters (`[T any]`) under `<>`.

## 8. Syntax fingerprint

`normalizeAst` describes a function or method by its body, its parameter list and its receiver, as TypeScript's are; its results and type parameters are on the api axis. A declaration without a body is described whole. Besides fingerprint.md §7.6–§7.7, Go's reading is:

- A string is read by its value: an interpreted and a raw string of one value are one string, and a raw string's carriage returns are left out, as the compiler leaves them. A string holds bytes: those of a UTF-8 sequence read as its character, and a byte that starts none as itself (U+DC00 plus the byte, as Python's `surrogateescape` writes it), so `"\x89PNG"` and `"\x8aPNG"` differ, as do `"\x89"` and `"\\x89"`. A byte-order mark is a character of the string.
- A number is read in canonical form: case and `_` separators aside.
- Parentheses that group nothing are left out: around a whole expression in a slot that takes any, `if (ok) {` among them, and around an operand whose operator binds tighter, or as tightly on the left (`(a * b) + c`, `(a - b) - c`). Parentheses that regroup (`(a + b) * c`, `a - (b - c)`) or that a composite literal needs stay.
- `;`, `,` and brackets are formatting, so a trailing comma, a semicolon and a line break are one; a slice's `:` is not.

## 9. Limitations

- A dot import binds the names the imported package exports, which the plugin cannot see: a call of a bare name through one (`Open()`) is unresolved, and a qualified one whose head nothing binds (`Repo{}.Save()`) is read by spelling, as call-resolution.md §4.4.3 says.
- A call through a value of an interface type resolves to nothing: which types satisfy an interface is structural, and the plugin does not compute it.
- A type the file does not declare is not read for a field: `v.f.M()` carries a `receiverType` only where `v`'s struct is declared in the file making the call, so a method in another file than its struct's declaration resolves a call through a field of its receiver to nothing. A package-level variable another file declares gives no `receiverType` either.
- The name an import binds is read off its path (§4.1): a package whose `package` clause names it otherwise is reached only through an import that names it.
- `var _ = f()` runs `f` as the package initializes, and no Symbol holds the call.
- Build constraints are not evaluated: a name two files declare for different platforms is two Symbols, and a call to it is `ambiguous`.
- A generic method's value with several type arguments, off a receiver that is no name (`List[int]{}.Pair[string, bool]`), is a syntax error where it is not called, as is a method expression off an interface literal (`interface{ M() }.M`).
- The external test package is read apart only by the call graph (§4.2): a Component still holds its files with the tested package's, as one module of the workspace does.

## 10. Verifiable properties

The suites under `packages/lang-go/test` pin each row.

| ID | Input | Expected |
|---|---|---|
| GO1 | each row of §3.1's table, a grouped declaration, the blank identifier and a function's local declarations; a `const` and a `var` written alone and in a group | the `kind`, qualified name and `derivedBy` it gives; `_` and locals are no Symbols; the range of the declaration alone and of each spec in a group |
| GO2 | two `init` functions | one Symbol led by the first, carrying `go:declaration-merged` |
| GO3 | exported and unexported functions, methods, types and values | `public` and `package` as §3.3 gives |
| GO4 | a struct embedding `*Base` and `store.Mixin` beside named fields, one embedding `error`, a generic one embedding its type parameter, and an interface embedding another and a constraint | §3.4's `superclass`, `instanceMembers`, `fields` and `interfaces`; `error` a field and no `superclass`; the type parameter neither |
| GO5 | §5.1's call shapes, conversions, receivers, flags and arguments; an element called through a local, a package-level variable and a field, with a name and with an expression as its index; a function the file declares, one it does not and an import's, instantiated with a type and called with no argument, one and two, and indexed by a value; `(*fp)(x)`, `(*store.Repo)(p)` and `(*Other)(p)`; a method instantiated with a type off a parameter, beside a field of the parameter's struct indexed by a name; the same off a field, a promoted field, an element, an inline struct, an assertion, and a local that holds each, beside a method that shadows a promoted field and types that embed or declare themselves; `new(T).M()` with the builtin and with a parameter named `new`, and `new(T{}).M()`, `new(open()).M()` and a local bound by each and by `new(limit)`, `new(*p)` and `new(xs[i])`; `new(xs[i]).M()`; strings that differ in a byte no UTF-8 sequence takes, or in a byte-order mark | the targets and fields §5.1 gives; a conversion records no call; the element's call `dynamicReceiver`, the instantiation of a function the file declares, another file's or an import's not, and a method called on its result reaching the type it returns; the method's instantiation neither; `T.M` with no `receiverCall`, and `new.M` through the parameter; `open` as the receiver's call, and no type for a local bound by a value's copy; distinct `literalArgs` |
| GO5a | each place §5.1 reads `passed` in, a generic function given one type argument and several, and a member of a call's result; a parameter, a call's result, an element and a literal; and through the scan, a function of another file and of another package, a method off the receiver and off its field | the names, in the order written; none for the rest; and a call edge to each |
| GO6 | §5.2's statements, `defer` and `go` on a method, a chain and a function literal, guards through each exit call, and a block whose `break` leaves only a loop inside it | the rules §5.2 gives |
| GO7 | §5.3's receivers, parameter forms, results, type parameters, of a function and of a method, and first results | the signature and `returns` §5.3 gives |
| GO8 | §7's declarations | the drop hint and shape §7 gives |
| GO9 | §4.1's import forms, and the paths of its naming rule | the edges and bound names §4.1 gives |
| GO10 | calls to a function and a method another file of the package declares, through an import and an aliased import of another package, into a module whose path carries `/v2`, between two `go.work` modules, and to a name two files declare, bare and as a method through a typed receiver and through the struct embedding it; an external test package declaring a helper the tested package declares too | each resolves to the declaration; a name two files declare is `ambiguous` with both recorded; a name the function binds resolves to nothing; each package's call reaches its own helper, and the test package reaches the tested one through its import |
| GO11 | calls through a parameter, a constructed and a declared local, a call's first result, a call's result in place, a field of the receiver, a promoted method, one the embedding struct declares itself, and a generic one with its type arguments written and inferred | each resolves to the declared, promoted, overriding or generic method |
| GO12 | calls into the standard library and a module the workspace does not hold | `external` |
| GO13 | the resolver over nested modules, one whose path diverges from its directory, one the `go.work` leaves out and one that declares another path below the module around it, a `/v2` module, `vendor`, `testdata` and a gitignored module, with `respectGitignore` on and off; a `go.work` using `./api` and `./_examples` beside a module it leaves out; a `go.mod` with no `module`; one below the root with a quote left open; the root's with one left open; a `replace` with a directory in a used module, in the `go.work` and in a module's own block, one with a directory outside the workspace, and one with another module | the longest prefix's directory, nothing for a path no module holds or one through the outer module into a directory with a `go.mod` of its own; the used modules alone; the replacing directory, for the files the directive applies to; a warning naming the file without a module; a warning naming the file passed over, and the other modules' packages; a warning naming the file and line that could not be read, and nothing resolved |
| GO14 | §6's workspaces through `detectManagers` and `detectComponents`, `go.mod` and `go.work` text with comments, quotes, blocks, `\` separators and CRLF; a `go.work` using `.`, one using a directory outside the workspace, one using none, one using a directory without a `go.mod`, and one with a block left open; a `go.mod` with a quote or a block left open | the members, names, ids and frameworks §6 gives; the root a member; a warning and no member; detection failing with the reason §6 gives, naming the file and line where text is left open |
| GO15 | fingerprint.md §7.7.1's rows in Go, and §8's: a character written as the bytes of its UTF-8 encoding, a changed byte no UTF-8 sequence takes, and a byte-order mark | syntax unchanged or changed as each says |
| GO16 | a formatter's rewrite, a doc comment reworded, a guard's condition, a loop's header, a local renamed, a panic's value, a `defer` or a `go` taken off a call, what a deferred call is given, a deferred method, a field a deferred call is made on and the receiver it is read off renamed, a receiver made a pointer and renamed, a parameter added or retyped, a result changed, a struct field added or its tag changed, and a constant inserted into an `iota` block | no change; then the axes each moves, as fingerprint.md §3–§6 assign them |
| GO17 | the manifest, the vendored grammar, a checkout without it, `releaseTree`, the dropped files and directories, a `_test.go` file, and a parse error | `languageId` `go`, `grammarRevision` the installed `@vscode/tree-sitter-wasm`, the grammar copied byte for byte with its NOTICE, a load error naming the build, a freed tree, the files dropped, the test file's Symbols marked, and a recoverable error at its line |
| GO18 | each form of syntax Go added from 1.9 to 1.27 | no syntax error |
| GO19 | `new` given each kind of value, nested, over several lines and beside comments and strings that spell `new(1)`, and given a type beside one given a value; a `make` the file declares; a method's type parameters over several lines, beside its receiver's, and with a constraint that holds a method named `new` | no syntax error, and the calls, rules, text and signature of the function that uses it |
| GO20 | a guard removed from a function that gives `new` a value and from a generic method, and a method's constraint changed | a change on the logic axis; one on the api axis |
| GO21 | a file that uses both forms beside a declaration that is broken; `new(1 + )`, `new(` and type parameters that are none; a reparse that throws | the broken declaration's error alone, and every other function; the errors stay; the first tree, with an error naming the failure |
