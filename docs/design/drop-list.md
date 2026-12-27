# Drop List Standard Set

The core convention behind Aburi's differentiating extraction strategy of "stripping decoration".
Defines which files, symbols, and nodes are removed from the IR, and when the fact of removal is retained as `dropped: true`.

See: [`ir-schema.md`](./ir-schema.md) §5.6 (dropped convention) / §8.2 (Rule extraction convention)
Extension mechanism: [`extension-vocab.md`](./extension-vocab.md) (for plugins that add drop rules)

---

## 1. Purpose

Identify and remove decorative, ceremonial, and self-evident structure so that the extraction pipeline keeps only meaningful logic.
A low-noise IR means:

- diff reports show only the semantic changes, increasing review focus
- fewer tokens when an AI consumer reads the IR
- stable fingerprints (adding decoration does not flood the diff)

drop means "removed from view", not "discarded". For transparency, symbol-level drops remain in the IR as `dropped: true`.

## 2. The four drop tiers

| Tier | Granularity | Treatment in the IR |
|---|---|---|
| A. File-level skip | Entire file | Never appears in symbols/dependencies (also excluded from stats.totalFiles) |
| B. Symbol-level drop | Single Symbol | Retained with `dropped: true` + `dropReason`; the `api`, `logic` and `syntax` fingerprints are all zeros, and a data model keeps its members (§4.5) |
| C. Node-level filter | call / trivial return inside a Symbol | Individually excluded from calls, effects and rules; the Symbol itself remains. Decorators are never filtered (§5.6) |
| D. Config/Plugin extension | Layered on top of all of A/B/C | Follows the evaluation order in §7 |

## 3. Category A: File-level skip

Excludes an entire file from extraction. The file is not even AST-parsed.

**Symlinks are not followed, to a file or to a directory.** Git stores a link as one entry and never looks behind it, and the walk goes no further: a link is never a candidate for extraction, and nothing under a linked directory is reached through it. Followed, a link gives a file one Symbol id per path reaching it (`shared -> src` lists every file twice) and brings in files from outside the workspace under a workspace path, and a cyclic link is expanded once. Component detection's language census and its nx project search make the same decision, so neither finds anything only a link reaches; its resolution of declared package patterns follows links, as pnpm does, so a package declared through a link is a Component that owns no scanned file ([`component-detect.md` §3.1.1](./component-detect.md)).

**A name that starts with a dot excludes nothing by itself.** Git tracks a dot directory like any other, and source lives in them: a GitHub Action under `.github/actions/<name>/src`, Storybook's configuration in `.storybook`, a VitePress theme in `docs/.vitepress`. So a leading dot alone keeps no directory out, and a dot file is a candidate like any other. What must stay out is git's own store (below) and what §3.1 names — Yarn's files and VitePress's cache, beside the framework caches — and what else such a directory holds is decided by `.gitignore`, as everywhere else in the tree (§10.7). The globs read a leading dot as an ordinary character: `*` and `**` in a core pattern, in `config.ignore[]` or in a language plugin's drop list match `.vitepress` as they match `src`, so `docs/**` leaves out `docs/.vitepress/` too. Component detection's language census and its nx project search walk dot directories as well; its resolution of declared package patterns reads them as pnpm and npm do, where a wildcard does not match a leading dot and a pattern that spells one reaches it ([`component-detect.md` §3.1.1](./component-detect.md)).

**Git's own store is never listed, and another checkout is not walked.** Every walk drops a `.git` from the listing of the directory that holds it, whatever the globs spell, so nothing in a repository's store is a candidate. A directory below the workspace root that holds a `.git` git reads as a repository is another checkout, and the walk lists nothing in it: git lists such a directory as one entry, never its files as the outer checkout's. The test is git's own. A `.git` directory is a repository when its `HEAD` names a ref (`ref: refs/…`, or a link into `refs/`) or a commit (an object id), and the directory it shares objects from — itself, or the one its `commondir` names in a linked worktree's git directory — holds `objects/` and `refs/`. A `.git` file is one when it opens with `gitdir: ` and names such a directory, read from the file's own directory when relative: the pointer a linked worktree or a submodule keeps in its place. A linked worktree kept in the main checkout (`.worktrees/feat`, `.claude/worktrees/feat`), a nested repository, a populated submodule and the base worktree `aburi diff` creates under an in-repository `TMPDIR` are each scanned from their own root, never as part of the checkout around them (§10.8). A `.git` git reads as no repository marks nothing, and its directory is walked, as git lists its files as the outer checkout's: a file that is not such a pointer, a pointer to a git directory that is gone, as a pruned worktree's or a copied submodule's is, and a `.git` directory that is empty or lacks one of the three. A `.git` the walk cannot read, or a git directory it cannot read, ends the run as a directory it cannot list does, naming the directory that holds the `.git` and saying it was the `.git` that could not be read. Git reads such a store as no repository and lists the files beside it as the outer checkout's. The walk does not follow it there: a store this process may not read is most likely another user's checkout, and walking it would put that checkout's files in this one's IR with nothing said. Component detection's language census and its nx project search pass over another checkout too; its resolution of declared package patterns walks into one, as pnpm and npm do, and drops only the `.git` ([`component-detect.md` §8](./component-detect.md)).

**A directory the walk cannot list ends the run**, naming it, at exit `1` — the code a file the scan cannot open ends it with ([`cli-spec.md`](./cli-spec.md) §5.4), and by the same predicate. A directory gone by the time the walk reaches it (`ENOENT`, or `ENOTDIR` when a file replaced it) is passed over, as a vanished file is; any other failure ends the run. A permission (`EACCES`, or `EPERM` where Windows denies one), an exhausted descriptor table or failing storage is a property of the machine: passed over, it would leave every file under the directory out of `symbols`, `stats.totalFiles` and `stats.skippedFiles` alike, and the same commit would give a smaller Document on another day and still exit `0`. So is an entry that vanishes while its directory is listed, on a filesystem that reports no entry types: the listing fails with the entry's `ENOENT`, and passing it over would lose the entry's siblings with it. `ELOOP` from a listing ends the run too: the walk lists no link, so only the machine can cause it. When several directories fail, the first in path order, by code unit, is the one named. A directory the walk never lists cannot fail to be listed: one a core pattern or `config.ignore[]` drops, a `.git`, and any directory inside another checkout. A dot directory is not one of them: a container's `.pgdata/` is listed like any other. Nor is a directory only a language plugin's patterns name, since other languages' files in it are scanned (§3.2). One that `.gitignore` excludes is not listed either while `.gitignore` is respected (§3.3), so a data volume a container left in the checkout, owned by another user, ends no run once a rule names it, and the error for any other directory suggests excluding it there. A rule has to exclude the directory itself or one above it: `data/pg/*` excludes what is in `data/pg` and not `data/pg`, so failing to list `data/pg` still ends the run, as it must, because a later `!` rule could re-include a file in it. With `respectGitignore` off its files are scanned, and failing to list it ends the run like any other. Component detection's language census and its nx project search decide the same way; its resolution of declared package patterns never reads `.gitignore`, and a link it cannot resolve ends the run as a directory it cannot list does ([`component-detect.md` §8](./component-detect.md)).

### 3.1 Core standard patterns

| Pattern | Reason |
|---|---|
| `**/node_modules/**` | Dependency libraries |
| `**/.yarn/**` `**/.pnp.cjs` `**/.pnp.loader.mjs` | Yarn's own files: the release, plugins and editor SDKs its recommended `.gitignore` keeps committed, and the Plug'n'Play loader it generates |
| `**/dist/**` | Build artifacts, committed where the package is run from its repository, as a JavaScript GitHub Action is |
| `**/.next/**` `**/.nuxt/**` `**/.svelte-kit/**` `**/.output/**` | Framework build caches |
| `**/.vitepress/cache/**` | VitePress's dependency cache: generated JavaScript that `vitepress init` leaves out of `.gitignore` |
| `**/__snapshots__/**` `**/*.snap` | Test snapshots |
| `**/*.d.ts` `**/*.d.mts` `**/*.d.cts` | TS type declaration files (no implementation) |
| `**/*.generated.*` `**/*.gen.*` `**/*.g.ts` | Auto-generated |
| `**/*.min.js` `**/*.bundle.js` | minified/bundled |
| `**/__pycache__/**` `**/*.pyc` | Python caches |
| `**/.venv/**` `**/venv/**` `**/site-packages/**` | Python virtual environments |
| `**/Cargo.lock` | Rust |
| `**/go.sum` | Go |

No pattern names `build/`, `out/`, `target/`, `coverage/` or `vendor/`: source lives in directories of those names, and `.gitignore` keeps out the ones a tool writes (§10.7).

The generated-file patterns go by name. A generated file whose name does not say so — a committed registry that opens with `// This file is autogenerated by scripts/build-registry.mts` — is scanned like any other, and its opening comment marks its Symbols instead ([`ir-schema.md`](./ir-schema.md) §5.9): its calls are counted apart and its changes reported on one line, and nothing it holds leaves the Document.

### 3.2 Additions by language plugins

Each language plugin may add skip patterns specific to its own language (`fileDropPatterns`, [`lang-plugin.md`](./lang-plugin.md) §4.1). They drop only the files the plugin claims, the files of its extensions: Go's `**/_*/**` leaves out `src/_internal/util.go` and keeps `src/_internal/util.ts`, `__tests__/`, Next.js's `app/_components/` and Python's `_private/` packages, which hold no Go file. A pattern names a file or a directory above it, as a core pattern does, and a leading dot is an ordinary character to it. They do not prune the walk: a directory they name is still listed for the other languages' files, so one that cannot be listed ends the run (§3), and component detection's language census leaves out the same files. A file they drop is no candidate, as a core pattern's is: it is in neither `stats.totalFiles` nor `stats.skippedFiles`. Examples:

- `lang-typescript`: `**/*.d.ts`, `**/*.config.{js,ts,mjs,cjs}` (optional)
- `lang-python`: `**/*_pb2.py`, `**/*_pb2_grpc.py`, the modules protoc generates (`__pycache__/` and `.venv/` are Category A's, and `.pyi` stubs are no file the plugin claims)
- `lang-go`: `**/testdata/**`, `**/vendor/**`, `**/_*.go`, `**/.*.go`, `**/_*/**`, `**/.*/**` — the files the go tool itself passes over

### 3.3 .gitignore integration

`.gitignore` is respected by default (turned off by `config.respectGitignore: false` or `--no-respect-gitignore`, and back on for one run by `--respect-gitignore`).

Files ignored by git are therefore skipped automatically without listing `dist/` etc. explicitly.

It is decided the way git decides it, which is not the same as adding its lines to the Category A glob list. Git's rules pull in opposite directions — a later `!rule` re-includes a file, and *nothing* re-includes a file under a directory that was excluded outright, because git never descends into it — and a glob list can express neither. So each file is compiled into its own matcher, and a path is asked about the chain of them above it. A directory they exclude is not listed, as git does not list it: `node_modules/`, a `target/` of a hundred thousand files and a data volume cost the walk nothing, and one that cannot be listed ends no run (§3). Every candidate the walk does find is asked about too. Each matcher is asked about the candidate alone: whether a directory above it is excluded is decided first, across every file at once, so a deeper file that re-includes a directory (`third_party/.gitignore` holding `!ourlib/` under a root `third_party/*`) brings back the files in it.

The matcher is a port of git's wildmatch, not a library's reading of the documentation: which lines are rules (a leading byte-order mark, one CR before each newline and unescaped trailing spaces are dropped, a NUL ends a rule, and a lone `!` is a rule that matches nothing), what each is matched against, and the glob itself (`**`, POSIX classes such as `[[:digit:]]`, `\?`, a `]` as a bracket's first member, reversed ranges) follow git's `dir.c` and `wildmatch.c`. No local git is consulted, so where git's answer has changed between releases, the current one is followed. Matching is on bytes, as git's is, so `?` takes one byte of a UTF-8 name rather than one character. A rule git reads but can never match, such as one with an unterminated bracket, matches nothing here too and is not an error. One search git makes is cut short: once what follows a `**/` has failed in a way no deeper directory can mend, no deeper directory is tried. That changes what a rule costs, never its answer; git's own time grows exponentially with the number of `**/` in a rule. Beyond that, the port is git's matcher apart from the differences the rest of this section lists: case, tracked files, the rule files outside the tree, rules over 4,096 bytes, and rule files of 100 MiB or more.

**The Category A globs are outside a negation's reach.** The core patterns and `config.ignore[]` (§3.4) prune the walk, language-plugin drop patterns leave out their language's files from it, and no `!` line in `.gitignore` brings back a file any of them excluded — those are not gitignore rules and the matcher never sees the candidate.

Matching is case-sensitive, whatever the filesystem is. Git folds case only where `core.ignoreCase` says so, so no single answer agrees with git on every platform; folding would drop a file git keeps wherever git is case-sensitive, which is the failure this mechanism exists to prevent. Reading `core.ignoreCase` would settle it and is refused for a different reason — it would make the Document depend on the machine's git configuration.

One thing "the way git decides it" does not cover: git applies `.gitignore` to untracked files only, so a tracked file matching a rule is not ignored. There is no index here, so such a file is excluded.

**Every directory's file, not just the root's.** Git consults a `.gitignore` in each directory from the repository root down to the file's own, and a deeper file's rules override a shallower one's — `packages/app/.gitignore` holding `fixtures/` is the ordinary way to say a package's fixtures are not source. Precedence is per directory rather than per line: two files that disagree about one path are decided by which is deeper, whichever direction each points. A nested file's patterns are relative to its own directory, so `/local.ts` in `packages/app` anchors to `packages/app/local.ts`.

The directory rule above still holds across files: nothing re-includes a file under a directory that was excluded, so a root `gen/` cannot be undone by `gen/.gitignore` holding `!keep.ts`. A root `gen/*` can, because it never excluded the directory.

**Not read**, and not by accident: `$GIT_DIR/info/exclude` and `core.excludesFile`. Both live outside the tree and are per-machine, so honouring them would make the Document depend on who ran the scan — the determinism [`ir-schema.md`](./ir-schema.md) §1 exists to defend. A `.gitignore` is committed, so every clone answers the same. `.git/.gitignore` is not a rule file to git and is not one here.

A rule file is opened by descending to it, as git finds it, so one in a directory the walk does not list is never opened: a directory the Category A globs dropped, one an outer `.gitignore` excluded, and `.git` itself. An unusable one (below) ends the run where the scan asks about a file it governs: one with an extension of a language Aburi knows, its plugin loaded or not, a `package.json`, or a manifest a detector searches for. Where there is none, it excludes no directory and the run goes on, since its rules decide nothing the Document holds. A directory below it that cannot be listed ends the run on the rule file too, not on the directory: the file may exclude the directory already.

A rule longer than 4,096 bytes is refused with the file and the line named. That is a determinism rule, not a style one: each `*` can take the matcher one call deeper, where the stack runs out depends on the machine and the runtime, and without a fixed cap the same `.gitignore` would scan on one machine and fail on another. No real pattern reaches it — a gitignore rule is a path glob, and 4096 is `PATH_MAX` on the platform that allows the longest one.

A `.gitignore` of 100 MiB or more is refused too, before it is read, with the file named. Git skips such a file with a warning and reads no rules from it. Carrying on without a word would scan whatever the file excludes, so the run ends here instead.

A `.gitignore` that is not a regular file is no patterns, which is git's answer too: a **directory** of that name, and a **symlink** — git refuses to follow one, resolvable or not. Anything else that is not a regular file is treated the same, rather than blocking forever on a FIFO as git does.

### 3.4 Config additions

Glob patterns from `config.ignore[]` are added to Category A.

## 4. Category B: Symbol-level drop

The Symbol itself remains in the IR but is marked `dropped: true` + `dropReason`, and its `api`, `logic` and `syntax` fingerprints are all zeros.
Excluded from the Markdown projection; shown only via `aburi explain <symbol>`. A data model keeps its members as its shape (§4.5), which the diff compares.

### 4.1 Standard patterns

| Pattern | dropReason | Decided by |
|---|---|---|
| class with only field declarations, no methods or static blocks, no boundary decorator | `"pure DTO"` | the language plugin |
| interface declaration, unless its `extKind` lies under `fp:adt:` | `"interface (data model)"` | the core |
| type alias declaration, unless its `extKind` lies under `fp:adt:` | `"type alias"` | the core |
| empty function/method (no body, or a body of `{}` beside no parameter default that holds a call or a rule), unless it is declared without one: an abstract member or a declaration under `declare` (`derivedBy` carrying `abstract-declaration` or `ambient-declaration`) | `"empty body"` | the core (no body); the language plugin (`{}`) |
| empty constructor (a body of `{}`, as a method's) that is public and takes no parameter, of a class that extends no other | `"empty body"` | the language plugin |
| re-export only (`export { X } from './y'`) | `"re-export"` | the core |
| single-literal class (only `static` / `readonly` constant fields) | `"pure constants"` | the language plugin |
| a type declared over another that is no struct and no interface (Go's `type Status int`) | `"defined type"` | the language plugin |

The core's rules are asked first. Then each framework plugin's `symbolDropHint` is asked (§6.3), and then the language plugin's, and the first answer is the drop. A row the language plugin decides is its whole answer, not an addition to a core rule: a language plugin that returns no hint for a class drops no class as a `pure DTO` or `pure constants`. The rules §4.2 gives are `@aburi/lang-typescript`'s.

An empty constructor does what a class without one does, so it is dropped as the empty method beside it is: the Angular CLI writes `constructor() { }` and `ngOnInit(): void { }` in every component. Three kinds say something with no body, and are kept: dropped, each would hash to the fixed fingerprint and no change to it would be reported.

- One that declares a parameter, itself or in an overload: every `new C(…)` is checked against it, and a parameter property (`constructor(public x: number) {}`) declares a field.
- A `private` or `protected` one, which says who may construct the class.
- One of a class that extends another. It stands in for the constructor the class would inherit: `def __init__(self): pass` in a Python subclass keeps `Base.__init__` from running. Python's `object`, which every class extends, is no such base, nor is a `metaclass=`.

A constant's literal is a string, a template, a regular expression, a boolean, `null`, `undefined`, or a number, a signed one (`-1`, `+1.5`, `-10n`) included.

### 4.2 Determining "pure DTO"

A class is a `pure DTO` when all of the following hold:

- The body has no methods, constructors included (even one that only declares parameter properties, such as `constructor(public x: number) {}`), and no `static { … }` block
- It has no boundary decorator (one that a framework plugin judged `boundary: true`)
- The body declares at least one field, and every other member is an index signature or a comment

A class a binding holds (`export const Point = class { x = 0; y = 0 }`) is a class here, as the same class declared is ([`lang-plugin.md`](./lang-plugin.md) LP7h).

A static block is behaviour, more plainly than a method: it runs, unconditionally, when the class is defined. Its calls are walked on the class (`lang-plugin.md` LP20a), the only Symbol that carries them, so dropping a class of fields and a static block as a DTO would take the block's calls and effects with it. Getters, setters and constructors are methods here, and so are a method signature and an abstract method, which declare behaviour without a body.

An index signature (`[key: string]: unknown`) is part of the shape, so it leaves a class of fields a DTO. A `//` or `/* */` comment is not a member at all and changes neither hint: a class of `static readonly` literals with a doc comment on each is still `pure constants`. An index signature is not a constant, so beside one that class is a `pure DTO`.

A field that holds a function *the plugin recognises as one*, as its value or handed directly to the call that is its value, is a method for this rule (`create = (d) => { … }`, `create = function (d) { … }`, `pages = function* () { … }`, `handle = withAuth(() => { … })`). It declares behaviour, not a shape, and a class written entirely that way is not a data model. The question is the field's value, not whether the member became a Symbol: a member the plugin could not name — a computed name, say — is still not data.

The recognised set is the language plugin's, and it is narrower than "holds a function": a function handed directly to a call the field holds is in it ([`lang-plugin.md`](./lang-plugin.md) LP20f1), and a function deeper in the value (`handle = withAuth(withLogging(() => …))`) reads as data here. A class of nothing else is dropped, and the calls the owner was carrying for it go with it, which is a loss rather than a filter. Widening the set is one decision for the plugin and not three, since nearly the same predicate decides whether the member gets a Symbol at all. The one difference is the plugin's list of calls that run or schedule the function they are handed (LP7c3): `timer = setInterval(() => …)` and `doubled = xs.map((x) => …)` make no member, the callback staying on the class, and they still keep the class here. A class whose construction runs or schedules code is not a data model, and dropping one would take the very calls the list keeps on it.

Holding such a function, as the value or handed directly to the call that is the value, is the only way a field's value keeps the class. Any other initializer, a call handed no function included (`seed = makeSeed()`, `static rows = db.load()`), leaves the member a field declaration, although it runs on construction or definition and is walked on the class: a class of such fields is a DTO, and those calls go with it, the same loss as the nested wrapper's.

A decorator on a field changes nothing. The boundary bullet reads the class's own decorators, which a framework plugin judges, so a class of fields such as `@IsString() name: string` is a `pure DTO` like the same fields undecorated.

### 4.3 Why "interface (data model)" is dropped

An interface is a declaration expressing a data shape; it has no control flow and no effects. For Aburi's primary use case (logic diff review), its details need not be kept in the IR.

The existence of the interface itself remains discoverable: a dropped Symbol stays in the IR, and so do its members, as its shape (§4.5): a field made optional is a contract change a reviewer has to see, though it is not logic. So does what its name means to the call resolver, which binds a receiver declared with it and reads the classes that name it in `implements` as what a call through it runs ([`call-resolution.md`](./call-resolution.md) §4.7.2).

### 4.4 Plugin additions

Language/framework plugins may add to Category B:

- `lang-typescript`: enum (?) — whether enum is treated as a data model depends on usage; make it configurable
- `lang-go`: a struct with fields is a `pure DTO`, and any other defined type a `defined type`: Go declares a type's methods apart from it, each a Symbol of its own. A struct without fields only holds methods, and is kept ([`lang-go.md`](./lang-go.md) §7)
- `lang-rust`: a struct or a union with fields is a `pure DTO`: its `impl` blocks declare its methods, each a Symbol of its own. A unit struct only holds methods and the traits it implements, and is kept; an enum is kept as an algebraic data type ([`lang-rust.md`](./lang-rust.md) §7)
- `framework-nestjs`: a class with only `@Module` and no body is NOT dropped (it carries a boundary, so it is outside Category B)
- `framework-nestjs`: a method with only `@Cron` / `@Interval` / `@Timeout` traced to `@nestjs/schedule`, or `@OnEvent` traced to `@nestjs/event-emitter`, and an empty body is NOT dropped: NestJS calls it, so the decorator is a boundary

### 4.5 The shape a data model keeps

A dropped interface, type alias or class of fields still declares a contract: what a caller hands over and what it gets back. So the language plugin describes the declaration of a dropped Symbol as a list of members, `Symbol.shape` ([`ir-schema.md`](./ir-schema.md) §5.10), and the core hashes the list as a fourth fingerprint, `fingerprint.shape` ([`fingerprint.md`](./fingerprint.md) §6.1). The diff compares it, and the report lists what changed in it under Type changes ([`markdown-projection.md`](./markdown-projection.md) §6.2). Nothing else about the drop changes: `rules`, `effects` and `calls` stay empty, the other three fingerprints stay zero, and the Symbol stays out of matching stages 3 and 4 ([`diff-algorithm.md`](./diff-algorithm.md) §3.6).

A member is a `name`, which pairs it with its counterpart in the other revision, and a `text`, the member as the declaration writes it, in the plugin's canonical spelling: the one a signature's types are recorded in, so quotes, a trailing `;` or `,`, comments and line breaks are not part of it. The core collapses whitespace in both, normalizes them to NFC and sorts the members by (`name`, `text`), so the order the source lists them in changes nothing. It asks the plugin's `describeShape` ([`lang-plugin.md`](./lang-plugin.md) §4.6a) for every Symbol, after the drop is decided. The plugin answers null for one none of whose declarations is a data shape, such as a re-export, an empty function or a function, and a plugin without `describeShape` leaves every Symbol without a shape.

`@aburi/lang-typescript` describes three declarations:

| Declaration | Its members, as `name` → `text` |
|---|---|
| interface | Each member of its body: a property or method signature, a getter or a setter, under its name (`amount` → `amount?: number`); an index signature under `[]`, a call signature under `()` and a construct signature under `new()`. Each type it extends under `extends` (`extends` → `extends Base<T>`), and its type parameters under `<>` (`<>` → `<T extends Row>`) |
| type alias | For a union, each constituent under its own text (`"void"` → `\| "void"`); for an object type, its members, named as an interface's; for an intersection, the members of each object type in it and every other constituent under `&` (`&` → `& Base`); for any other value, the whole value under `=` (`=` → `= (a: string) => void`). Its type parameters under `<>` |
| class that is data (`pure DTO` or `pure constants`, §4.1) | Each field and index signature, its decorators, modifiers, `?` or `!` and initializer included (`amount` → `@IsInt() amount!: number`); the class's own decorators under `@`, its superclass under `extends`, each type it implements under `implements` and its type parameters under `<>` |

Every declaration of a merged entity is read ([`lang-plugin.md`](./lang-plugin.md) §4.3.1), so an interface reopened lists its members beside those of the first declaration. A namespace or a class of behaviour merged with an interface leads the entity and keeps it, and the interface's members are still described, as the kept Symbol's shape ([`ir-schema.md`](./ir-schema.md) §5.10): `interface Invoice` beside `namespace Invoice { export function empty(): Invoice … }` is a contract and its companion, and a field of it made optional is reported as for an interface alone. The namespace and the class add no members of their own: a namespace's statements and a class's methods are Symbols of their own. A class that declares behaviour is not described even when a framework hint drops it (§6.3): what it holds is code, not a shape. A string key is named by what it holds and written as the canonical text spells it, so `"amount": number` and `amount: number` are one member; a computed key is named by its canonical text in brackets.

## 5. Category C: Node-level filter

The Symbol itself remains; specific nodes inside it are excluded from effects/calls/rules.

### 5.1 Dropping calls (call_expression)

| callee pattern | Reason |
|---|---|
| `console.{log,info,warn,error,debug,trace,table,dir,group,groupEnd}` | Logging |
| `process.stdout.write` / `process.stderr.write` | Standard output |
| `print` / `println` / `eprintln` (per language) | Language-standard logging |
| `panic` (Rust's panic is handled by a plugin) | (not included in this set) |

These appear in neither effects nor calls. A function handed to a call by its name is a call of it ([`call-resolution.md`](./call-resolution.md) §6.1), so a prefix that drops the call drops the name: `p.catch(console.error)` records no more than `p.catch((e) => console.error(e))` does.

### 5.2 Plugin additions

An effect plugin may add the loggers it recognizes to Category C, by callee prefix (`dropCallees`) or call by call (`dropsCall`, [`effect-plugin.md`](./effect-plugin.md) §7). A prefix names a spelling; `dropsCall` reads what the receiver is, so it drops a logger by the type it is declared with, the call that made it or the module it is imported from, whatever it is called. The first-party ones:
- `effects-pino`: `pino(…)`, the loggers it and `logger.child(…)` make, in the file or imported from another module, and `nestjs-pino`'s `PinoLogger`
- `effects-winston`: `winston.createLogger(…)` and the loggers it makes, the default logger, formats and transports
- `effects-otel`: `trace.getTracer(…)`, the spans a tracer starts (`span.setAttribute`, `span.end`), `metrics.getMeter(…)` and its instruments (`counter.add`), `context` and `propagation`

If these plugins are enabled in the config, the corresponding calls are excluded from extraction.
If not enabled, they remain as ordinary calls (i.e. an in-house logger keeps appearing in `calls[]` unless something is done).

### 5.3 Dropping trivial returns

A `return` statement is **not turned into a rule** when its returned expression is any of the following:

| AST shape | Example |
|---|---|
| string/number/boolean/null/undefined literal | `return 1` / `return 'x'` / `return true` |
| identifier | `return x` |
| `this`, `super` or a member chain (arbitrary depth) | `return this.value` / `return obj.a.b.c` |
| bracket access with a trivial object and a trivial index | `return items[0]` / `return map[key]` |
| unary or update operator + trivial expression | `return !x` / `return -count` |
| `void` expression | `return void 0` |

**Non-trivial returns** (included as rules):
- binary/logical operations (`return a + b`, `return x > 0`, `return a && b`)
- ternary operations (`return x ? a : b`)
- **contains** a function call combined with other expressions (`return foo() + 1`, `return [...foo(), 1]`)
- object/array literals containing spread/dynamic computation (`return { ...x, status: 'ok' }`)
- template literals with interpolation (`` return `hello ${name}` ``)
- new expressions composed with something else (`return new Foo() ?? bar`)
- bracket access with a non-trivial index (`return cache[computeKey(k)]`, `return LABELS[await count()]`) — a type-level wrapper around the index is read through, so `return obj[key as keyof T]` stays trivial (§5.5)

An arrow that is a Symbol's walk root has its expression body read as its returned value, so it goes through the same determination as `return <expr>`: `(u) => u.role === "admin"` gets the `return` rule `function f(u) { return u.role === "admin" }` gets, `(id) => fetchUser(id)` gets none and records the call (§5.4), and `(u) => u.role` gets none (§5.5). An arrow written inside another body, such as the callback in `return xs.map((x) => x * 2)`, is not a walk root: its expression body adds no rule to the enclosing Symbol, where a block-bodied callback's `return` does. A function a `const` hands its initializer's call is one (`lang-plugin.md` LP7c), so `export const double = memoize((x) => x * 2)` gets `return: x * 2`, as its block spelling does — unless the call runs or schedules it (LP7c3): `export const doubled = xs.map((x) => x * 2)` walks the callback with the call and gets no rule. So is a property holding an arrow in a binding's object literal (LP7d): `const can = { admin: (u) => u.role === "admin" }` gives `can.admin` that `return` rule. Parentheses around the returned value are not part of the determination or of `expr`, in either spelling: every pair is taken off, past a comment written inside one, before the tests run (`throughParentheses` below). A comment written between `return` and the value is skipped the same way, so `return /* c */ g()` is call-only and records `g`, as `return g()` does. The grammar requires a pair around an object literal (`() => ({ a: 1 })`), and a formatter puts one around a multi-line value (`return (` before a JSX element), so a pair says how the value was laid out and nothing about what it is: `return (g())` is call-only as `return g()` is, `return (x)` is trivial, and `return (a > b ? a : b)` gives `expr: a > b ? a : b`, as `() => (a > b ? a : b)` does. While a block `return` read its value as written, adding or removing such a pair moved `logic`, and rewriting `() => (x ? a : b)` as `{ return (x ? a : b) }` did too. A pair is kept when the grammar repaired the pair itself or the expression directly inside it (`return (a b)`, `return (a +)`); a repair further in, such as in a call's arguments (`return (g(a b))`), does not keep it, as for a decorator in parentheses (`lang-plugin.md` LP14h). A pair holding something other than one expression, such as `(x: number)`, which the grammar accepts without a repair, is kept too. A concise body's rule `line` is the body's first line — the opening parenthesis's when the body is parenthesized — where a block `return`'s is the keyword's.

### 5.4 When the return is a single call only

When the returned expression is **a single call**, as in `return foo()` / `return this.bar()` / `return new Foo()`:

- it is **not included** as a return rule (avoids duplication)
- the call itself is recorded normally in `calls[]` (or as an effect in `effects[]`)

Thus a forward method containing `return foo()` becomes "rules: empty, calls: foo", expressing the essence of forwarding.

### 5.5 Recursive definition of triviality

```
isTrivialExpr(node):
  literal              → true
  identifier           → true
  this                 → true
  super                → true
  member_expression    → isTrivialExpr(node.object)   # arbitrary depth
  subscript_expression → isTrivialExpr(node.object) and isTrivialExpr(unwrapType(node.index))
  unary_expression     → isTrivialExpr(node.argument)
  update_expression    → isTrivialExpr(node.argument)
  parenthesized        → inner = throughParentheses(node); inner is not node and isTrivialExpr(inner)
  otherwise            → false

throughParentheses(node):   # comments inside a pair are skipped
  while node is parenthesized, holds exactly one child besides comments,
        and the grammar repaired neither the pair nor that child → node = that child
  return node

unwrapType(index):     # an index only, never the returned expression itself
  while index is as / satisfies / non-null (!) / <T> / parenthesized → index = its expression
  return index

isTrivialReturn(returnStatement):
  arg = returnStatement's first child that is not a comment
  if arg is null            → true   # return without a value
  arg = throughParentheses(arg)
  if isTrivialExpr(arg)     → true
  if arg is call_expression or new_expression → "call-only" (no Rule; the call is recorded normally)
  otherwise                 → false  # non-trivial return Rule
```

A type-level wrapper asserts something about the index without replacing it, so `a[i as number]`, `a[i!]`, `a[<number>i]`, `a[k satisfies string]` and `obj[key as keyof T]` are read as `a[i]`, `a[k]` and `obj[key]` are. Only an index is read through one: `isTrivialExpr` has no case for a wrapper, so `return x as T` is a rule. A template literal is not a `literal`, with or without a substitution, so `` return `k` `` is a rule and so is `` return a[`k`] ``, where `return a['k']` is trivial. An index that updates a name is read as the update is at the top, so `return a[i++]` is trivial, as `return i++` is.

Whether a call_expression's arguments are trivial is not part of the determination (calls are recorded independently as calls, so it is unnecessary for evaluating return wrapping). A call-only return is walked, so its arguments' calls are recorded whatever they are; a trivial return is not walked at all. That is why the index is part of the determination: a property is a name, but an index is an expression and can hold a call, and `return cache[computeKey(k)]` read as trivial would record no `computeKey` in any Symbol.

### 5.6 Dropping decorators

Aburi core does not drop decorators. Framework plugins only judge `boundary: true/false`.
Non-boundary decorators (`@deprecated`, `@experimental`, etc.) also remain in the IR (they affect the api fingerprint).

## 6. Category D: Config/Plugin extension

### 6.1 `config.suppress[]`

Identifier prefixes added to Category C (call drop):

```jsonc
{
  "suppress": ["myLogger", "metrics", "telemetry"]
}
```

This excludes `myLogger.*` / `metrics.*` / `telemetry.*` calls from effects/calls, `p.catch(myLogger.error)` among them (§5.1). A member a body reads or writes without calling it ([`effect-plugin.md`](./effect-plugin.md) §4.6) is excluded by the same prefixes, so `process.env.NODE_ENV` in the list leaves that variable's reads out.

### 6.2 `config.keep[]`

Patterns exceptionally retained from Category C drops:

```jsonc
{
  "keep": ["@Transaction", "myCriticalLogger.audit"]
}
```

Each entry is a callee prefix, matched as `suppress`'s are: it exempts the calls under it from dropping (e.g. `myCriticalLogger.audit` is the core of monitoring, so keep it). A leading `@` is ignored, so `@Transaction` is the prefix `Transaction` and `@console` undoes the core's drop of `console.*`. Decorators need no entry, since the core never drops one.

### 6.3 Drop additions via Framework hints (Tier 3 plugin)

From the Framework hints in [`extension-vocab.md`](./extension-vocab.md) §11.3:

```jsonc
{
  "frameworkHints": [
    {
      "name": "acme-framework",
      "decorators": {
        "AcmeInternal": { "boundary": false, "drop": true }
      }
    }
  ]
}
```

Symbols decorated with `@AcmeInternal` are added to Category B, with the `dropReason` `frameworkHints "acme-framework": @AcmeInternal`.
A `classNamePatterns` rule with `drop: true` does the same for the classes it matches.

The hint reaches the pipeline as the framework plugin's `symbolDropHint`. Every framework plugin is asked, whichever of them classified the Symbol, after the core rules (§4.1) and before the language plugin's hint, and the first answer is the drop. A Symbol with a boundary decorator is kept, as it is from every other Category-B rule.

## 7. Evaluation order

Precedence when multiple drop rules / keep rules conflict. **Higher entries win**:

```
1. config.keep                          (forced keep)
2. config.suppress                       (forced drop, but loses to keep)
3. plugin drop rules (including an effect plugin's dropCallees and dropsCall)  (added to Category C/B)
4. core drop rules                       (Category A/B/C standard set)
5. default                               (no drop)
```

When an effect plugin declares `dropCallees: ["appLog"]`, or its `dropsCall` answers `true` for a call, as `@aburi/effects-pino` does for `logger.info(…)` beside `const logger = pino()`, it is treated as a **level 3** plugin drop rule. Individual entries can be kept via `config.keep: ["appLog.audit"]` or `["logger.audit"]` (level 1): a call `keep` names is not handed to `dropsCall` at all.

Concrete examples:
- `console.log` is a core drop target (level 4) and `config.keep: ["console.log"]` is present → keep wins; it is retained
- `myLogger.info` is a drop candidate via `config.suppress: ["myLogger"]` (level 2) and `config.keep: ["myLogger.audit"]` is present → `myLogger.info` is dropped, `myLogger.audit` is retained
- Some plugin adds `panic!` as a drop target (level 3) → can be exempted via `config.keep`; the core does not touch it

## 8. Verifiable properties (test criteria)

Properties the extraction pipeline must satisfy.

### 8.1 File-level (Category A)

| ID | Input | Expected |
|---|---|---|
| A1 | scan including `node_modules/foo/bar.ts` | Does not appear in symbols; excluded from stats.totalFiles |
| A2 | scan including `*.d.ts` | Same as above |
| A3 | Files listed in `.gitignore` | Same as above (unless `respectGitignore` is off, by config or by `--no-respect-gitignore`) |
| A3b | `.gitignore` holding `assets/*` and `!assets/keep.ts` | `assets/keep.ts` is scanned; the rest of `assets/` is not |
| A3c | `.gitignore` holding `gen/` and `!gen/keep.ts` | Nothing under `gen/` is scanned — git does not descend into an excluded directory, so the negation reaches nothing |
| A3d | `packages/app/.gitignore` holding `fixtures/` | Nothing under `packages/app/fixtures/` is scanned; `packages/other/fixtures/` is untouched |
| A3e | Root `.gitignore` holding `*.ts`, `packages/app/.gitignore` holding `!keep.ts` | `packages/app/keep.ts` is scanned — the deeper file decides |
| A3f | Root `.gitignore` holding `third_party/*`, `third_party/.gitignore` holding `!ourlib/` | `third_party/ourlib/index.ts` is scanned; `third_party/other/x.ts` is not — the deeper file re-includes the directory, and the root's rule says nothing about the file itself |
| A3g | `.gitignore` holding `src/**/`; then `*` and a lone `!`; then `a[[:digit:]].ts`, `q\?.ts` and `a[]].ts` | `src/a.ts` is scanned and `src/sub/c.ts` is not; nothing is scanned; `a1.ts`, `q?.ts` and `a].ts` are not scanned and `qx.ts` is — each as `git ls-files -o --exclude-standard` lists them |
| A3h | `.gitignore` holding a rule git can never match (`a/[/b`, an unterminated bracket) beside `src/b.ts` | The scan runs; `src/a.ts` is scanned and `src/b.ts` is not |
| A3i | `docs/.gitignore` holding an unusable rule, where `docs/` holds images alone; then a `docs/a.ts` beside it, or a `docs/data` that cannot be listed | The run goes on; then it ends, naming the file and the line |
| A3j | `src/build/index.ts`, `src/coverage/collect.ts`, `src/out/emit.ts`, `src/target/triple.ts`, `src/vendor/index.ts` and `build/release.ts`, with no `.gitignore` | All six are scanned |
| A4 | Adding `config.ignore: ["docs/**"]` | Everything under `docs/` is skipped, `docs/.vitepress/` included |
| A5 | `src/a.ts` beside the directory links `shared -> src`, `src/ext` linking out of the workspace and `src/loop -> ..`, and the file links `src/b.ts -> a.ts`, `src/o.ts` linking to a file outside the workspace and the dangling `src/dangling.ts -> nowhere.ts` | Only `src/a.ts` is scanned, once, and nothing is skipped: no link is a candidate and nothing is reached through one |
| A5b | `src/a.ts` in a workspace whose root is itself reached through a link | `src/a.ts` is scanned, as it is from the root's real path: the rule is about links inside the workspace, not the path to it |
| A6 | A directory `src/locked` or `.config/locked` that cannot be listed — `EACCES`, `EPERM`, `EIO`, `EMFILE` or `ELOOP` — or a workspace root that cannot be, whatever `.gitignore` says | The run ends with `scan-directory-unreadable` naming the directory, at exit `1`; of several, the first in path order |
| A6b | `src/gone` failing with `ENOENT` or `ENOTDIR` when listed | Passed over: the rest of `src/` is scanned and nothing is skipped. An entry of `src/gen` whose type lookup fails with `ENOENT` while `src/gen` is listed ends the run as in A6, naming `src/gen` |
| A6c | `data/pg` that cannot be listed, with `.gitignore` holding `pg/` or `data/`, or `data/.gitignore` holding `pg/` | Never listed while `.gitignore` is respected, and the run goes on; with `respectGitignore` off the run ends as in A6. With `.gitignore` holding `data/pg/*`, or `data/*` with `data/.gitignore` holding `!pg/`, the run ends as in A6 |
| A6d | `dist/` and `config.ignore: ["fixtures/**"]`, each a directory that cannot be listed | Neither is listed, and the run is unaffected |
| A6e | `.git/` and a nested repository's `libs/vendored/.git/`, both directories that cannot be listed | Neither is listed, and the run is unaffected |
| A6f | `lang-go` loaded beside `lang-typescript` and `lang-python`, over `src/_internal/util.ts`, `src/__tests__/index.test.ts`, `app/_components/button.ts`, `.storybook/main.ts`, `py/_private/mod.py`, `srv/_old/srv.go`, `srv/.cache/srv.go`, `srv/testdata/case.go`, `srv/_skip.go` and `srv/srv.go` | Every TypeScript and Python file is scanned, and `srv/srv.go` alone of the Go files: Go's patterns drop only `.go` files |
| A6g | `src/_internal`, a directory that cannot be listed, which only `lang-go`'s `**/_*/**` names | It is listed, so the run ends as in A6, naming it; component detection's language census ends the same way |
| A6h | `legacy`, `gen/*`, `**/_*` or `**/.*/**` in the `fileDropPatterns` of a plugin claiming `.ts`, over `.ts` files alone | The same files are dropped as under the same entry in `config.ignore[]`: `gen/sub/deep/f.ts` under `gen/*` and `srv/_old/g.ts` under `**/_*` among them. A `!` entry drops nothing and brings nothing back |
| A7 | `.github/actions/deploy/src/main.ts`, `.storybook/main.ts`, `docs/.vitepress/config.ts` and `.commitlintrc.ts` beside `src/a.ts` | All five are scanned: a Symbol there is named by its path like any other (`ts:.storybook/main.ts#config`), and the file counts in `stats.totalFiles` |
| A7b | `.git/HEAD`, `.git/hooks/pre-commit.ts`, `libs/vendored/.git/config`, a `.git` file at `libs/sub/.git`, `.yarn/releases/yarn-4.5.0.cjs`, `.yarn/sdks/typescript/lib/tsserver.js`, `.pnp.cjs` and `.pnp.loader.mjs`, with no extension filter | None is scanned |
| A7c | `.storybook/env.d.ts`, `.github/actions/deploy/dist/index.ts`, `docs/.vitepress/config.ts` under `config.ignore: ["docs/**"]`, `.config/setup.ts` under `config.ignore: ["*/setup.ts"]`, and `.config/legacy/a.ts` under `**/legacy/**` from a language plugin that claims `.ts` | None is scanned, and `.storybook/main.ts` beside them is: every drop glob's `*` and `**` match a name that starts with a dot |
| A7d | `.next/`, `.nuxt/`, `.svelte-kit/`, `.output/`, `docs/.vitepress/cache/` and `.venv/` each holding a file, with no extension filter | None is scanned: a core pattern names each |
| A7e | `src/one.ts` in `.claude/worktrees/feat`, `worktrees/feat` and `libs/sub`, each beside a `.git` file opening with `gitdir:`, and in `libs/vendored`, beside a `.git` directory | None is scanned, and `src/keep.ts` at the root is: each directory is another checkout. `libs/plain/a.ts` is scanned beside a `.git` file that is not a `gitdir:` pointer, one reading `gitdir: /nonexistent/.git/wt`, an empty `.git` directory, and a `.git` directory with `HEAD` and no `objects/`: git reads none of them as a repository |
| A7f | `libs/sealed/.git`, a file the walk cannot read | The run ends with `scan-directory-unreadable` naming `libs/sealed`, at exit `1` |
| A7g | `libs/vendored/.git`, a git directory whose `HEAD` the walk cannot read | The run ends with `scan-directory-unreadable` naming `libs/vendored` and saying its `.git` could not be read |

### 8.2 Symbol-level (Category B)

| ID | Input | Expected |
|---|---|---|
| B1 | pure DTO (`class Foo { x: number; y: string }`) | `dropped: true, dropReason: "pure DTO"` |
| B1b | a class of a field and a static block (`class Registry { static items: string[] = []; static { prisma.user.deleteMany() } }`), and the same class without the field | `dropped: false` with `prisma.user.deleteMany` in the class's `calls`, either way; without the block, `dropped: true, dropReason: "pure DTO"` |
| B1c | a class of a field and a getter, a setter or a constructor | `dropped: false` |
| B1c1 | a class of a field holding a function handed to a call (`handle = withAuth(() => { inner() })`), and the same field under a computed name | `dropped: false` either way; the named field's `inner` is in the member's `calls` and `withAuth` in the class's |
| B1d | a class of a field and an index signature, a `declare` field, an `accessor` field, a field holding a call handed no function (`seed = compute()`), a field a decorator marks (`@IsString() name: string = ''`) or a comment | `dropped: true, dropReason: "pure DTO"` |
| B1e | a class of `static readonly` literals with a doc comment, a line comment or a stray `;` among them; the same class beside an index signature | `dropped: true, dropReason: "pure constants"`; beside the index signature, `"pure DTO"` |
| B1e1 | a class of `static readonly MIN = -1` and `static readonly MAX = 10` | `dropped: true, dropReason: "pure constants"`; with `MIN = -limit`, `"pure DTO"` |
| B1f | B1 and B1e's classes held by a binding (`export const Foo = class { x = 0; y = 0 }`) | the hint the declared class gets: `"pure DTO"`, `"pure constants"` |
| B2 | `interface Foo { x: number }` | `dropped: true, dropReason: "interface (data model)"` |
| B3 | `type Bar = string` | `dropped: true, dropReason: "type alias"` |
| B3b | a `type` or `interface` candidate whose `extKind` is `fp:adt:sum`, and a `type` one whose `extKind` is `fp:match` | `dropped: false` for the first two: an algebraic data type's variants are its constructors and an api input ([`fp-extension-impl.md`](./fp-extension-impl.md) §3.4), and dropped, it would hash to the fixed fingerprint and no new variant would be reported. The third is `dropped: true, dropReason: "type alias"` |
| B4 | `export { x } from './y'` | `dropped: true, dropReason: "re-export"` |
| B5 | class with a boundary decorator (`@Controller`), even without methods | `dropped: false` |
| B6 | a file whose top level is `i18n.init({ lng: "en" })`, with and without `suppress: ["i18n"]` | its `<module>` is `dropped: false` either way, with the call `i18n.init` without the suppression and none under it (§10.9) |
| B7 | `export function g(x = f()) {}`, `class C { m(x = f()) {} }`, `class C { handle = withAuth((x = count()) => {}) }`, `export function g({ a = f() } = {}) {}` | `dropped: false`, with `f` (or `count`) in the function's or member's `calls`. A parameter default runs on every call that omits its argument and is walked on the function's own Symbol (`lang-plugin.md` LP20d), so a body of `{}` beside one is not empty: dropping it would take the default's calls and effects with it, with no diagnostic to say so. A default that gives the walk nothing (`g(x = 1) {}`, `g({ a } = {}) {}`) leaves the hint as it was, and so does a parameter's decorator (`m(@Inject(t()) x) {}`), which runs with the class and stays on it |
| B7a | `constructor() { }`, one that holds only a comment, `public constructor() {}`, and Python's `def __init__(self): pass`, in `class A(object)` too | `dropped: true, dropReason: "empty body"`, as the empty method beside it |
| B7b | `constructor(name: string) {}`, `constructor(); constructor(name?: string) {}`, `constructor(public x: number) {}`, `constructor(x = f()) {}`, `private constructor() {}`, `protected constructor() {}`, `class C extends Base { constructor() {} }`, and Python's `def __init__(self, name): pass` and `def __init__(self): pass` in `class A(Base)` | `dropped: false`, and a parameter added to the first is an api change |
| B8 | `abstract class Repo { abstract find(id: string): Promise<User> }`, `export declare function load(id: string): Promise<User>`, `declare class C { m(): void }` | `dropped: false` for `Repo.find`, `load` and `C.m`, and an edit to their signatures is an api change. None of them may be written with a body ([`lang-plugin.md`](./lang-plugin.md) LP35, LP36), so the signature is all each declares, and it is what a subclass or a caller is checked against: dropped, it would hash to the fixed fingerprint and no change to it would be reported |
| B9 | `interface I { b: string; a?: number }`, and the same with its members in the other order, separated by `,`, with a comment and line breaks between them | `shape: [{ name: "a", text: "a?: number" }, { name: "b", text: "b: string" }]` and one `fingerprint.shape` for every spelling; `api`, `logic` and `syntax` zero (§4.5) |
| B9a | `interface I<T> extends A, B<T> { [k: string]: T; (x: T): void; new (): I<T>; m(): void; get g(): number; "q-x": number }` | members `<>` `<T>`, `extends` `extends A` and `extends B<T>`, `[]`, `()`, `new()`, `m`, `g` and `q-x`, each with its canonical text |
| B9b | `interface I { a: string }` reopened as `interface I { b: number }` in the same file; `interface I {}` | one Symbol whose shape holds `a` and `b`; `shape: []` with a `fingerprint.shape` |
| B10 | `type S = "a" \| "b"`, `type P = { x: number }`, `type X<T> = Base & { y: T }`, `type F = (a: string) => void` | `S`: `"a"` → `\| "a"`, `"b"` → `\| "b"`; `P`: `x`; `X`: `<>`, `&` → `& Base`, `y`; `F`: `=` → `= (a: string) => void` |
| B11 | `class Dto extends Base implements I { @IsInt() amount!: number; note?: string = "" }`, and `class Limits { static readonly MAX = 10 }` | `Dto` (`pure DTO`): `amount` → `@IsInt() amount!: number`, `extends` → `extends Base`, `implements` → `implements I`, `note` → `note?: string = ""`; `Limits` (`pure constants`): `MAX` → `static readonly MAX = 10` |
| B12 | an empty function, a function, a class with a method, a namespace | no `shape` and no `fingerprint.shape`; a class with a method handed to `describeShape`, as a `frameworkHints` rule that drops it would have it, is described as `null` |
| B12a | `interface I { a: string }` merged with `namespace I { export function create(): I { … } }`, and with `class I { run() { … } }` | `dropped: false`, `shape: [{ name: "a", text: "a: string" }]`, and all four fingerprints: the members of the interface, none of the namespace's or the class's |

### 8.3 Node-level (Category C)

| ID | Input | Expected |
|---|---|---|
| C1 | method containing `console.log(x)` | Does not appear in effects/calls |
| C2 | method containing only `return 1` | No return appears in rules |
| C3 | method containing only `return this.foo()` | No return in rules; `this.foo` in calls |
| C4 | method with `return a + b` | rules contain a return (expr: "a + b") |
| C5 | method with `return { ...x, status: 'ok' }` | rules contain a return |
| C6 | an arrow that is a walk root with an expression body — `export const f = (a, b) => a + b`, `export const f = () => ({ ...x, status: 'ok' })`, `export const f = (id) => fetchUser(id)` | what C4 / C5 / C3 give the block spelling: a return (expr: "a + b"), a return (expr: "{ ...x, status: 'ok' }"), no return and `fetchUser` in calls |

### 8.4 Config/Plugin (Category D)

| ID | Input | Expected |
|---|---|---|
| D1 | `myLogger.info(x)` with `config.suppress: ["myLogger"]` | Excluded from extraction |
| D2 | `console.log(x)` with `config.keep: ["console.log"]` | Remains in calls |
| D3 | The same callee in both `config.keep` and `config.suppress` | keep wins |
| D4 | A class decorated `@AcmeInternal()` with the §6.3 hint | `dropped: true`, `dropReason: "frameworkHints \"acme-framework\": @AcmeInternal"` |
| D5 | The same class also carrying a boundary decorator | `dropped: false` |
| D6 | `logger.info(x)` and `logger.audit(x)` beside `const logger = pino()`, with `effects-pino` loaded and `config.keep: ["logger.audit"]` | `logger.info` is excluded from extraction; `logger.audit` remains in calls |

### 8.5 Unit tests for the triviality determination

| ID | Input expression | Trivial? |
|---|---|---|
| T1 | `1` | yes |
| T2 | `'x'` | yes |
| T3 | `x` | yes |
| T4 | `this.x.y.z` | yes |
| T5 | `!x` | yes |
| T6 | `-this.count` | yes |
| T7 | `foo()` | call-only (no return rule, but recorded in calls) |
| T8 | `this.bar()` | call-only |
| T9 | `foo() + 1` | no |
| T10 | `x ? a : b` | no |
| T11 | `{ ...x }` | no |
| T12 | `` `hello ${name}` `` | no |
| T13 | `items[0]` | yes |
| T14 | `map[key]` | yes |
| T15 | `cache[computeKey(k)]` | no |
| T16 | `obj[key as keyof T]` | yes |
| T17 | `key as keyof T` | no |
| T18 | `` a[`k`] `` | no |
| T19 | `a[i++]` | yes |
| T20 | `(foo())`, `((foo()))`, `(/* c */ foo())` | call-only, as T7 |
| T21 | `(x)`, `(/* c */ x)` | yes |
| T22 | `(x ? a : b)` | no, as T10; `expr` is `x ? a : b` |
| T23 | `/* c */ foo()` written straight after `return` | call-only, as T7 |
| T24 | `/* c */ { a: 1 }` written straight after `return` | no; `expr` is `{ a: 1 }` |

## 9. Configuration examples

Minimal configuration (defaults suffice):

```jsonc
{ "$schema": "https://aburi.dev/schema/aburi.config.v1.json" }
```

Mid-size project with custom drops:

```jsonc
{
  "$schema": "https://aburi.dev/schema/aburi.config.v1.json",
  "ignore": ["docs/**", "scripts/legacy/**"],
  "suppress": ["myLogger", "metrics", "datadog"],
  "keep": ["myLogger.audit"]
}
```

## 10. Design decisions

### 10.1 Why retain `dropped: true` instead of discarding

- Transparency: why something was dropped can be queried from the IR (`aburi explain X`)
- Reproducibility: when comparing a past IR against the current IR, dropped symbols can still be matched up
- Debugging: when drop rules change, it is easier to predict "this will enter/leave next run"

`stats.droppedSymbols` exposes the drop count, making false positives (dropping something that should have been kept) easier to discover.

### 10.2 Why file-level skips (Category A) are not `dropped: true`

Marking every symbol of a file as `dropped: true` would bloat the IR (including all of node_modules would mean hundreds of thousands of entries). Excluding them from stats as well makes it clear they are "outside Aburi's concern".

If a per-file drop history ever becomes necessary, a separate mechanism will be considered. `stats.skippedFiles[]` is not it: that array names files the scan never analysed, while a Category A drop is a deliberate exclusion from the field of view, and folding the two together would have `aburi diff` treat every ignored file as a gap in its evidence.

### 10.3 Why "pure DTO" is dropped

A DTO is a data shape and carries no business logic. During review, "did the type change?" matters, but it is a different question from the one the `api`, `logic` and `syntax` fingerprints answer, and a field read as logic would put every edit to a request body among the logic changes.

The DTO's existence remains as `dropped: true`, and its members remain as its shape (§4.5), which the diff compares on an axis of its own. An edit to it is reported as a type change, apart from the logic changes, and `--fail-on shape-changed` gates on it ([`cli-spec.md`](./cli-spec.md) §6.7).

### 10.4 Why trivial returns are call-only and excluded from rules

If a return rule were emitted for a forward method like `return foo()`, the output would look redundant (foo already appears in calls). Recording it exactly once as a call keeps rules focused on meaningful branches, throws, and composite returns.

However, compositions such as `return foo() + 1` carry a distinct meaning and stay in rules.

### 10.5 The keep > suppress > plugin > core precedence

User intent always takes precedence over core/plugins. "The core drops loggers, but our in-house `auditLog.write` must stay as an audit log" is a common requirement, so keep has the highest priority.

Choices like "keep `console.log` via config.keep" are also technically allowed (e.g. projects that want to keep it for debugging).

### 10.6 Why plugin drop rules sit at the third level

Plugins hold more detailed knowledge than the core (`pino.child(...).info`), so they may decide drops ahead of the core. User configuration (config) still takes precedence over them.

### 10.7 Why dot directories are walked, and which directories are named

Discovery once took no file with a path segment that starts with a dot. That kept `.git` out, and with it every tracked file under `.github/actions/<name>/src`, `.storybook` or `docs/.vitepress`, without a word: no Symbol, no place in `stats.totalFiles`, no `stats.skippedFiles` entry, and since `config.ignore[]` can only remove files, no way to bring them back. Git gives a leading dot no meaning, and neither does its matcher, so the rule is now git's: such a name is walked like any other, and git's own store is kept out by name (§3).

A tool's directory earns its own pattern when the tool's own setup leaves it out of `.gitignore`, and it holds files a language plugin claims that are not the project's source. Yarn's files meet both. Its recommended `.gitignore` keeps the release, plugins and editor SDKs in `.yarn/` committed, and a release is over the default `maxFileSizeBytes` (Yarn 4.18's is 3.8 MB), so without the pattern every such repository's Document would name it in `stats.skippedFiles` and every diff would list it among the files not compared; under zero-installs `.pnp.cjs` and `.pnp.loader.mjs` are committed too, Yarn's runtime regenerated on every install. So does VitePress's `.vitepress/cache`: its Getting Started asks the project to add it to `.gitignore` and `vitepress init` writes none, so a project that skips that step keeps the dependency cache's generated JavaScript in the tree, while `.vitepress/dist` is `**/dist/**` already. Nothing else is named. `.turbo`, `.idea`, `.vscode` and a pnpm store inside the workspace hold nothing a plugin claims, so walking them costs time, not output, and only where nothing ignores them: a git-ignored store is not listed at all (§3.3). `.cache`, `.nx/cache`, `.angular/cache` and `.docusaurus` do hold JavaScript, but the tools that write them put them in `.gitignore`, which is what keeps a project's generated directories out; `config.ignore[]` covers a project that commits one.

The test holds for a name without a dot too, with one thing more to ask: whether the name is the tool's alone. `node_modules` and `site-packages` are. `build`, `out`, `target`, `coverage` and `vendor` are ordinary names for source as well: `packages/next/src/build` is Next.js's build command, `src/coverage` a coverage reader, `src/target` a compiler's targets, `src/vendor` the vendors of a marketplace. The core once named all five at any depth, and such a directory was lost as a dot directory was, with nothing said and no way to bring it back. The scaffolders most projects start from list them in the `.gitignore` they write (`cargo new` lists `/target`, `create-next-app` `/build`, `/out` and `/coverage`), so that file is what tells the output from the source, and the walk does not list what it excludes (§3.3). Anchoring the patterns to the workspace root or a package's would keep the loss for a first-party `build/` of release scripts there, as VS Code keeps, and gain nothing where `.gitignore` names the output already. `vendor/` is the one a tool has the project commit, since `go mod vendor` is made for that; the go tool's `./...` matches no package under any `vendor` directory, so `lang-go` names it for Go's files (§3.2). A project no scaffolder wrote a `.gitignore` for gains some output, such as the `prettify.js` of the HTML report Istanbul writes under `coverage/`, until that file or `config.ignore[]` names it. So does one that commits third-party code elsewhere, a `vendor/jquery.js` say: extra Symbols are in the report for the reader to see and to exclude, and missing ones are not. `dist` stays named. A JavaScript GitHub Action or a package installed from its repository has to commit it, bundled, and it is no name for source.

### 10.8 Why another checkout is not walked

A directory below the workspace root that holds a `.git` git reads as a repository is a checkout of its own, and git treats it so: `git status` lists it as one entry, and none of its files is the outer commit's. Walking into it read files the outer commit does not hold. Three layouts put one there, the three the workspace-root walk stops at ([`component-detect.md` §11.1](./component-detect.md)): a linked worktree kept inside the main checkout, a nested repository or a submodule, and the base worktree `aburi diff` creates under an in-repository `TMPDIR`, which it keeps while it scans the head. Once dot directories were walked (§10.7), the layouts people keep in one came in too: with a worktree at `.claude/worktrees/feat`, `aburi diff HEAD..HEAD` in the main checkout reported that worktree's Symbols as added, and an nx project in it became a second Component. `.gitignore` could not be counted on to keep them out: Claude Code keeps worktrees in `.claude/worktrees/` without adding it there, and `.git/info/exclude` is not read (§3.3).

So the walk stops where git stops. A submodule or a vendored clone that keeps its `.git` is scanned from its own root and not from the repository around it, which is what `aburi diff` already did with submodules: it leaves them out of both file scans ([`cli-spec.md`](./cli-spec.md) §6.4.1). The resolution of declared package patterns is the exception, because it stands for pnpm and npm, which walk into a nested checkout: a package declared there is still a candidate.

Which `.git` makes a checkout is git's call as well. A `.git` that only exists is not a repository to git — the pointer a pruned worktree leaves behind, or one whose main repository moved, a copied submodule's, an empty directory — and git lists the files beside it as untracked files of the checkout around it. Taking any `.git` for one left those files out of `symbols`, `stats.totalFiles` and `stats.skippedFiles` alike, and no warning named them. So a `.git` is read as git reads it (§3), and the workspace-root walk reads it by the same test ([`component-detect.md` §2.1](./component-detect.md)): a directory the file walk enters is never one the root walk stops at, and the reverse.

### 10.9 Why the module scope has no drop pattern

A file's `<module>` Symbol ([`ir-schema.md`](./ir-schema.md) §3.3) is kept whatever it holds. Whether what a module does on import is ceremony or the point is a question about the calls it makes, not about the Symbol: `i18n.init({ lng: "en" })` at the top of a file is ceremony and `prisma.user.deleteMany({})` is the point, and the two are the same kind of statement. So the answer sits where calls are answered. `suppress` (§6.1) takes a ceremony call out of it as out of any body, and `ignore` (§3.4) takes out a file whose top level is not worth reading at all. A test file's tests and suites are Symbols of their own ([`lang-plugin.md`](./lang-plugin.md) LP20p), and they need neither: `testFiles` marks every Symbol of the file as test code, its `<module>` included, so the report folds them under `🧪 Test files` and `--fail-on-scope non-test` leaves them out of the gate. A pattern on the Symbol would drop the write along with the ceremony.

