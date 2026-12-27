# Rust Language Plugin

`@aburi/lang-rust` reads Rust into the IR: a crate's functions, the methods its `impl` blocks and traits declare, its structs, enums, traits, aliases, constants and statics, the `use` paths a call resolves through, the rules a body states, and the packages a Cargo workspace declares. It implements the contract of [lang-plugin.md](./lang-plugin.md), and it is the first plugin to write the `fp:*` vocabulary [fp-extension-impl.md](./fp-extension-impl.md) fixes: an enum is an algebraic data type, a `match` is a rule per arm, and an `async fn` or a `Future` is an effect wrapper. This document says how Rust's constructs map onto both.

References:

- [lang-plugin.md](./lang-plugin.md) — the language plugin contract, and the tests every plugin passes (§9).
- [fp-extension-impl.md](./fp-extension-impl.md) — `fp:adt`, `fp:match` and `fp:effect`, and how each moves a fingerprint.
- [call-resolution.md](./call-resolution.md) §4.4, §4.7 — import scope, and calls through a value's type.
- [fingerprint.md](./fingerprint.md) §5, §7.7.1 — what `normalizeAst` describes, and the syntax contract.
- [component-detect.md](./component-detect.md) §3.3, §4.5 — the Cargo detector and the frameworks a package records.
- [drop-list.md](./drop-list.md) — Category B and C drops.
- [lsp-enrichment.md](./lsp-enrichment.md) — what `rust-analyzer` adds.

---

## 1. Scope

| In | Out, for a later plugin or release |
|---|---|
| `.rs` files, parsed with the tree-sitter Rust grammar `@vscode/tree-sitter-wasm` ships | Macro expansion: what a macro writes, `macro_rules!` definitions, a derive's code |
| Functions, `impl` methods, traits and their methods, structs, unions, enums, aliases, constants, statics, inline modules, `extern` blocks | ORM effects (sqlx, Diesel, SeaORM), and the routing of actix-web, Rocket and warp. axum's is the framework plugin's: `@aburi/framework-axum` ([lang-plugin.md](./lang-plugin.md) §5.2.5–§5.2.8) |
| `use` paths, `mod` declarations and paths from `crate` and `super`, for call resolution across a crate's modules and a workspace's packages | A crate the workspace does not hold (the toolchain's, a registry dependency) |
| Rules: `if`, `if let`, `let … else`, `match` and its arms, loops, `return` and a block's tail, `?`, `panic!` and the assertion macros | Type inference beyond declarations, constructors and returns, which `rust-analyzer` does not add either (§5.5) |
| Cargo workspaces, and every package of a tree without one | `build.rs` output, `#[path]` attributes, `cfg` evaluation |

The language id is `rs`, which [multi-language-id.md](./multi-language-id.md) Rule L-2 reserves, so a Symbol id reads `rs:src/shapes.rs#Shape.area`. The manifest declares the `derivedBy` prefix `rust`; every rationale the plugin writes is a `rust:*` token, besides `abstract-declaration` and `ambient-declaration`, which the core reads off any language (§3.5).

The plugin parses in process with tree-sitter rather than through `rustc` or `cargo metadata`, so a scan needs no Rust toolchain and reads a file the compiler rejects.

## 2. Files and parsing

The plugin claims `.rs` and drops none of them by name. Cargo's build output is left out by `.gitignore`, where `cargo new` writes `/target`; a `target` module of the crate's own (`src/target/mod.rs`) is source ([drop-list.md](./drop-list.md) §10.7). An integration test under `tests/` and a benchmark under `benches/` are read, and the default `testFiles` marks their Symbols as test code ([config.md](./config.md) §4.1), as it does those of a `tests.rs`, the file `#[cfg(test)] mod tests;` names. What a source file declares for its tests is marked by its attributes (§3.6).

A syntax error is reported where tree-sitter placed it, recoverable, so the file's other items are still read. The grammar is vendored into the package's `wasm/` by its build, byte for byte as `@vscode/tree-sitter-wasm` ships it, beside a NOTICE naming that package's version and the upstream grammar's commit; `grammarRevision` records the same version.

## 3. Symbols

### 3.1 What is a Symbol

| Rust | `kind` | Qualified name | `derivedBy` |
|---|---|---|---|
| `fn f()` | `function` | `f` | `rust:function` |
| `impl User { fn save(&self) }`, `impl<T> List<T> { fn push() }` | `method` | `User.save`, `List.push` | `rust:method` |
| `impl Display for User { fn fmt() }` | `method` | `User.fmt` | `rust:method`, `rust:trait-impl` |
| `trait Shape { fn describe(&self) -> String { … } }` | `method` | `Shape.describe` | `rust:trait-method` |
| `trait Shape { fn area(&self) -> f64; }` | `method` | `Shape.area` | `rust:trait-method`, `abstract-declaration` |
| `struct User { … }`, `struct Meters(f64)`, `struct Unit;` | `class` | `User` | `rust:struct` |
| `union Bits { … }` | `class` | `Bits` | `rust:union` |
| `enum Shape { … }` | `enum` | `Shape` | `rust:enum` |
| `trait Shape: Display { … }` | `interface` | `Shape` | `rust:trait` |
| `type Res<T> = Result<T, Error>;` | `type` | `Res` | `rust:type-alias` |
| `const MAX: u32 = 10;`, an `impl`'s `const` | `const` | `MAX`, `User.MAX` | `rust:const` |
| `static CACHE: Lazy<Cache> = …;`, `static mut N: u32 = 0;` | `variable` | `CACHE` | `rust:static` |
| `mod util { … }` | `namespace` | `util` | `rust:module` |
| `extern "C" { fn ext(); }` | `function` | `ext` | `rust:function`, `rust:extern-block`, `ambient-declaration` |

A raw identifier is named by what it names: `fn r#async()` is `async`, and `mod r#impl;` is held by `impl.rs`. The `r#` only lets a keyword be a name, so `r#foo` and `foo` are one name, and a path, a call's target, a binding and a type read it as the Symbol's name does.

Rust keeps types and modules in one namespace and values in another, so a function, a constant or a static may share its name with a type or a module: `struct Point { … }` beside `fn Point(…)`, `mod parse` beside `fn parse`. They are one Symbol as well. The value leads wherever it is written, since it is what a call of the name runs, and the other declaration is merged into it with its attributes and the traits it implements. The Symbol carries `rust:declaration-merged` and the kind of the type or the module (`merged-kind:class`, lang-plugin.md §4.3.1), by which a call through a value of the type or a path into the module still reaches its members. It is as visible as the widest of its declarations: `pub mod util` beside a private `fn util` is `public`, since a change to either is one to the name. Of declarations in one namespace, the first written leads.

An inline module's items are named under it, `util.help` for `help` in `mod util { … }`, and its `impl` methods under both, `util.Cache.get`. `mod util;` declares a module another file holds, and names no Symbol: the file is the module (§4.2). An item written inside a function, a nested `fn` among them, is no Symbol: its calls and rules are the function's. A `macro_rules!` definition is none either.

An `impl`'s methods are named under the type it is for, whichever trait they implement, so a call through a value of the type finds them as a class's members (§5.1). The type is named as the file's own module would write it: `impl super::Foo` in `mod m` and `impl crate::Foo` both name `Foo`'s methods `Foo.m`, a path that leaves the file is named by what it writes past `crate`, `self` and `super` (`impl crate::models::User` gives `models.User.m`), and type arguments are left out. A blanket `impl` of a trait, for every type (`impl<T: Debug> Describe for T`, `for &T`), names its methods under the trait, `Describe.describe`, since no type of the file is theirs. An inherent method and a trait's method of one name are one Symbol, led by the first written and carrying `rust:declaration-merged` (lang-plugin.md §4.3.1); so are the methods of one name of two `impl`s of one type, `impl W<u8>` and `impl W<u16>`, whose type arguments the name leaves out.

### 3.2 Visibility

`pub` is `public`; `pub(crate)`, `pub(super)` and `pub(in path)` are `internal`; no modifier and `pub(self)` are `private`. A trait's methods are as visible as the trait. An `impl Trait for T` writes no visibility: its methods are `public`, since they are reachable wherever the trait is.

### 3.3 Attributes

Each outer attribute above an item is a decorator, in source order: `name` is the path's last segment, `qualifier` the segments before it joined by `::` (`#[tokio::main]` is `main` qualified by `tokio`), `raw` the attribute without `#[` and `]`, and `arguments` the comma-separated groups it is given (`#[derive(Debug, Clone)]` gives `Debug` and `Clone`; `#[path = "a.rs"]` gives `"a.rs"`). No attribute is a boundary. An item's range starts at its first attribute.

### 3.4 What a type says about itself

- A struct's `fields` lists each field by name with its declaration as written (`id: u32`), a tuple struct's by position (`0`, `1`) with its visibility and type (`pub f64`). The attributes above a field are part of its declaration, since a derive reads them: `#[serde(rename = "ID")] pub id: u32`. Those §7 leaves out are left out here too.
- A struct's or an enum's `interfaces` lists the traits the file implements for it, `impl Display for User` giving `Display`, once each, in the order written; a trait written from `crate`, `self` or `super` is named as §3.1 names an `impl`'s type. A trait's `interfaces` lists its supertraits, `trait Shape: Display + Clone` giving `Display` and `Clone`.
- Rust has no inheritance: nothing has a `superclass`.

### 3.5 Values and declarations without a body

A constant's or static's `bodyNode` is its value when the value runs code: a call, a macro, a closure or a block. Otherwise it has no body, and its value is a `value` rule, as are the elements of a collection built from an array (§5.2). A static's `valueType` is its declared type, read through the smart pointers that deref to what they hold (`Lazy<Cache>` is `Cache`, §5.1); `valueCall` is the call its value holds where the type names none.

A trait method without a body is required of every implementer: it carries `abstract-declaration` and is kept, as a TypeScript abstract method is. A function of an `extern` block is implemented in another language: it carries `ambient-declaration` and is kept, as a TypeScript `declare function` is.

### 3.6 Test code

Rust writes a unit test in the file it tests, so a path does not tell it. A Symbol carries `testCode` ([ir-schema.md](./ir-schema.md) §5.7) where the item, or a module, an `impl`, a trait or an `extern` block it is written in, is one of

- marked by an attribute a test harness reads, told by the last segment of its path: `#[test]`, `#[tokio::test]`, `#[bench]`, `#[rstest]`, `#[test_case(…)]`, `#[test_matrix(…)]`, `#[wasm_bindgen_test]`, `#[quickcheck]`, `#[proptest]`;
- built for tests alone: `#[cfg(test)]`, or `cfg(all(…))` with `test` among what it requires. `cfg(any(test, …))` and `cfg(not(test))` are built without the tests too, and mark nothing.

A file or an inline module that opens with `#![cfg(test)]` marks everything in it. Two declarations of one name (§3.1) are test code only where both are, so a fake built for the tests beside the real function, `#[cfg(test)] fn now()` and `#[cfg(not(test))] fn now()`, leaves the Symbol the application's.

## 4. Imports

### 4.1 Edges

A `use` declaration's last segment may name a module or an item of the module before it, and only the files say which, so each name is read both ways and a call goes the way that reaches a declaration (call-resolution.md §4.4), as Python's `from a import b` is:

| Rust | Edges |
|---|---|
| `use crate::models::User;` | `crate::models` importing `User`; `crate::models::User`, bound whole to `User` |
| `use crate::models::{self, Repo as R};` | `crate::models` bound whole to `models`; `crate::models` importing `Repo as R`, and `crate::models::Repo` bound whole to `R` |
| `use crate::models::{self as m};` | `crate::models` bound whole to `m` |
| `use crate::models::*;` | `crate::models`, binding no name: which names the module declares only its file says (§9) |
| `use serde::Serialize as _;` | `serde::Serialize`, binding nothing |
| `pub use self::inner::Thing;`, `pub use a::*;` | as `use`, re-exporting the name, or every name |
| `mod util;`, `pub mod util;` | `self::util`, bound whole to `util`; re-exported when `pub` |
| `extern crate serde as sd;` | `serde`, bound whole to `sd` |
| `crate::db::query()`, `super::helpers::go()` | `crate` bound whole to `crate`, `crate::db` to `crate.db`; `super` to `super`, `super::helpers` to `super.helpers` |
| `serde_json::to_string(&x)`, `core_lib::db::query()`, where nothing in the file binds the first segment | `serde_json` bound whole to `serde_json`; `core_lib` to `core_lib`, `core_lib::db` to `core_lib.db` |
| `::serde::de::from_str(s)`, whatever the file binds | `::serde` bound whole to `::serde`, `::serde::de` to `::serde.de` |

A path written in an expression names its modules without a `use` when it starts from `crate` or `super`, or from a crate's name, which Rust 2018 reads from the crates the package depends on, or from `::`, which names a crate whatever the file binds. Each module it passes through is an edge bound under the dotted spelling the call's target writes (§5.1). A first segment is read as a crate's name where it is lower-case, as every crate's is, is no primitive type's (`u32::from`), and no item, `use`, `mod` or `extern crate` of the file binds it. A target starting `super` reads the edge as any target an import binds does, not the superclass a `super` names in a class-based language ([call-resolution.md](./call-resolution.md) §4.7). A `use`, or a path in an expression, inside an inline module is read from the file's own module: `super::x` one module in names the file's own `x`, `super::f` two modules in (`mod a { mod b { … } }`) names `a.f`, and a path from `self` names the inline module's items, which the core finds by name and no edge carries. A `super` past the file's own module is the module above the file's, as at the file's level. A `use` inside a function is read as the module's.

### 4.2 Where a module is

A module is a file, so the plugin declares the module layout `{ extensions: ["rs"], directoryModule: "mod" }` (lang-plugin.md §4.8): `self::util` from `src/lib.rs` is `src/util.rs` or `src/util/mod.rs`.

Every specifier goes to the plugin's resolver, which maps it by its first segment:

- `crate` is the directory of the root file of the crate the file is compiled into, as Cargo lays a package's targets out. The library's root is `src/lib.rs` or the package's `lib.path`, and the files under its directory are its modules. `src/main.rs` is the main binary's root, as is `src` for a file under it where the library is elsewhere, and `build.rs` the build script's. Under `src/bin`, `tests`, `examples` and `benches`, each `.rs` file is a target's root, and so is each directory's `main.rs` (`src/bin/tool/main.rs`, `tests/it/main.rs`), whose directory holds that target's modules; a file of such a directory without a `main.rs` is a module of one of the single-file targets beside it, which only its `mod` says. A file is a root only there, so `src/commands/build.rs`, `src/a/main.rs` and `src/tests/helpers.rs` are modules like any other. `crate` alone is the root file: the library's, and where the library is `src/lib.rs`, the main binary's after it.
- `self` is the directory of the file's module: beside the file for `mod.rs` and a crate's root file, and in the directory the file's name gives otherwise (`src/a/b.rs`'s modules are under `src/a/b`). `self` alone is the file.
- `super` is the directory of the module above, once for each `super`; `super` alone is that module's file, or the crate's root file.
- A workspace package's crate name, its `-` written `_`, is the directory of that package's library root, and the name alone the root file.
- `::a` names the crate `a`, read as the next rule reads a crate's name, so a crate's own module named `a` is never it. Under Rust 2015 it is the crate's own `a`, read from the crate's root.
- `std`, `core`, `alloc`, `proc_macro` and `test` are the toolchain's: outside the workspace.
- Any other first segment is a workspace package's crate name where one is it, and is otherwise read from the file's module, as Rust 2018 reads a bare path. A module declared at the crate's root is not in scope in another module without a `use`, so a dependency's name, which maps to a directory the workspace does not hold, is the dependency's even where a module of the crate shares it (`mod config;` beside `[dependencies] config`), and a call through it is `external`. Under Rust 2015, which read a `use` path from the crate's root, the crate's root is tried after the file's module.

A package's edition is its `package.edition`; with `edition.workspace = true`, the `workspace.package.edition` of the nearest workspace above it; and where it writes none, Rust 2015, as Cargo reads it. A tree without a `Cargo.toml` is read as one 2015 crate whose library is `src/lib.rs`.

The packages are every `Cargo.toml` the workspace holds, honouring `.gitignore` as `respectGitignore` says and passing over the directories `config.ignore` names, `target` and `node_modules`; a nested package answers for its own files, the root's package for those no other holds. A manifest among them that Cargo would refuse is passed over with the warning §6 gives. The resolver reads them once per scan; a failure to read them is warned about once, and paths are resolved without them.

## 5. Bodies

### 5.1 Calls

A call is recorded under its callee's dotted target, as lang-plugin.md §4.4 normalizes one; a path's `::` is a `.`, and type arguments (`f::<T>`, `Vec::<u8>::new`) are left out:

| Call | `target` | Also |
|---|---|---|
| `f()`, `a::b::f()` | `f`, `a.b.f` | |
| `User::new()` | `User.new` | `importedReceiver` where a `use` binds `User` |
| `Self::new()` in `impl User` | `User.new` | `receiverType` = `User` |
| `self.save()`, `self.repo.find()` | `self.save`, `self.repo.find` | `localHead`; `receiverType` = the `impl`'s type, or the type of the field of the struct the file declares |
| `help()` in `mod util { … }`, `self::help()` there; `self::help()` at the file's level | `util.help`; `help` | |
| `super::f()` in `mod b { … }` in `mod a { … }`, `super::super::help()` there | `a.f`, `help` | |
| `crate::db::query()`, `super::go()` at the file's level | `crate.db.query`, `super.go` | |
| `::serde_json::to_string(&x)` | `::serde_json.to_string` | |
| `make().save()`, `make()?.save()`, `make().await.save()`, `make().unwrap().save()` | `make.save`, `make.unwrap.save` | `dynamicReceiver`, `receiverCall` naming `make` |
| `q.filter(1).order().first()` | `q.filter`, `q.filter.order`, `q.filter.order.first` | `chainedCalls` on each: the members called down the chain past it |
| `items[0].save()` | `items.<computed>.save` | `dynamicReceiver` |
| `(self.f)()`, `(|| 1)()` | `<computed>`: the value a field holds is no method of its type | |
| `println!("{}", x)`, `sqlx::query!("…")` | `println!`, `sqlx.query!` | `unboundHead` where no `use` binds the head; `importedReceiver` for `sqlx.query!` where one binds `sqlx`, and nothing for `query!` where one binds `query`, as for a function |
| `f().await` | `f` | `inAwait` |

`Some(x)`, `Ok(x)` and `Err(e)` build the prelude's values, and `Shape::Circle(r)` an enum's variant, so none is a call. `Meters(1.0)` constructs a tuple struct and is a call to its name, which resolves to the struct as a constructor call does. A macro is a call whose target ends in `!`: no Symbol's name holds one, so it resolves to nothing, and what it is given is tokens rather than expressions, so a call written inside its arguments is not read.

`receiverType` is set for `v.m()` where `v` is `self`, a parameter declared with a type, or a `let` declared with one or bound to a struct literal (`User { … }`, `Self { … }`), a tuple struct's constructor or an enum variant (`Shape::Circle(1.0)` and `Shape::Unit` are `Shape`s); for `self.f.m()` where `f` is a field of the struct the file declares; and for `Self::m()`. It names the type as the file binds it (`User`, `models.User`), read through `&`, `&mut`, raw pointers, `dyn` and `impl`, and the smart pointers that deref to what they hold (`Box`, `Rc`, `Arc`, `Pin`, `Cow`, `Lazy`, `LazyLock`). A type parameter, a primitive, a prelude type (`String`, `Vec`, `Option`, `Result`) and a path from `crate`, `self` or `super` give none. A `let` bound to a call carries that call as its `receiverCall`, read through `?`, `.await`, `unwrap()` and `expect()`, so the call's `returns` names the type (§5.3).

A member of a call's result (`User::new(1).save()`) is read through the call's `returns`, so it carries the `receiverCall` and no `importedReceiver`, whichever `use` binds the name the chain starts from.

`localHead` marks a call whose head a binding of the function declares, from where it is visible on: `self`, a parameter, a `let` (a later one shadowing an earlier), a closure's parameter, a `for`'s, an `if let`'s, a `while let`'s or a match arm's pattern. `importedReceiver` marks a member call on a name a `use` binds. `unboundHead` marks a macro whose head no `use` binds, and a call whose head is the prelude's (`Box::new`, `String::from`, `Vec::with_capacity`, `drop`).

`literalArgs` reads strings by value, escaped, raw and byte strings alike, characters by value, and numbers and booleans as written; a macro's argument is read where it is one token. A struct literal (`Options { path: "/users", .. }`) is read into `objectArgs` by each field's name; one with `..base` is not, since the base can hold any field.

`passed` (lang-plugin.md §4.4) lists the paths a call is handed where a closure could be written: an argument (`.map(parse)`, `.map(Self::new)`, `thread::spawn(work)`), an element of an array or a tuple in one, a field of a struct literal, what `&` borrows, `as` casts (`stop as usize`) or a variant holds (`Some(save)`), and what each branch of an `if`, each arm of a `match` and a block give. A member of a value (`self.run`) is a field, since Rust names a method by its type's path, and a macro's arguments are tokens, so neither is one.

### 5.2 Rules

| Rust | Rule |
|---|---|
| `if c {` whose block leaves: `return`, a panicking macro (`panic!`, `unreachable!`, `todo!`, `unimplemented!`), a `break` or `continue` that is labelled or whose loop is outside the block, or a call that never returns (`std::process::exit`, `std::process::abort`, and what the vocabulary registry marks as exiting), one written in the value a `break` of an inner loop carries included | `guard` on `c`; `if let P = v {` on `let P = v` |
| any other `if c {`, an `else if` among them | `branch` on `c` |
| `let P = v else { … };` | `guard` on `let P = v`: its `else` must leave |
| `match v {` | `match` on `v` |
| each arm `P => …`, `P if g => …`, `_ => …`, `_ if g => …` | `case` on `P`, `P if g`, `_`, `_ if g` |
| `panic!("…", x)`, `unreachable!()`, `todo!()`, `unimplemented!()` | `throw`, `what` = what the macro is given, `""` where it is given nothing |
| `v?` | `guard` on `v?`, naming each call of the chain without what it is given: `load(id)?` gives `load(…)?`, and `self.repo.find(id).await?` gives `self.repo.find(…).await?` |
| `assert!(c, "…")`, `assert_eq!(a, b, "…")`, `assert_ne!`, `debug_assert*!` | `guard` on what it asserts: `c`, `a == b`, `a != b`, an operand of `==`, `<`, `&&`, `\|\|` or a range in parentheses. The message is left out, and a macro given nothing gives `""` |
| `return e`, and the value the function's body gives back without one: its tail, or each tail of the `if` branches and `match` arms it ends with | `return`, unless `e` is trivial (names, paths, literals, fields, references, tuples of them, and `Some`, `Ok` or `Err` of one) or a lone call, which the calls record |
| `for p in xs {` | `loop` `for`, header `p in xs` |
| `while c {`, `while let P = v {`, `loop {` | `loop` `while`, header `c`, `let P = v`, none |
| a constant or static without a body | `value` on its value |
| a constant or static holding `HashSet::from([…])`, or `from` of another collection of `std` or `indexmap`, in the closure of a `LazyLock::new`, `LazyCell::new` or `Lazy::new` that does nothing else, or out of one | `value` on each element that runs no code |

A `guard`, a `branch`, a `match` and a `while` loop carry `given` ([ir-schema.md](./ir-schema.md) §8.3) for each name their text reads that a `let` of the body without `mut` binds, found through §5.1's scopes, so a later `let` that shadows an earlier one is the one read: `let ok = a || b; if !ok { return }` is `guard` on `!ok`, given `ok = a || b`. A name a pattern takes out of its value is given the whole of it, the pattern in place of the name (`Some(token) = parse(raw)?` for `token` of `let Some(token) = parse(raw)? else { … }`, `(a, b) = pair(raw)`), once for all the names it binds. A `let` in a condition is read by its value, and a name its pattern binds is its own from there to the end of the chain: `if let Some(n) = next() && n > 5` reads no outer `let n`. A path (`config::is_debug()`) names no local. A `let mut`, a name the pattern binds `mut`, a parameter, a constant, a name in a macro's arguments, and a `let` whose value is an `if`, a `match`, a `loop`, a block or a closure of one, whose rules are the body's already, give none.

A closure's or an `async` block's body runs where it is called or awaited, so a `return` in one does not make its `if` a guard; its calls and rules are the function's, as Go's function literals' are.

`?` leaves the function with the error of what it is written on, as Go's `if err != nil { return err }` does, so it is a `propagate` rule on that expression, and `let user = load(id)?` rewritten as `load(id).unwrap_or_default()` moves `logic`. It makes no `if` around it a guard, since it leaves only on an error. Its rule follows those of what it is written on, at the line the `?` stands on. What a call is given is left out of it, since an argument is no rule anywhere else ([fingerprint.md](./fingerprint.md) §4.6).

When every arm of a `match` names variants of its own (`Shape::Circle(r)`, `Self::Unit`, `None`; an or-pattern, `A | B`, names several), with no guard and no arm that catches all (`_`, a binding), no arm's position decides which arm runs, so the arms are read in variant order, an arm by the first variant it names, each `case` followed by the rules its arm holds, and every rule of the match, those its scrutinee holds among them, is written at the `match`'s line: reordering such arms or breaking a line moves no rule, which fp-extension-impl.md FP-M6 requires. A variant is told by its own name, since a match reads one type: `Self::Circle(0.0)` and `Shape::Circle(_)` name one variant twice, which makes the match's order matter. Any other match's arms stay in source order, each rule at its own line.

### 5.3 Signature

`inputs` are the parameters, less `self`, each named by its pattern (`id`, `(a, b)`, `Path(id)`) and typed as written. `receiver` is how a method takes `self`: `&self`, `&mut self`, `self`, `&'a self`, or its type as written (`self: Box<Self>`). A `mut` in front of it (`mut self`) is left out, since it says only what the body does with a value it owns. `&self` made `&mut self` or `self` changes which callers compile, so it moves `api`. `receiverName` is `self` for such a method. `outputs` is the return type as written, none for `()` or no return type; an `async fn`'s is the type it writes, not the `Future` the call gives. Rust has no exceptions, so `throws` is empty: a panic is a `throw` rule (§5.2), and an error is a `Result` in the output. `async` is true for an `async fn`; `generator` is false. `typeParameters` are written as declared (`T: Clone`, `'a`, `const N: usize`), each `where` predicate after them as `where T: Copy`. A function pointer is written with the names of its parameters (`fn (id: i32) -> bool`), and `positionalTypes` says how it reads without them ([lang-plugin.md](./lang-plugin.md) LP11g).

`returns` names the type a call gives back, read through `Result` and `Option` as `?` and `unwrap()` read it, and through the smart pointers §5.1 lists: `-> Result<User, Error>` gives `User`, `-> Self` in an associated function gives the `impl`'s type. A method that takes `self` and gives back `Self`, `&Self` or `&mut Self`, as a builder's does, gives back its receiver (`self`).

An enum's signature is its variants (fp-extension-impl.md FP-A4): `outputs` lists each as its constructor writes it, `Circle(f64)`, `Rect { w: f64, h: f64 }`, `Unit`, `Red = 1`, sorted by variant name; `typeParameters` are the enum's own; `inputs` and `throws` are empty.

### 5.4 The `fp:` vocabulary

The manifest declares `fp:adt:sum`, `fp:adt:product`, `fp:adt:enum`, `fp:match` and `fp:match:exhaustive` one by one, and owns the prefix `fp:effect`. A Symbol carries one value at most:

| Rust | `extKind` |
|---|---|
| an enum whose variants all hold no data (`enum Color { Red, Green = 2 }`) | `fp:adt:enum` |
| an enum of one variant that holds data (`enum Wrapper { Value(u32) }`) | `fp:adt:product` |
| any other enum, an empty one among them | `fp:adt:sum` |
| an `async fn`, or a function or method whose return type is a `Future` (`impl Future<Output = T>`, `Pin<Box<dyn Future<…> + Send>>`, `BoxFuture<'_, T>`, `IntoFuture`) | `fp:effect:future` |
| a function or method whose return type is a `Stream` (`impl Stream<Item = T>`, `BoxStream<'_, T>`) | `fp:effect:stream` |
| any other function or method whose body is one `match` and nothing else | `fp:match:exhaustive` where the arms, with no guard and no arm that catches all, name every variant of one enum the module declares, and declares no other type of its name (as `Enum::Variant`, or `Self::Variant` in its `impl`, an or-pattern naming several), or of the prelude's `Option` (`Some`, `None`) or `Result` (`Ok`, `Err`); `fp:match` otherwise |

The effect wrapper takes precedence over the match: what a caller sees first is that the call gives back a deferred computation. An enum is kept by the core whatever its kind's drop rules (fp-extension-impl.md FP-A5), so adding a variant moves its api fingerprint, exported or not.

### 5.5 What rust-analyzer adds

Columns, and no type. The LSP enrichment asks a server about a call only where it is written through `this` or `super` ([lsp-enrichment.md](./lsp-enrichment.md) §5), and Rust writes `self.m()`. So `rust-analyzer` gives each declaration's `startColumn` and `endColumn` and resolves no call, and a call the syntax leaves unresolved stays so with it.

`aburi init` writes no language server for Rust, since `rust-analyzer` is installed with the Rust toolchain and not from npm. A project that installs it enables the enrichment with `"lsp": { "enabled": true, "servers": { "rs": { "command": "rust-analyzer" } } }`; `.rs` files are opened under the LSP language id `rust` (lsp-enrichment.md LE29).

## 6. Workspaces

The manifest declares one detector (component-detect.md §3.3), `cargo`, with the marker `Cargo.toml`, which searches the tree and so is asked whatever the root holds (component-detect.md §3.6), and lists the frameworks below as the ones it can record (component-detect.md §6.1):

- With a `[workspace]` table in the root `Cargo.toml`, its `members` patterns name the members, less its `exclude` patterns, each a directory holding a `Cargo.toml`, resolved as the pnpm detector resolves its patterns (component-detect.md §3.1.1). The root is a member too when it declares a `[package]`.
- Without one, every `Cargo.toml` of the tree that declares a `[package]` is a member, the root's among them where it declares one, found by the search the nx detector makes, honouring `.gitignore` as `respectGitignore` says and passing over the directories `config.ignore` names, `target` and `node_modules`. The crates `cargo vendor` writes are packages of the tree like any other until `ignore` names their directory (`vendor/**`), which leaves out their source and the Components they would be. A manifest there that Cargo would refuse, TOML that does not parse or a key of the wrong shape, is no package Cargo would build, and is passed over with a warning naming it and saying why (`broken/Cargo.toml is not TOML that parses, at line 1, column 9: …, so the search for Cargo packages passes over it.`), which `aburi scan` and `aburi init` print and `aburi doctor` lists. One that is there and cannot be read ends detection naming it and the reason, as an unreadable manifest does (component-detect.md §7).

A member is named by its `package.name`, from which component-detect.md §4.1 takes its id. A manifest that declares no `[package]` is no member. It records the frameworks component-detect.md §4.5 maps the packages it depends on to, `[dependencies]` and `[dev-dependencies]` alike, each by the name it is published under (`web = { package = "actix-web" }` is `actix-web`): `axum`, `actix` for `actix-web`, `rocket` and `warp`. A root manifest Cargo would refuse fails the detection, naming the file and, for TOML that does not parse, the line and the column (`Cargo.toml is not TOML that parses, at line 3, column 9: …`), or the key whose value is of the wrong shape: `package`, `lib`, `workspace`, `workspace.package` and the dependency tables that are no table, a `package.name`, `lib.path` or `workspace.package.edition` that is no string, a `package.edition` that is neither a string nor `{ workspace = true }`, and a `workspace.members` or `workspace.exclude` that is no list of strings (`` Cargo.toml: `workspace.members` is not a list of strings ``). One that cannot be read names the file and the reason. Under a declared `[workspace]`, a member's manifest is read as the root's: one Cargo would refuse fails the detection naming it, as Cargo refuses to build the workspace, where the search of a tree without one passes over it.

## 7. Data models and drops

| Declaration | Drop hint |
|---|---|
| A struct or union with fields, and no value or module of its name (§3.1) | `pure DTO`: its methods are Symbols of their own |
| A function or method whose block holds nothing | `empty body` |

A trait and an alias are dropped by the core, as TypeScript's interfaces and aliases are (drop-list.md), and an enum is kept (§5.4). A unit struct holds only methods and the traits it implements, and is kept; an inline module, a function without a body (§3.5) and a constant are kept.

`describeShape` describes a type declaration, one a value of its name leads (§3.1) included: a struct's fields as §3.4 writes them; an enum's variants as its signature writes them, each after the attributes above it; a trait's methods, associated types and constants as declared, a provided method without its body; an alias's type (`= Result<T, Error>`); and the type parameters (`<T: Clone>`) under `<>`.

A type the drop list leaves out keeps no fingerprint that reads its decorators, and what it derives is part of its contract: a struct that no longer derives `Clone` breaks the caller that clones it. So the attributes above a struct or a union with fields, a trait or an alias are members of its shape too, each named by its attribute from `@`: `#[serde(rename_all = "camelCase")]` is the member `@serde`, and each trait of a `derive` is a member `@derive` of its own (`#[derive(Clone)]`), so the order they are listed in says nothing. An enum and a unit struct are kept, and their attributes are on the api axis as decorators.

An attribute only a tool reads is no member, and none of a field's or a variant's text: `doc`, the lint levels (`allow`, `warn`, `deny`, `forbid`, `expect`), and those of `clippy`, `rustfmt` and `rustdoc`.

## 8. Syntax fingerprint

`normalizeAst` describes a function or method by its body and its parameter list, as TypeScript's are; its return type, its attributes and its type parameters are on the api axis. A declaration without a body is described whole. Besides fingerprint.md §7.6–§7.7, Rust's reading is:

- A string is read by its value: a string written with escapes, one written raw (`r#"…"#`) and one continued over a line break are one string when their values are. A byte string and a C string keep their prefix, since each is another type.
- A number is read in canonical form: case and `_` separators aside, its suffix kept.
- Parentheses that group nothing are left out: around a whole expression in a slot that takes any (an argument, a `let`'s value, a statement, a `return`, an arm's value, a condition, a scrutinee), and around an operand whose operator binds tighter, or as tightly on the left (`(a * b) + c`, `(a - b) - c`). Parentheses that regroup (`(a + b) * c`), that hold a cast, that a comparison's operand needs, or that keep a struct literal off a block (`if x == (P { a: 1 }) {`) stay.
- `,` and brackets are formatting, so a trailing comma and a line break are one: the comma before a list's closing bracket, ending a `where` clause, and ending a match arm whose value is a block or which is the last arm is left out. The comma of a one-element tuple, `(a,)` or `(T,)`, is kept, since it makes the tuple. `;` is not formatting: it alone tells a block that gives back its last expression from one that gives back `()`.

## 9. Limitations

- A macro's arguments are tokens: a call written inside `println!`, `vec!` or `assert!` is not recorded, and a macro's expansion is not read.
- An `impl` in another file than its type's declaration declares methods a call through a value of the type does not reach, since a type's members are read in its own file; the methods are Symbols all the same.
- A trait's provided method called on an implementer that does not override it (`circle.describe()` where only `Shape` defines `describe`) resolves to nothing.
- A type the file does not declare is not read for a field: `self.f.m()` carries a `receiverType` only where `self`'s struct is declared in the file making the call.
- A glob `use` binds the names its module declares, which the plugin cannot see: a call through one resolves only where the core finds the name in the file's own scope, as `use super::*;` in a `mod tests { … }` does, and not where the module is another file's.
- The upper-case naming every crate follows is what tells a unit variant or a constant (`None`, `MAX`) from a binding in a pattern, and a tuple struct's or a variant's constructor from a function's call.
- `#[cfg(test)] mod checks;` marks no Symbol of the file it names, which is read on its own: such a file is test code where `testFiles` matches it or it opens with `#![cfg(test)]`.
- Apart from `test` (§3.6), `cfg` attributes are not evaluated: an item declared twice for two platforms is one Symbol whose declarations fold (§3.1), and `#[path = "…"]` on a `mod` is not followed.

## 10. Verifiable properties

The suites under `packages/lang-rust/test` pin each row.

| ID | Input | Expected |
|---|---|---|
| RS1 | each row of §3.1's table, an inline module's items and `impl`, an `impl` whose type a path from `crate`, `self` or `super` writes, blanket `impl`s of two traits, a nested function, a `macro_rules!` definition, an inherent and a trait method of one name, a function beside a type or a module of its name in either order, and a method and a module a raw identifier names | the `kind`, qualified name and `derivedBy` it gives; nested items and macros are no Symbols; the two methods are one Symbol carrying `rust:declaration-merged`, as are the function and the type or module, led by the function, with the other's `merged-kind` and the widest visibility |
| RS2 | each visibility modifier, a trait's methods and a trait `impl`'s | `public`, `internal` and `private` as §3.2 gives |
| RS3 | §3.3's attributes | the decorators §3.3 gives, and a range starting at the first attribute |
| RS4 | structs with named and positional fields, ones with attributes and a visibility among them, traits implemented for a struct and an enum, and a trait's supertraits | §3.4's `fields` and `interfaces` |
| RS5 | §3.5's values and bodiless declarations | the body, `value` rule, `valueType`, `valueCall` and `derivedBy` §3.5 gives |
| RS6 | §4.1's `use` forms, `self` and `self as m` in a group among them, `mod` and `extern crate` declarations, paths from `crate`, `super`, `::` and a crate's name beside names the file binds and a primitive's, and `use` inside an inline module and a function | the edges §4.1 gives |
| RS7 | the resolver over `crate`, `self`, `super`, `::`, workspace crates, the toolchain's crates, a bare path under Rust 2015 and 2021 and an inherited edition, a custom `lib.path`, single-file and directory binaries, tests and examples, files named like a root away from a root's place, a nested package and a one-letter one beside a root package; a gitignored package with `respectGitignore` on and off; manifests Cargo would refuse | the paths §4.2 gives, and a warning for each refused manifest |
| RS8 | §5.1's call shapes, constructors, receivers, flags and arguments, and a member of a call's result whose chain starts from an imported name | the targets and fields §5.1 gives; a value's constructor records no call; the member carries the `receiverCall` and no `importedReceiver` |
| RS8a | each place §5.1 reads `passed` in; a field, a parameter, a call's result, a macro's argument and a literal; and through the scan, an imported function, an associated one, one the file declares and a tuple struct's constructor | the paths, in the order written; none for the rest; and a call edge to each function, none to the struct |
| RS9a | `if !ok` below `let ok = a \|\| b`, below `let mut ok`, a `let` that shadows another, a pattern, a parameter, and a `let` holding an `if`, a `match` or a block; `if let Some(ok) = next() && ok` and `if ok::ready()` below `let ok = a` | the `given` §5.2 says, and none for the rest |
| RS9 | §5.2's statements, `?` on a call, a method chain, an `.await`, a macro and a value, and in a chain laid out over lines, assertions whose operands hold a comparison, a range, type arguments and a message, guards through each exit, a closure's `return`, guarded catch-alls, and matches whose arms may and may not run in any order, one with an or-pattern and one whose scrutinee holds rules among them | the rules §5.2 gives, in variant order at the match's line where §5.2 says |
| RS10 | §5.3's parameter forms and receivers, return types, type parameters, `where` clauses and receivers given back, and enums' variants | the signature and `returns` §5.3 gives |
| RS11 | §5.4's enums and functions, an `async fn` whose body is a match, matches that leave a variant out, guard an arm or catch all, and matches over an enum a `use` brings in, one of two enums of one name, and one beside a function of its name | the `extKind` §5.4 gives, every value declared by the manifest |
| RS12 | calls across a crate's modules through `use`, `self as m`, `mod`, an inline module, `crate::`, `self::` and `super::` paths two inline modules in, a crate root's `pub use` of a name and of a glob, `use super::*` in an inline module, and a raw identifier's function and module; in a Rust 2015 crate; through `self`, a field, a parameter, a constructed local, a call's result, `Self::`; on an enum's value; through `dyn Trait` to its implementer; between two workspace packages | each resolves to the declaration; a name a glob brings from another file resolves to nothing |
| RS13 | calls into the standard library and a registry dependency, one a module of the crate shares its name with among them | `external` |
| RS14 | §6's workspaces through `detectManagers` and `detectComponents`, and manifests with renamed dependencies, `exclude`, a virtual root, one that does not parse, each key of the wrong shape, a member's Cargo would refuse under a declared workspace, a root one that cannot be read, and a gitignored package with `respectGitignore` on and off | the members, names, ids, frameworks, warnings and failures §6 gives |
| RS15 | §7's declarations, with attributes on a type, a field and a variant, those a tool reads among them | the drop hint and shape §7 gives |
| RS16 | fingerprint.md §7.7.1's rows in Rust, and §8's | syntax unchanged or changed as each says |
| RS17 | a formatter's rewrite, rustfmt's vertical layout of a guard, a scrutinee, match arms, an attribute and a `where` clause, a comment reworded, a variant added to a private enum, a match arm added, two unordered arms swapped, two arms naming one variant two ways swapped, a one-element tuple made its element, a match made exhaustive, an `fn` made `async`, a guard's condition, a `?` taken out, an argument of a call before a `?`, a method, an associated function and a field renamed that calls before a `?` read, a function deleted as another holding the same `?` is written, a receiver, a trait taken out of a `derive`, a field's attribute, a parameter retyped and a struct field added | no change; then the axes each moves, as fingerprint.md §3–§6 and fp-extension-impl.md §8 assign them |
| RS18 | the manifest, the vendored grammar, a checkout without it, `releaseTree`, a git-ignored `target/` beside a `src/target/mod.rs`, and a parse error | `languageId` `rs`, `grammarRevision` the installed `@vscode/tree-sitter-wasm`, the grammar copied byte for byte with its NOTICE, a load error naming the build, a freed tree, the module read and Cargo's output not, and a recoverable error at its line |
| RS19 | §3.6's attributes, on an item, a module, an `impl` and a file, `cfg` predicates that need no test build, and a name declared for the tests and for the rest | `testCode` where §3.6 gives it, and on no other Symbol |
