# Effect Plugin Interface

Definition of the plugin interface for classifying call_expressions as side effects (effects).
One effect plugin is responsible for one library/framework domain (e.g. Prisma / NestJS / Stripe / Redis).

References:
- [`ir-schema.md`](./ir-schema.md) §9 — Effect structure
- [`extension-vocab.md`](./extension-vocab.md) — Effect ids (`x-<plugin>:<action>`) and the manifest
- [`lang-plugin.md`](./lang-plugin.md) §5.1 — cooperation points with language plugins
- [`drop-list.md`](./drop-list.md) §5.2 — when an effect plugin adds loggers etc. to the drop targets

---

## 1. Purpose

From the textual form of a call_expression (`prisma.invoice.create`) and its surrounding context, determine what effect the call represents (`db.write` / `x-stripe:charge`, etc.).

The language plugin only provides "what was called" at the string level. The effect plugin determines "what it means" in a language-independent way.

## 2. Plugin Responsibilities

### 2.1 In scope

- Declare effect ids (individual / prefix) in the manifest
- Receive a `CallCandidate` and determine whether it is an effect this plugin recognizes
- If recognized, return an `EffectClassification` (effectId / confidence / derivedBy)
- If recognized but not classifiable from the call site, return an `EffectDecline` naming the reason (§4.5)
- If not recognized, return `null`
- Optionally, add calls this plugin recognizes to drop-list category C (logger-oriented effect plugins only)

### 2.2 Out of scope

- Parsing sources (the language plugin's job)
- Walking the AST
- Creating or modifying Symbols themselves
- Overriding results classified by other plugins
- Writing directly to `Symbol.derivedBy[]` (only returns a per-effect `derivedBy`)
- Applying config.suppress / keep (the core)

The responsibility is confined to a pure function "callee → effect classification". As a result:
- Effect plugins reduce to almost purely declarative pattern matching
- Unit testing is easy (feed a callee string and assert the expected effectId)
- They can serve more than one language, since what they read of a call (its callee string, the file's imports, the receiver's type) has one form for all of them (§11.4). No first-party plugin is written for another language yet

## 3. Lifecycle

```
1. The registry validates the manifest and loads the plugin
2. plugin.init(ctx) is called, once per scan, before the scan's first plugin call
3. Each time a language plugin extracts CallCandidate[] in walkBody:
     for each call, the enabled effect plugins are invoked in config order
       plugin.classify(call, ctx) → EffectClassification | EffectDecline | null
     the first classification is adopted; a call none classifies keeps its declines (§5)
4. After the scan's last plugin call, plugin.cleanup?() is called
```

The order of the calls, and what a failing `init` or `cleanup` does, are the language plugin's
([`lang-plugin.md`](./lang-plugin.md) §3).

## 4. Interface

The actual types are defined in `@aburi/types`. This document shows the signatures of the contract surface.

### 4.1 `EffectPlugin`

```ts
interface EffectPlugin {
  manifest: PluginManifest                   // type: "effects"
  init?(ctx: PluginContext): Promise<void>
  cleanup?(): Promise<void>

  // effect classification (ideally implemented as a pure function)
  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | EffectDecline | null

  // optional: what reading or writing a member of the platform does (§4.6)
  classifyAccess?(access: AccessCandidate, ctx: ClassifyContext): AccessClassification | null

  // optional: additions to drop-list category C (implemented by logger-oriented plugins only, §7)
  dropCallees?: string[]                     // identifier path prefixes (e.g. "myLogger", "metrics")
  dropsCall?(call: CallCandidate, ctx: ClassifyContext): boolean   // per call, for a receiver a prefix cannot name

  // optional: true to be handed ImportEdge.values (§4.3)
  readsImportedValues?: boolean

  // optional: true to be asked about calls of the workspace's own methods (§5.4)
  readsWorkspaceMethods?: boolean
}
```

### 4.2 `CallCandidate` (from the language plugin)

Normatively defined in [`lang-plugin.md`](./lang-plugin.md) §4.4. This document only references the same type.
Summary: the 6 fields `{ target, line, argumentCount, inAwait, inNew, literalArgs }`, and optional ones the language plugin sets where it can read them: whether a function encloses it (`inFunction`), what the receiver is (`dynamicReceiver`, `receiverType`, `importedReceiver`, `receiverCall`, `receiverAwaitedCall`, `thisBinding`), what it is a member of (`receiverRootType`, `receiverRootCall`), what the callee itself holds (`calleeType`, `calleeCall`), what is called on the call's result in place, what each of those calls is handed and whether the last of them is waited for (`chainedCalls`, `chainedArgs`, `chainInAwait`), what binds the callee's leading name (`unboundHead`, `localHead`, `headParameter`), what the members its brackets write spell (`computedKeys`), and what a template, an object literal, a constructed argument, a call or a function in an argument's place spells (`templateArgs`, `objectArgs`, `objectTemplateArgs`, `openObjectArgs`, `constructedArgs`, `constructionArgs`, `outlineArgs`, `textCallArgs`, `heldTextArgs`, `objectCallArgs`, `returnedTextArgs`). A call the plugin is told of beside this one, as `receiverCall` names the one that made the receiver, carries what it is handed as its `args` and what it is itself made on or calls as its own `receiverType`, `receiverCall`, `receiverAwaitedCall`, `receiverRootType`, `receiverRootCall`, `calleeType`, `calleeCall` or `calleeAwaitedCall`. `literalArgs` covers cases such as wanting to inspect the contents of an SQL string (non-literals are `null`), `templateArgs` and `objectArgs` a request's URL and its options (§8.1), and `outlineArgs` the keys a query is built from (§4.4.1). `receiverType` is the named type the receiver is declared with, when the language plugin can read one (§5.4).

`target` is contract-guaranteed non-empty with no empty segments, and an `ImportEdge`'s `source`, `symbols` entries and `namespaceBinding` are non-empty too (lang-plugin.md §4.4, "Normalized-callee contract"). Effect plugins enforce that contract instead of coding around it, through the guards in `@aburi/plugin-registry/plugin-input`. Each throws a `PluginInputError` under its own code:

- `assertNonEmptySegments` splits `target` into its segments, and raises `unnormalized-callee` when the target or a segment is empty.
- `assertImportEdgeSource` raises `unnormalized-import-source` for an empty `ImportEdge.source`. `hasMatchingImport` runs it over every edge before matching a module specifier.
- `assertImportBinding` raises `unnormalized-import-binding` for an `ImportEdge.symbols` entry with an empty half.
- `assertNamespaceBinding` raises `unnormalized-namespace-binding` for an empty `ImportEdge.namespaceBinding`.

The error names the plugin and the file, so a consumer branches on `code`, as it does on the core's and the registry's errors, without reading the message. The guards live in the registry rather than in each plugin so the next effect plugin inherits identical codes, identical messages and identical fail-fast ordering. They ship as a dedicated subpath so importing them does not pull the registry's manifest validator (and its schema compilation) into a classifier's startup path.

A violation raised by these guards is **not** a classification outcome, so it is exempt from the degradation of §5.1.2 (EP3): a classifier that throws while deciding is a plugin bug the run can absorb by reading the throw as the plugin's `null`, whereas an unnormalized callee means every downstream classification of that file was computed from a value the pipeline promised could not exist. Degrading it to `null` would turn an upstream parser bug into a quietly under-populated IR — the one outcome the guards exist to prevent. See EP3a.

What the throw costs is the **file**, not the run: the core's per-file boundary (lang-plugin.md §7.2) withdraws it, names it in `ScanResult.skipped` and in `ScanResult.extractionFailures` under the guard's code, logs a warning, and makes `aburi scan` exit non-zero. That is not the degradation this section rules out — a degraded call is silent and a withdrawn file is counted, named, and quoted back with what the guard said.

### 4.3 `ClassifyContext`

```ts
interface ClassifyContext {
  owner: OwnerSummary                        // summary of the Symbol containing the call
  file: FileSummary                          // file information (including imports)
  frameworks?: readonly string[]             // the frameworks the file's evidence records
  language: string                           // "ts" / "py" / "rs" etc.
  registry: VocabRegistry
  config: Config
}

interface OwnerSummary {
  id: string                                 // id of the owning Symbol
  kind: SymbolKind
  name: string
  extKind: string | null                     // value already determined by the framework plugin
  decorators: OwnerDecorator[]
  component: string | null
}

type OwnerDecorator = Pick<Decorator, 'name' | 'qualifier' | 'boundary'>

interface FileSummary {
  path: string
  imports: readonly ImportEdge[]             // the file's imports, with `upstream` where the scan followed them
  declared?: ReadonlySet<string>             // the names the file declares at its top level, types included
}
```

Providing `imports` lets the effect plugin distinguish whether "the identifier `prisma` comes from `@prisma/client` or is a local homegrown variable". Every call that sees the same imports is handed the same array, frozen, so a plugin may keep what it reads off them by that array (a `WeakMap`), which a file of many calls and many imports needs. A Symbol's calls always see the same ones. Two Symbols of a file see different ones where a function imports a name for itself, and where a loaded plugin sets `readsImportedValues`, since the `values` set on an edge are those the Symbol's own calls read.

`frameworks` names the frameworks the file's evidence records, those the package or the Component it belongs to depends on, as a framework plugin's `appliesTo` reads them. It is what tells a name a framework's build makes global from a name nobody defines: `$fetch("/api/users")` that nothing around the call declares is Nuxt's in a file that records `nuxt`, and nothing in any other. It is absent where the caller does not say.

`declared` tells a name of the file's own from a global of that name: `Storage` is the platform's class in a file that neither imports nor declares it, and the file's type beside `type Storage = PrismaClient`.

A client is usually built in one module and used from others: `import { prisma } from "./lib/db"`, or `constructor(private prisma: PrismaService)` beside the service that extends `PrismaClient`. The file using it imports nothing from the library, so the edges an effect plugin is handed carry `ImportEdge.upstream` (lang-plugin.md §4.2, followed as §5.1 says) on every edge whose module is in the workspace: for each name the edge binds, the specifiers of the imports the module declaring it makes, followed through re-exports and the `export *` targets that export the name, and the name's `origins` entry where the chain ends at a package. `importGate` in `@aburi/plugin-registry/plugin-input` reads them for a call's leading name. The import that binds that name decides first wherever the scan followed it, and only a leading name no import binds (`this`, a parameter, a local), or one bound by an import the scan could not follow (of another package, or of a module it could not read), falls back to the file's imports as a whole. A name is looked up among the imports alone, so a parameter or a local that shares its name with an import reads as that import there; for a call whose `localHead` says a scope inside the module declares the name, `fileImportGate` gives the file's answer:

| the import binding the leading name | the file's imports, where no followed import binds it | gate |
|---|---|---|
| imports the name from the library, or its `origins` entry ends there | import the library | `direct` |
| imports it from a workspace module whose `upstream` for the name includes the library | — | `bound` |
| — | only lead to the library through a name they bind (`PrismaService` beside `this.prisma`) | `reached` |
| its `origins` entry ends at another package, or its `upstream` holds no library module | none of the above | `null` |

`bound` and `reached` say less than `direct`: a module the name, or some name the file imports, comes from uses the library, not that the call's receiver is its client. `export const usersRepo = new UsersRepo()` in a module that imports `drizzle-orm` is `bound` for `usersRepo.update(id, dto)`, and is no client. The official plugins classify there only a receiver their client vocabulary names or a type from the library declares (§5.4 item 3), and `effects-trpc`, whose client goes by any name, a call on a name that leads to the client's module: by the import that binds it (`direct` or `bound`), or for a local or a field, by the import of the type it is declared with or of the call it is initialized with (`receiverRootType`, `receiverRootCall`), as `const trpc = useTRPC()` does beside `import { useTRPC } from "../utils/trpc"`. A `bound` type that is a workspace class (`receiverRootTypeDeclaration`) is written beside the library, for its error class perhaps, and is no client itself, so a call on it is read by names, as one in a file that imports the client's module is below: `this.session.user$.subscribe(…)` beside `session: Session` stays in `calls[]`, and `this.trpc.client.post.list.query()` beside `trpc: TrpcService` is a client's. `nameImportGate` answers for one name alone. In a file that itself imports the client's module, a name nothing else places is a client when a word of it, or of a member read off it on the way to the procedure, is `trpc` or `client` (`event.locals.trpc.post.list.query()`); a leading name declared with another package's type (§5.4) is one only by the word `trpc`, and one declared with a class of the platform's never. Otherwise `query` and `subscribe`, which every database driver and RxJS share, are left alone, and a verb of tRPC's own is `medium`. A tRPC path is read off the client member by member, so a call on another call's result (`receiverCall`) is never one. Because the binding decides first, a type the file imports from the library beside a bound name changes nothing: a client imported from `./lib/db` is classified the same with or without an `import type { User } from "@prisma/client"` beside it, and so are an import of it under a name no vocabulary places and a name a module without the library declares (`import { cache } from "./cache"`). For a leading name no followed import binds, such a type import does make the file `direct`, so `this.store.entries.delete({ key })` is `medium` `db.write` in a file that imports a Prisma type and stays in `calls[]` in one that does not. Framework plugins, the Document and call resolution read the file's own edges: `upstream` is set on the copy effect plugins are handed.

A client's name says what it is; an instance's does not. `export const api = axios.create({ baseURL })` in `lib/api.ts` is called as `api.get("/orders")` from a file that imports nothing from axios, and `api` is as likely a `Map`. Where a loaded plugin sets `readsImportedValues`, every effect plugin is handed `ImportEdge.values` too (lang-plugin.md §5.1): for a call whose receiver or callee an import binds, for one made on or calling what a call on such a name gave (`remove.run()` beside `const remove = store.prepare(text)` and an import of `store`), and for one whose receiver is declared with a name an import binds (`const user = new User(input)` beside `import { User } from "./models"`), what the workspace module declaring the name holds in it — the type its declaration names or else the call an unannotated `const` holds the result of, as that module writes it, with the package and the export its leading name is bound to there. A receiver declared with a variable the file itself declares is read the same way off that declaration, and the call is handed what it holds as `CallCandidate.receiverTypeValue`: `kitty.save()` beside `const kitty = new Cat({ name })` and `const Cat = mongoose.model("Cat", schema)` in the same file. `importedReceiverOf` in `@aburi/plugin-registry/plugin-input` reads it for a call's target, and `packagePathOfReference` puts it in the shape `packagePathOf` gives a name the file itself writes, so a plugin reads `axios.create` in `lib/api.ts`, the `receiverCall` of `api.get()` beside a `const api = axios.create()` of its own file and a `receiverType` with one check. The flag is opt-in because the lookup parses each workspace module a call's receiver or callee is imported from, which a plugin that only reads `upstream` would pay for and never read.

A class's name says no more than an instance's. `this.people.softDelete(id)` beside `constructor(private people: UsersRepository)`, where `UsersRepository extends Repository<User>`, calls TypeORM's `softDelete`, and so does `this.findOneBy(…)` in the class itself, whose `receiverType` is the class's own name (lang-plugin.md LP20n2). The scan already reads that class's `extends` chain through the workspace to tell its own methods from the library's (§5.4, the workspace's own method), so a call whose chain leaves the workspace without declaring the member is handed `CallCandidate.inheritedFrom`: the package class the last workspace class extends, as a `PackageReference` written as the module declaring that class writes and imports it (`{ written: "Repository", source: "typeorm", imported: "Repository" }`). A class extending one another workspace class extends is followed to the end of the chain. The field is the scan's to write, like `ImportEdge.origins`: a language plugin's own is dropped. A call on such a class itself is handed the same with no `receiverType`: `User.findAll()` beside `class User extends Model`, in the file or behind an import, and `this.findAll()` in a static method of it, where neither the class nor a workspace class it extends declares a static method of the name. It costs nothing a plugin must ask for, since the chain is read for every call with a `receiverType` or on a name whatever the plugins read.

What a type's name says depends on what declares it. An instance of a workspace class is that class's whatever its module imports, while one of a variable (`new Cat(input)` beside `var Cat = mongoose.model("Cat", schema)`) is of whatever class the variable holds, which no declaration may say. So every call carries what the workspace declares its `receiverType` and its `receiverRootType` as, `class`, `type` or `value`, in `CallCandidate.receiverTypeDeclaration` and `receiverRootTypeDeclaration`, set by the scan alone (lang-plugin.md §5.1). `effects-trpc` reads the second (above), and `effects-mongoose` the first (§8.7).

`decorators[].qualifier` is `Decorator.qualifier` (ir-schema.md) passed through: the receiver that `@tsed.Post()` was written through (`tsed`), absent for a bare `@Post()`. Resolving it against `imports` answers the same question for a decorator: the binding that spells the most of the dotted path answers, so `@a.b.C()` resolves through `a` bound by `import * as a`, and through `a.b` where Python's `import a.b` writes `namespaceBinding: "a.b"`. `importBindingOfPath` of `@aburi/plugin-registry` reads it so, and says which segments the path reads past the binding. The other `Decorator` fields (`raw`, `arguments`, `line`) are not passed; a field added to `Decorator` reaches effect plugins only once `OwnerDecorator` names it, and a type test in `@aburi/types` fails `pnpm typecheck` until that is decided (`pnpm test` alone cannot fail it, because `expectTypeOf` erases at runtime).

### 4.4 `EffectClassification`

```ts
interface EffectClassification {
  effectId: string                           // a core id from ir-schema §9.1 or x-<plugin>:<action>
  confidence: 'high' | 'medium' | 'low'      // ir-schema §5.4
  derivedBy: string                          // e.g. "effects-plugin:prisma:create"
  request?:                                  // what a request the call sends asks for, endpoint-matching.md §3
    | { protocol: 'http'; method: string; url: string }
    | { protocol: 'trpc'; method: string; path: string }
  clauses?: readonly string[]                // what the call asks for besides its target, by name, §4.4.1
}
```

`request` says what endpoint the call reaches, for a plugin whose effect is a request: an HTTP method and the URL as the source spells it, or a tRPC procedure's family (`query`, `mutation`, `subscription`) and path, `*` where the source leaves either open. The core reads a path from the URL, leaves out a request to a named host and one whose method or path is outside its protocol's grammar, records the rest on the Effect (ir-schema.md §9.5), and matches it to the routes framework plugins declare ([`endpoint-matching.md`](./endpoint-matching.md) §3–§6). It is read from the classification that won (§5.1), as the effect is.

The returned `effectId` must fall under **the manifest's `provides.effects[].id` or `provides.effectPrefixes[]`**. The registry detects violations at extraction time and raises an error.

#### 4.4.1 `clauses`

`target` says what a query is about and `effectId` whether it reads or writes, and neither which rows and columns it asks for. `clauses` names those: a key path of the options (`where.userId`), a method chained on the call (`where`), a keyword of a raw statement (`delete`). The core puts them in NFC, sorts them and records them on the Effect (ir-schema.md §9.6), where `logic` and the diff read them, so a write that loses a condition is a change of its effect. A list that is empty is recorded as none. One that is no list, or that holds anything but strings that are not empty, is left out with a warning naming the plugin, the call and the reason, the first in full and then a count per plugin, and the effect is kept.

A clause holds **names and never values**. A report is posted where more people read it than the source, and a query compares passwords, tokens and addresses. A plugin that reads a string a call is handed answers with what its text does, not with the text.

Two readers in `@aburi/plugin-registry` are shared by the official plugins:

- `argumentClauses(call, index, options)` of `@aburi/plugin-registry/clauses` reads the key paths of an argument off `outlineArgs` (lang-plugin.md §4.4). An array's objects are read under the array's own key, so `where: { OR: [{ a }, { b }] }` is `where.OR.a` and `where.OR.b`. They are rows of one shape, so a path is given as often as the row that writes it most: a third row of `data: [{ a }, { a }]` asks for nothing more. An array under a key of `options.conditions` holds a condition an element instead, and each counts: `where: { AND: [scopeOf(user), filterOf(id)] }` is `where.AND.*` twice, so losing one is a change. An argument that is not an object literal is `*`, one the call leaves out or hands `undefined` is nothing, and each member an outline counts as `open` is a `*` at the end of its path (`where.*`), as is an element of an array with an object in it that is no object itself. An object with no keys right under the argument asks for nothing, as `{ where: {} }` filters by nothing, while one further down is a path, as `{ where: { posts: { some: {} } } }` asks for a user with a post. A key other than letters, digits, `_`, `$` and `-` is written as JSON writes a string, so `{ "a.b": x }` and `{ a: { b: x } }` are told apart. `options.switches` names keys whose members a boolean turns on, so one written `false` is left out (`select: { hash: false }`); `options.exclusions` names keys whose members `false` takes away from what is asked for by default, so one is written with a `!` (`columns.!hash`), and an empty object under one is a path, as Drizzle's `{ columns: {} }` asks for no column where no `columns` asks for all.
- `readStatement(pieces)` of `@aburi/plugin-registry/statements` reads a raw SQL statement off its text, and `readStatementArgument(call, index, builds)` the statement an argument spells: a string, a template, a `const` that holds either, or what a call `builds` accepts is handed in the argument's place, as `` sql`…` `` is in `` db.execute(sql`…`) ``. `readStatementMember(call, index, names)` reads the one an object there holds under the first of `names` it spells: `{ text: "select 1", values: [] }`. §8.8 gives what a statement is read as and which texts say nothing. Its clauses are its first keyword and each `where`, `having`, `limit`, `join`, `union` and `returning` outside quotes and comments, in lower case and as often as written, and a `*` for each substitution that stands where a clause or a whole condition can: `` sql`delete from users ${scopeOf(user)}` `` is `delete` and `*`. That is one after a table, a closing parenthesis, a quoted text or another substitution, or one after `where`, `and`, `or`, `not`, `on` or `having` that nothing is compared with. One after an operator, a comma, an opening parenthesis or any other word a value or a name follows (`from`, `set`, `limit`, `in`, …), and one that is part of a name (`` logs_${year} ``), is an operand, and no clause.

### 4.5 `EffectDecline`

```ts
interface EffectDecline {
  declined: string                           // e.g. "effects-plugin:trpc:procedure-query"
}
```

`null` says "not mine". A decline says "mine, and I will not say which effect": the call has the library's shape, but the plugin cannot classify it soundly. The official plugins decline these shapes:

| Plugin | Call | `declined` | Why it cannot classify |
|---|---|---|---|
| `effects-trpc` | a call of three or more segments ending in `.query()` whose chain starts from a name that is `procedure` or ends in `Procedure`, or reads `procedure` straight off its root, in a file that imports a tRPC client | `effects-plugin:trpc:procedure-query` | the router's builder (`publicProcedure.input(schema).query(resolver)`) is spelled like a client call (`client.user.byId.query()`), and only its chain tells it apart |
| `effects-prisma` | `$queryRaw`, `$queryRawUnsafe`, `$queryRawTyped`, `$executeRaw`, `$executeRawUnsafe` or `$runCommandRaw` called on a receiver, or MongoDB's `<client>.<model>.aggregateRaw` through the delegate checks of §5.4, in a file that imports Prisma, whose text the call does not spell or does not say what it does (§8.10) | `effects-plugin:prisma:raw-query` | a raw query — SQL, a MongoDB command for `$runCommandRaw`, or a pipeline that can end in `$out` or `$merge` for `aggregateRaw` — can read or write, and only SQL the call spells says which. MongoDB's `findRaw` only reads and is `db.read` |
| `effects-drizzle` | `.execute(statement)`, or a SQLite driver's `.run` / `.all` / `.get` / `.values`, with an argument, on a receiver whose name mentions a Drizzle client word (`db`, `tx`, `database`, `conn`, …), matched word-wise as for the confidence tier (§5.4), in a file that imports Drizzle, whose text the call does not spell or does not say what it does (§8.10) | `effects-plugin:drizzle:raw-sql` | raw SQL can read or write, and only a statement the call spells says which |
| `effects-typeorm` | `query(sql)` and the `sql` tag of a repository, a manager, a data source, a query runner or an entity, whose text the call does not spell or does not say what it does (§8.3) | `effects-plugin:typeorm:raw-query` | raw SQL can read or write, and only a statement the call spells says which |
| `effects-typeorm` | `execute()` on a query builder placed by its name alone with no write or relation among the calls after it, or declared as the `QueryBuilder` every builder extends (§8.3) | `effects-plugin:typeorm:query-builder` | `execute` runs whatever the builder was made to build, which nothing before it says |
| `effects-redis` | `EVAL`, `EVALSHA` and `FCALL` (§8.5) | `effects-plugin:redis:script` | a script can read or write any key it is handed |
| `effects-redis` | a command the source does not spell: `call` or `callBuffer` with a first argument that is no literal, node-redis's `sendCommand([…])` and a transaction's `addCommand([…])`, ioredis's `pipeline([…])` and `multi([…])`, and a container whose subcommand is no literal (§8.5) | `effects-plugin:redis:command` | the command, and so what it does, is not in the callee |
| `effects-kysely` | a statement Kysely's `sql` tag or `sql.raw` builds and runs or compiles in place, and a `CompiledQuery.raw`, whose text does not say what it does (§8.8); `execute` or `compile` on a `const` holding what the tag or `sql.raw` built, or declared `RawBuilder` | `effects-plugin:kysely:raw-sql` | the text is not a string or a template, a substitution opens it, it holds a second statement, the dialects Kysely runs on read it apart, or its first keyword reads or writes either way (`with`, `explain`, `call`, `select … into`); and a statement run off a `const` is written where the plugin does not see it |
| `effects-sql` | a statement a driver's object is handed, or a prepared one it runs, whose text the call does not spell or does not say what it does (§8.12), on a receiver the source declares to be the driver's | `effects-plugin:sql:statement` | a statement can read or write, and only its text says which |
| `effects-mongodb` | `command` and `runCursorCommand` of a database the source declares to be the driver's (§8.13) | `effects-plugin:mongodb:command` | a command can read or write, and its document names it |
| `effects-supabase` | `rpc(name, args)` of a client, without `{ get: true }` (§8.15) | `effects-plugin:supabase:rpc` | a function of the database's can read or write, and nothing at the call says which |
| `effects-aws` | `send(command)` of a client the source declares to be the SDK's, whose command is no construction the call shows (§8.14) | `effects-plugin:aws:command` | the command is what says what is asked for |
| `effects-aws` | `ExecuteStatement` of DynamoDB, of RDS Data and of Redshift Data whose text the call does not spell or does not say what it does, and what runs several statements at once (§8.14) | `effects-plugin:aws:statement` | a statement can read or write, and only its text says which |
| `effects-node` | `fs.open(path, flags)` whose flags are no string the call spells (`fs.constants.O_RDWR`) | `effects-plugin:node:open-flags` | the flags say whether the file is opened to be read or written |
| `effects-node` | `process.on(event, …)`, `once`, `addListener`, `prependListener` and `prependOnceListener` whose event the call does not spell (`for (const signal of signals) process.on(signal, stop)`) | `effects-plugin:node:process-event` | a signal is handled and any other event is not one |

The tRPC decline is keyed on the call's chain, which its `target` keeps: `publicProcedure.input(schema).query(resolver)` is `publicProcedure.input.query`, and `t.procedure.query(resolver)` reads `procedure` straight off its root. These are the names tRPC's documentation and create-t3-app give a base procedure, and the naming convention `framework-trpc` reads a procedure by, applied here after a leading `this` is stripped: a client reached as `this.trpc…` reads like any other, so `this.adminProcedure.input.query` is declined where `framework-trpc`, which never takes `this` for the instance, reads no procedure. Only a call past the client-import gate and of three or more segments is declined; `protectedProcedure.query(resolver)` has two and is `null`, with no entry. Every other `.query` of three or more segments is a client call whether or not the file imports `@trpc/server`, so a server-side test, a script or a Next.js file that calls a vanilla client beside an adapter import still records it, and so is a `.query` that is not tRPC's: `ctx.db.query(sql)` inside a resolver is `network.rpc` tagged `query:db`, as it always was in a file importing only a client. The convention is restated in each plugin rather than shared: their only common dependency is `@aburi/types`, which holds no library's naming. A base procedure named outside it (`const authed = t.procedure.use(auth)`, then `authed.input(s).query(fn)`) reads as a client call in a file that imports a tRPC client as well; only the binding behind `authed`, which `ClassifyContext` does not carry, would tell them apart. A router key named `procedure` (`client.procedure.list.query`) reads as `t.procedure` does and is declined.

The core records the decline in `stats.declinedCalls[]` (ir-schema.md §2): the plugin, the owner Symbol, the call's `target` and `line`, and `declined` as the entry's `reason`. Without it, a call the plugin chose to leave unclassified and a call no plugin recognized look the same in the IR. `aburi explain` lists a Symbol's entries under `## Declined effects` (markdown-projection.md §7), and `aburi diff` compares the two sides' lists (diff-algorithm.md §6.4), so a call that turns into one no plugin can name is in the report.

`declined` is the plugin's reason, in the plugin's words. Spell it as `derivedBy` is spelled, `effects-plugin:<plugin>:<reason>`, so that a reader can tell which plugin wrote it and two runs over the same code write the same string. It must be a string that is not empty and not only whitespace; any other value fails the run with `scan-plugin-misconfigured`, naming the plugin, when the plugin returns it and whatever a later plugin answers for the call (EP14b). The Document holds it in Unicode NFC, like every string it contains (ir-schema.md §1.2), and quotes it: invariant #19 does not check its spelling.

An answer is a classification or a decline, never both. TypeScript accepts an object carrying `effectId` and `declined` as either member of the union, so the core refuses it at run time: an answer with both keys fails the run with `scan-plugin-misconfigured`, whatever their values (EP14c). Reading it as one of the two would drop the other in silence.

### 4.6 `classifyAccess`

```ts
interface AccessClassification {
  effectId: string
  confidence: 'high' | 'medium' | 'low'
  derivedBy: string
  target?: string                            // the leading part of the access's target the effect is of
  clauses?: readonly string[]                // as an EffectClassification's, §4.4.1
}
```

`process.env.PORT` is an effect and no call, so `classify` never sees it. The language plugin lists what a body reads and writes of the platform without calling it (`BodyExtraction.accesses`, lang-plugin.md §4.4), and the core asks each plugin that has a `classifyAccess`, in config order, until one answers with a classification. It is recorded as a call's is, at the access's line, after the effects of the calls on that line. `target` names the part of the chain the effect is of where the chain reads on into the value: `process.env.HOST` of `process.env.HOST.length`. Left out, it is the whole chain. `clauses` is read as a call's is. `logic` reads an effect's target and clauses and not its id ([`fingerprint.md`](./fingerprint.md) §4.1), so a plugin whose reads and writes of one member have one target tells them apart there, as `effects-node` does with `write`.

An access no plugin claims is in no part of the IR: it is no call, so `calls[]` does not hold it, and `null` is the only way to decline one. `config.suppress` and a plugin's `dropCallees` drop one whose target they name before any plugin is asked, and `config.keep` keeps it, as they do a call. `classifyAccess` is held to `classify`'s rules: synchronous and pure (EP2), timed against the same budget (§5.1.1), its answer held to the manifest's vocabulary, and a throw, or an answer that is no object, read as `null` (§5.1.2).

## 5. Classification Algorithm

### 5.1 first-match-wins

```
for each call in symbol.calls:
  declines = []
  for each effect_plugin in config-order:
    result = effect_plugin.classify(call, ctx)
    if classify threw:
      rethrow an input-contract violation (§4.2) or a fault in the plugin set
      record the throw, and read it as null    # §5.1.2: the next plugin is still asked
    if result is neither null nor an object:
      record it, and read it as null           # §5.1.2
    if result carries both effectId and declined:
      fail the run    # scan-plugin-misconfigured (EP14c)
    if result is an EffectClassification:
      assign call to effects[] with result
      break    # subsequent plugins are not invoked
    if result is an EffectDecline:
      declines += (effect_plugin, result.declined)    # not a match: the next plugin is still asked
  else:
    leave call in calls[]
    record declines in stats.declinedCalls[]
```

Plugins earlier in config order take priority. Placing a project-specific plugin above the standard plugins lets it take precedence.

A decline does not end the dispatch. A plugin lower in the order that does classify the call wins it, and the declines are discarded: the call reached `effects[]`, so no effect is missing (EP14a). Only a call that stays in `calls[]` keeps its declines, one entry for each plugin that declined it.

### 5.1.1 Budget for classify()

The core times each plugin's `classify(call, ctx)` invocation against a **per-call budget**. Default 50ms. A plugin's `dropsCall(call, ctx)` (§7) is timed against the same budget, and an overrun of it is recorded as one of `classify`'s is, under the plugin's name.

- Override: `config.classifyTimeoutMs` (default `50`, min `10`, max `5000`)
  - For plugins containing an SQL parser, raising it to 200-500ms is realistic
  - No per-plugin override (a single config value shared by all plugins)
- Budget exceeded → the classification is **kept**, exactly as if the call had been fast: a classification moves the call to `effects[]` (EP6); a `null` or a decline passes the call to the next plugin in config order (EP4) and leaves it in `calls[]` when no plugin claims it (EP5, EP14). A kept answer meets the vocabulary check like any other (EP1), so an undeclared id ends a strict run whether or not its call was slow. `classify()` is synchronous, so the clock is read after it returns: the work is already done, and discarding the answer would save nothing while making the IR depend on how busy the machine was. A cold first call (module initialisation, JIT, a GC pause) is the usual overrun
- **Overrun recording**: each overrun (plugin, Symbol, budget) is recorded in `stats.effectClassifyTimeouts[]`, and the CLI's scan prints their count as one warning (`N effect-plugin classify() or dropsCall() call(s) ran past the per-call budget; their answers were kept.`)
  - An overrun changes this record and nothing else in the Document: `effects[]`, `calls[]` and every fingerprint are what they would have been had the call been fast. The parse budget is different in kind: a file over `parseTimeoutMs` is left out of the Document altogether (lang-plugin.md §7.1.2)
  - CI can compare `effectClassifyTimeouts` across runs to spot plugin performance regressions
- Plugin implementations must be synchronous: a `classify()` that returns a Promise fails the run (`scan-plugin-misconfigured`)
- A decline costs one small record per declining plugin, kept only if the call stays in `calls[]`; its reason is checked when it is returned, whatever a later plugin answers (EP14b). A plugin can decline every call in a large workspace without a log line per call

The budget does not stop a slow plugin — nothing can interrupt a synchronous call — it names one. A plugin that overruns on every call shows up in the stats, call by call, and the remedy is the plugin's.

An overrun is recorded while an input-contract violation (§4.2) fails the run, and the split is deliberate: a slow classifier still received a well-formed callee and returned a well-formed answer, so the run is sound and `stats.effectClassifyTimeouts[]` records which call was slow. A violated input contract has no such bound: the value was never one the pipeline could produce, so nothing downstream of it is trustworthy. Record what you can account for; fail on what you cannot.

### 5.1.2 A classify() that throws

A throw from `classify()` is a bug in the plugin's own decision, and so is an answer that is no object — `undefined` from a `return null` left out, a number, a string, a list. The run absorbs either at the call (EP3): it reads as the plugin's `null` (EP5). The next plugin in config order is still asked, a call no plugin claims stays in `calls[]`, and the file keeps its Symbols. The Document is the one the plugin would have produced had it returned `null` for that call, but for `stats.effectClassifyFailures[]` ([`ir-schema.md`](./ir-schema.md) §2), which records each one by plugin, Symbol, target and line, so a diff of two stored Documents can still see that an effect may be missing. An object that is malformed — `effectId` beside `declined`, or a decline with no reason — still ends the run (EP14b, EP14c): it claims something the core cannot record, where an answer that is no object says nothing about the call.

- **Said once per plugin**: the first call each plugin throws on or answers with no object, in file order, is one warning, `Plugin <name> threw classifying <target> at <file>:<line>: <what it threw>. Read as the plugin's null; the next plugin is asked.`, or for an answer `Plugin <name> classifying <target> at <file>:<line>: classify() answered <what>, not an EffectClassification, an EffectDecline or null. Read as the plugin's null; the next plugin is asked.` A plugin that did either on more than one call is said again at the end of extraction, `Plugin <name> threw, or answered no object, classifying <n> calls over this run.` Both are said as one thread would say them, at any `--concurrency`.
- **Counted among the scan's incidents**: the CLI says `<n> effect-plugin throw(s) or non-object answer(s) were read as the plugin's null, and the next plugin was asked. Each plugin's first is below.`, then one line per plugin, `    <plugin> (<n>) — <file>:<line> <target>: <what it threw or answered>`. The count is of throws and answers, not of calls: two plugins throwing on one call count twice. `ScanResult.classifyFailures` lists every one, in file order, with the plugin, the method (`classify`), file, Symbol, target, line, whether it threw or answered, and what. A file withdrawn for another fault, one a plugin threw on afterwards included, keeps its own in the list and in the Document, as it keeps its overruns. The exit code is unchanged: the run is sound, and only those classifications are missing.
- **Read by `aburi diff`**: a diff of two stored Documents names each side's `stats.effectClassifyFailures[]` on stderr, as it names a withdrawn file ([`cli-spec.md`](./cli-spec.md) §6.6), and a diff of two refs says each scan's incidents.
- **Not absorbed**: an input-contract violation (§4.2), recognised by its `PluginInputError` code, withdraws the file (EP3a); and a fault in the plugin set ([`lang-plugin.md`](./lang-plugin.md) §7.2) ends the run, as it would repeat on every call. That is `scan-plugin-misconfigured` (a refusal of the plugin's own `pluginOptions`, a `classify()` that returned a Promise), `vocab-undeclared` (a refusal through `ctx.registry`), `invalid-language-id` and `plugin-init-failed`.

A `classifyAccess` (§4.6) that throws or answers with no object is absorbed the same way and said apart: `Plugin <name> threw classifying a read or a write of <target> at <file>:<line>: …`, `<n> effect-plugin classifyAccess() throw(s) or non-object answer(s) were read as the plugin's null` among the incidents, and `method: "classifyAccess"` in `ScanResult.classifyFailures`. It may cost an effect, so `stats.effectClassifyFailures[]` holds it.

A thrown value that is not an `Error` is absorbed the same way, and described as it is when it withdraws a file ([`lang-plugin.md`](./lang-plugin.md) §7.2); an `Error` whose `code` or `message` throws when read is described as `a thrown object that threw again when read`.

### 5.2 Why multiple classification is disallowed

There is a temptation to record `prisma.invoice.create` as both `db.write` (core) and `x-prisma:invoice.create` (Prisma detail), but currently:

- The IR's `Symbol.effects[]` grows complex (differing ids side by side for the same target/line)
- The diff report's ordering conventions break down (which one is canonical?)
- The comprehension load on consumers rises

A single effectId is adopted via first-match-wins. Multiple classification remains an option for a future release via a separate field (`Effect.aliases?: string[]`) — see the [roadmap](../roadmap.md).

### 5.3 Expressing "do not classify" in a higher-priority plugin

Priority control such as "the Prisma plugin should return `x-prisma:create` instead of `db.write`, so place it above the generic plugin that returns core db.*" is done via config order.

Conversely, when a higher-priority plugin wants to defer specific calls to lower ones, it returns `null` and the call flows down. A decline flows down in the same way. The difference is what remains when no plugin below claims the call: after a `null` nothing remains, and after a decline the plugin's reason remains in `stats.declinedCalls[]` (§4.5).

### 5.4 Receiver identification and confidence

A method name is not a library. `delete`, `create`, `update` and `select` are shared vocabulary across `Map`, `Set`, the DOM, RxJS stores and every HTTP router, so a classifier that recognizes a call by its terminal alone will attribute other libraries' calls to its own.

The file-level import gate does not settle this. It answers "does this file use the library", which a file is free to answer yes to while most of its calls belong to something else — an Express router beside its Drizzle queries, a `Map` cache beside a Prisma client. A gate that a mixed file passes wholesale cannot be the last word for the individual calls inside it.

A plugin that matches on shared vocabulary therefore weighs four more things before it commits:

1. **Argument shape.** The library's own signatures rule out collisions for free: no Prisma delegate method and no Drizzle query-builder root takes a bare literal, which is exactly what `router.delete("/users/:id", handler)` opens with. A first argument the library's API could never take is `null`, not a low-confidence effect; `hasLiteralFirstArgument` from `@aburi/plugin-registry/plugin-input` is the shared reader for that literal. A missing argument can be the same signal, but only where a plugin names it per method: Drizzle's `insert`, `update` and `delete` require a table and its `transaction` and `batch` a callback or a statement array, and a zero-argument call to any of them is `null` whatever the receiver. That floor is not the overflow of item 4 turned around. A zero-argument `batch()` / `transaction()` / `update()` / `delete()` has named owners other than the library (Firestore's `batch()`, an unmanaged Sequelize or Knex `transaction()`, an Active Record model's `user.delete()`, a class's own method), where an overflow has none; and a miscount can only reach zero from a comment-only argument list (`db.transaction(/* cb */)`), source that does not run, where a miscount above the maximum is open-ended. It does not claim the source is valid: broken source and another library's call are not separable from the callee string, and recording a phantom `db.write` or `db.transaction` is the costlier mistake, as withdrawing the file over a zero-argument `transaction()` or `batch()` was. There is no shared reader for it; a plugin reads the floor from its own method table, beside the maximum of item 4, and checks `argumentCount` against it.

2. **Model name.** Drizzle's `this.db.delete(table)` has a Prisma delegate's shape, `<client>.<model>.<verb>` with `this` as the client and `db` as the model. A Prisma model is named after a table, so `effects-prisma` answers `null` for a model segment that is exactly a word an ORM binds its client to, its own client words (`prisma`, `db`, `database`, `orm`, `tx`, `trx`) and Drizzle's (`drizzle`, `conn`, `connection`), unless the segment in front of it names a Prisma client (item 3): `this.db.delete` is Drizzle's, and `prisma.tx.create` writes to a `Tx` model. Plugins are asked in config order and the first claim wins (EP4), so the wrong plugin's `medium` claim would otherwise hide the right one's `high`. The model is matched exactly and the client in front word-wise, so `txLog` and `ormMapping` are models, and so is `connection` in `this.prismaService.connection.findMany`: a real write left unclassified is the failure with no trace (item 4). The cost of that is a client word behind a binding that mentions one, `this.dbService.db.delete(table)`, which in a file importing both is still Prisma's. `effects-drizzle` mirrors it from the other side: a client segment no Drizzle client word names, with a segment in front of it that names an ORM's client (Drizzle's words and `prisma`, word-wise), is a delegate's `<client>.<model>.<verb>` and answers `null` unless a Drizzle type declares the receiver, so `prisma.user.delete(…)`, `tx.user.update(…)` and `this.prismaService.user.delete(…)` reach `effects-prisma` whichever plugin is listed first, while `this.db.delete(table)` and `ctx.db.update(table)` name a Drizzle client in the client segment and are Drizzle's. TypeORM's receivers share both shapes, `this.usersRepository.update(id, dto)` and `this.dataSource.manager.delete(User, id)`, so both plugins step aside for them: a receiver declared with a class `typeorm` exports, or with a workspace class that inherits the member called from one (`inheritedFrom`, §4.3), and, in a file whose import of the leading name or whose imports reach `typeorm` or `@nestjs/typeorm` (§4.3's gate), a receiver whose segment is named as TypeORM names its receivers (§8.3) and that no Prisma client stands in front of (`prisma.manager.update(…)` writes to a `Manager` model). Any other type declared for the receiver changes nothing: `this.usersRepository.delete(id)` beside `usersRepository = new UsersRepository()`, a class the scan cannot find, is no more Prisma's than one with no type, though `effects-typeorm`, which a type decides, leaves it in `calls[]`. A receiver declared with a plugin's own type stays that plugin's whatever it is called (`this.usersRepository.findMany()` beside `usersRepository: Prisma.UserDelegate`), and a file that reaches no TypeORM keeps every name. The three plugins read the names, the gate and the declared classes from one place, `declaredByTypeorm` and `namedForTypeorm` in `@aburi/plugin-registry/plugin-input`, so they cannot drift apart. `effects-typeorm` places a receiver only by what the source says it is or by those names, and steps aside for a name behind a Prisma client word, so it claims no shape the other two read. A root built on a CTE (`db.with(sq).select()`, target `db.with.select`) reads its client one segment further back, past `with` or `$with`, and the CTE's call it is read off is no dynamic receiver of its own, so it is tiered as `db.select` is.

3. **Receiver name.** The segment holding the client (`prisma` in `this.prisma.user.create`, `db` in `db.select`) is matched word-wise against the plugin's own vocabulary of client binding names — `identifierWords` / `identifierMentions` in the same module, so `prismaClient` and `readReplicaDb` match while `feedback` does not match `db`. Keep the vocabulary to words that actually separate a client from everything else sharing the verbs: `client` matches `apiClient` and `httpClient`, whose `<client>.<resource>.<verb>` shape is a Prisma delegate's exactly, so an entry like that hands the collision the top tier instead of catching it.

4. **Argument count.** Read the arity off the library's own vocabulary table rather than flattening it to a constant — Postgres' `selectDistinctOn(columns, projection)` and `transaction(callback, config)` take two — and treat an overflow as evidence, not proof. `CallCandidate.argumentCount` is a syntactic count, and a classifier reading it as a signature is reading it for more than it promises; a miscount that drops the call erases a real effect and logs nothing, which is the one failure mode with no trace.

The last two set the **tier**, they do not gate the classification:

| signal | outcome |
|---|---|
| receiver names a client binding, arity fits | `confidence: "high"` |
| receiver is a name the plugin cannot place | `confidence: "medium"` |
| `dynamicReceiver` (a collapsed expression) | `confidence: "medium"`, whatever it is spelled |
| more arguments than the method takes | `confidence: "medium"` |

`medium` rather than `null` because the two cases behind an unrecognized name — a client under a house naming convention, and an unrelated object of the same shape — are not separable from the callee string, and effect plugins never see the AST (§6.1): the binding that would separate them reaches a plugin only where `CallCandidate.receiverType` carries it. Dropping the first is as wrong as claiming the second at the tier a hand-annotated effect gets, so the uncertainty is recorded instead of resolved by guessing. This is the same tier `@aburi/framework-express` assigns a route that matches the shape without an import anchor.

A plugin whose vocabulary is its own — a `@Controller` decorator resolved back to the framework's package — has nothing to disambiguate and stays at `high` on shape alone. A `$`-prefixed name the library owns outright is close to that, but not the same thing: the receiver still decides whose `$transaction` it is.

**Receiver type.** Where the language plugin reads the type a receiver is declared with (`CallCandidate.receiverType`, lang-plugin.md §4.4), a match identifies the receiver as a recognised name does: `this.events.emit(…)` beside `constructor(private events: EventEmitter2)` is `EventEmitter2`'s `emit` whatever the field is called, and so is `bus.emit(…)` beside a parameter `bus: EventEmitter2`. A plugin that compares it does so against what the file's imports bind — the class's own name, the local an aliased import gives it, `<namespace>.<class>`, or the local of a default import where the module exports the class as its default — never against a spelling it expects, so a homegrown class of the same name, or one from another module, is not taken for the library's. A match is `high` on its own, and `receiverTypeFromMatchingModule` reads the binding through `ImportEdge.origins`, so a type a workspace barrel re-exports from the library matches as well. The field's absence is no evidence either way. Where a plugin's names are as telling as a type, as `eventEmitter` is for `effects-nest`, the name check comes first: a receiver both checks place keeps the name's tag, and a type that binds something else does not veto the name. The type is the receiver's, the object the method is called on, and for a Prisma delegate call that is the delegate: `this.store.user.findMany()` names `this.store.user`, which no declaration types, so `store: PrismaClient` places `this.store.$transaction(…)` and the raw queries by its type, while the delegate call is graded by the name `store`, `medium` where the file imports Prisma. A delegate call is placed by type only on a receiver declared as the delegate, `this.users.findMany()` beside `users: Prisma.UserDelegate`.

**Another API's type.** A type can also rule a receiver out. `this.sessions.delete(id)` beside `private sessions = new Map<string, string>()` and `dbCache.delete(id)` beside `const dbCache = new Map()` are no client's, whatever the file imports and however the receiver is named. So once the import gate has let the file through, `effects-prisma` and `effects-drizzle` answer `null` for a receiver declared with a collection or a store the platform provides (`Map`, `Set`, `Headers`, `Cache`, `IDBObjectStore`), before its name is asked.

A type a package outside the workspace is known to export (`ImportEdge.external`), or a workspace class that inherits the member called from such a package's class (`inheritedFrom`), is weaker evidence. It is most often another API's, as `conn: PoolConnection` from `mysql2` is, but a private package can export the library's client under a type of its own (`type DB = NodePgDatabase<typeof schema>` in `@company/db`), and nothing in the workspace says which. There the import gate places nothing: a receiver whose name says no client is left alone, and one whose name does (`db.update(users)` beside `db: DB`) is recorded at `medium`. `effects-drizzle` declines no raw SQL on such a receiver, since every driver's connection has an `execute`. A type that leaves the question open changes nothing: one a workspace module declares, the file itself included (`type Db = typeof db`), one whose import leads nowhere the scan can tell, a path alias it could not resolve among them, and one named for the library in another package, as a wrapper names its client (`PrismaService` from `nestjs-prisma`). What the receiver is read off says less. An SDK's resources read like models, so `stripe.customers.create(…)` beside `const stripe = new Stripe(key)` and `openai.chat.completions.create(…)` beside `new OpenAI()` are left alone (`receiverRootType`), but a framework's object can hold the client, so `fastify.prisma.user.findMany()` beside `fastify: FastifyInstance` is still placed by the name `prisma`. `otherApiOfReceiver` and `otherApiOfType` in `@aburi/plugin-registry/plugin-input` answer both, `platform` or `package`. The other plugins place a receiver by its type alone where it has one (§8).

**The workspace's own method.** A call whose receiver is declared with a class the workspace declares, where that class or a workspace class it extends declares the member called, never reaches an effect plugin: it is the class's method, which call resolution takes, and what the method does reaches the caller by propagation. `this.usersService.create(dto)` beside `constructor(private usersService: UsersService)` resolves to `UsersService.create` though the controller imports a Prisma type, and `this.repo.update(id, dto)` to the repository's `update` though it imports `drizzle-orm`. The core reads the class from the file's candidates or, through the import that binds the type, from the module that declares it, re-exports and `export *` followed. A member the class inherits from a package is the library's, so `this.prisma.$transaction(…)` on a `PrismaService` that extends `PrismaClient` is still classified; such a call carries the package class it inherits the member from as `inheritedFrom` (§4.3). So is a call of a member the class gives a value that is no method, `insert = raw.insert.bind(raw)`, which call resolution does not take, though it carries no `inheritedFrom`. So is a call on a receiver declared with a type alias (`type Db = typeof db`), which declares no member of its own and carries no `inheritedFrom`.

A config can still say such a method is a library's: the `request` of the class a generated API client sends through is the workspace's, and `requestFunctions` names it as one that sends a request (§8.1). A plugin whose options do so sets `readsWorkspaceMethods`, and is then asked to classify these calls, each marked `workspaceMethod`. It answers for the methods its options name and `null` for every other, since nothing else says a method the workspace declares is not what it is declared to be. No `dropsCall` is asked about them.

**The workspace's own function.** A call through a member of a module or an object can be one of the workspace's by the path it writes: `billing.charge(id)` beside `import * as billing from "./billing"`, or beside an import of an object that holds a `charge`, written in it or declared by the workspace class it is made from. Its receiver has no declared class for the rule above to read, and it may still be a library's to a plugin that knows the library by a name and a text (`db.query("SELECT 1")`, §8.12), so every plugin is asked, and the call carries `workspaceMember` (lang-plugin.md §5.1). A plugin that would place such a call by its receiver's name alone answers `null`: `stripe.retrieveSubscription(id)` beside `import * as stripe from "./lib/stripe"` is that module's function, and what the function does reaches the caller by propagation.

**A choice.** A call can be made on one of two values, `(trx ?? db)("users")`, which is how a function joins a transaction it may be handed. The language plugin says what the call is made on for each side (`CallCandidate.choices`, lang-plugin.md §4.4), and the core asks the plugins of the call on each side in the order written, every field above settled for that side alone, then of the call as the source writes it. The first plugin to take one gives the effect, whose target is the one the source writes, `<computed>` here. A side `suppress` names is passed over, and a plugin that declines the call on several sides for one reason declines it once.

## 6. Cooperation with Language Plugins

### 6.1 Information reaching the effect plugin

Once the language plugin's `walkBody` returns a `CallCandidate`, the core routes it to each effect plugin. Effect plugins never access the AST.

### 6.2 Invocation relative to owner Symbol determination

Some effect plugins make decisions that depend on the owner's `extKind` (already determined by the framework plugin) — e.g. NestJS lifecycle is only meaningful inside `framework:nestjs:provider`.

Therefore the extraction order is (see [`lang-plugin.md`](./lang-plugin.md) §5.3):

```
extractSymbols → framework.classifySymbol → walkBody → effects.classify
```

By the time an effect plugin is invoked, owner.extKind has been determined.

### 6.3 The same call never has multiple owners

A call_expression belongs to a single owning Symbol (nested anonymous functions are absorbed into the parent, [`ir-schema.md`](./ir-schema.md) §3.3). Effect plugins never face ambiguity in identifying the owner.

## 7. Drop Additions by Logger-Oriented Plugins

A plugin adds calls to the core's drop-list category C ([`drop-list.md`](./drop-list.md) §5.2) in two ways, each on the plugin object (§4.1; the manifest has no such field):

- `dropCallees: string[]`: callee prefixes, matched as `config.suppress` matches its entries, so `["myLogger"]` drops `myLogger.info(...)` and `myLogger(...)`. A prefix names a spelling: it fits an object the workspace calls by one name everywhere, and none of the names an instance is given.
- `dropsCall(call, ctx): boolean`: asked of each call, with the `ClassifyContext` `classify` is handed, for a receiver a prefix cannot name: `log.info(...)` beside `const log = pino()`, `this.logger.warn(...)` beside a `logger` declared with winston's `Logger`, `span.end()`. `true` drops the call.

The core asks after the prefixes and before any plugin's `classify`: for each call no prefix drops and `config.keep` does not keep, it asks every plugin that has a `dropsCall`, in config order, until one answers `true`. A call one of them drops is in neither `effects[]` nor `calls[]`, and no plugin is asked to classify it, whichever plugin is listed first: a drop is category C, which comes before classification (drop-list.md §7, level 3). A call of the workspace's own method (§5.4) is not asked about, as it is not classified: it calls the workspace's wrapper around a logger, and the edge to the wrapper is the caller's, while the calls inside the wrapper are each asked about. `config.keep` wins over both kinds, so `keep: ["logger.audit"]` keeps `logger.audit(...)` whatever a plugin would answer, and `dropsCall` is not asked about it.

`dropsCall` is held to `classify`'s rules: it is synchronous and pure (EP2), it is timed against the same budget (§5.1.1), and a Promise fails the run with `scan-plugin-misconfigured`, naming the plugin (EP22b). A throw, or an answer that is not a boolean, is absorbed at the call as §5.1.2 absorbs `classify`'s (EP22d): it reads as `false`, so the next plugin is asked and a call none drops goes on to be classified. Input-contract violations and faults in the plugin set are not absorbed, as for `classify`.

- **Said once per plugin**, apart from its `classify` failures: `Plugin <name> threw deciding whether to drop <target> at <file>:<line>: <what it threw>. Read as false; the next plugin is asked.`, or for an answer `Plugin <name> deciding whether to drop <target> at <file>:<line>: dropsCall() answered <what>, not a boolean. Read as false; the next plugin is asked.` A plugin that did either on more than one call is said again at the end of extraction, `Plugin <name> threw, or answered no boolean, deciding whether to drop <n> calls over this run.`
- **Counted among the scan's incidents** on a line of its own, `<n> effect-plugin dropsCall() throw(s) or non-boolean answer(s) were read as false, and the next plugin was asked. Each plugin's first is below.`, then one line per plugin as for `classify`. `ScanResult.classifyFailures` lists each with `method: "dropsCall"`.
- **Not in the Document**: `stats.effectClassifyFailures[]` records `classify`'s and `classifyAccess`'s, as a drop left undone keeps a call and never loses an effect.

A drop-only plugin declares no effects (`provides.effects: []`) and answers `null` from `classify`. `effects-pino`, `effects-winston` and `effects-otel` are three (§8.6).

### 7.1 Reading a library's calls

A plugin that drops a library's calls and one that classifies them ask the same question of a receiver, and `@aburi/plugin-registry/library-calls` answers it for both, `effects-sql` and `effects-mongodb` among them. `isLibraryCall` in `@aburi/plugin-registry/library-calls` answers whether a call is a library's, given a model of the library: its modules, the roles its objects play and what each member of a role gives back, and the names its objects go by. A call is the library's where its receiver is one of the library's objects, or where it calls a function a library module exports (`pino()`, `createLogger(…)`, `isSpanContextValid(…)`). The receiver is read as §8.5 reads a Redis client, and the first source that says anything about it decides:

| receiver | read from |
|---|---|
| a type a library module exports, or a workspace class that inherits the member called from a library class: `this.logger.info(…)` beside `logger: PinoLogger`, `this.info(…)` in `class AuditLogger extends PinoLogger` | `receiverType`, through the import that binds it, then `inheritedFrom` (§4.3) |
| a library module, or what a call into one gives back, through the members that give back another of its objects: `pino.destination(…)`, `trace.getTracer("api").startSpan(…)`, `log.warn(…)` beside `const log = pino().child({ module })` | the import that binds the chain's leading name to a library module, the module's own name for it (`ImportEdge.origins` and `originNames`) included, and `receiverCall` (lang-plugin.md LP20n9) |
| what an imported name holds: `logger.info(…)` beside `import { logger } from "./lib/logger"`, where `lib/logger.ts` writes `export const logger = pino()`, and the objects its members give back | `ImportEdge.values` (§4.3) |
| a name that says it is one of the library's objects, beside a method that object has, where nothing above places it and no import binds the chain's leading name: `span.setAttribute(…)` in the callback `startActiveSpan` hands its span, `this.logger.info(…)` beside an untyped field, one a function of the workspace initializes included | the receiver's chain, where the file reaches the library, if only through a workspace module it imports another name from (`import { tracer } from "./tracing"`): §4.3's gate for the chain's leading name is not `null` |

A name an import binds is what the import's module declares it to be, which only `ImportEdge.values` says, so it is never placed by its name: a namespace (`log.warn(…)` beside `import * as log from "./logging"`), another package's object (`logger.info(…)` beside `import { logger } from "firebase-functions"`, in a file that imports pino too), and a wrapper of the workspace's declared beside the library (`logger.error(…)` beside `import { logger } from "./logging"`, where `logging.ts` writes `export const logger = new AppLogger()`) are not the library's. A wrongly dropped call leaves no trace, so a name the source does not say more of is left in `calls[]`.

A member of a member is read the same way: `supabase.storage.from(…)` is a call on what `storage` of a client holds, so where nothing says what the receiver is, what its chain starts from does, a name, a field of `this` or a client made in place, by its type or by the call that made it or that it waited for (`receiverRootType`, `receiverRootCall` and `receiverRootAwaitedCall`, lang-plugin.md LP20n16). A chain that starts from what a function of another package gives, or from a name of a type of another package's, is not placed by that name whatever it is: `client.from("a").select()` and `client.auth.signOut()` beside `const client = createClient()` of `redis`. A member further along may still hold one of the library's, `req.io` beside `req: Request`, so its name does place it.

A member of an object is followed only where the model says what it gives back, so a chain leads through `tracer.startSpan(…)` to a span and through `logger.child(…)` to a logger, while `tracer.startActiveSpan(name, fn)`, `context.with(ctx, fn)` and `context.active().getValue(key)` give back the caller's value: `order.save()` beside `const order = tracer.startActiveSpan("checkout", () => newOrder())` is not the library's, though the call that made `order` is. Anything a library module exports is the library's, so a call of it or on it is the library's whether or not the model names it; a chain leads past it only through what the model says.

A drop leaves no trace: a call wrongly dropped is in neither `effects[]` nor `calls[]`, where one wrongly classified is still in the Document. So a name alone places a receiver only beside a method of the object it names (`span.end()`, never `span.add(…)`), never through a computed member (`dynamicReceiver`) or in a `new` expression, and never where a type, a call or an imported value says what the receiver is: `this.logger.info(…)` beside `logger: Logger` from `@nestjs/common` stays in `calls[]` in a file that imports pino, as `this.cache.add(key)` does in one that imports winston.

Three more readers of the same module answer a plugin that classifies:

- `libraryReceiverOf(call, imports, origin, model)` gives the object the call is made on: its role, and whether only its name says so (`byName`), which is a `medium`. `isLibraryCall` is whether there is one. A call that made the receiver is followed back through what it was itself made on (lang-plugin.md §4.4, `receiverCall`), and one it awaits as one it does not (`receiverAwaitedCall`), since the model says what each member's promise gives.
- `libraryCalleeOf(…)` gives the object the call calls, for one that is itself a function: `` sql`select 1` `` beside `const sql = postgres(url)`, read by `calleeType`, `calleeCall` and `calleeAwaitedCall`.
- `receiverMaker(call, imports, origin)` gives the call that made the receiver, in the file or in the module an import takes it from, where a plugin's answer is in what that call was handed: `db.collection("users")` for `users.insertOne(user)`. One another module makes is written in that module's names, so it is marked `localHead`, as are the calls it is made on: none of its names is an import of the file's.

What a promise's `catch` or `finally` gives back is read as what the promise gives.

A model lists the members of each role, and `unlisted(role, member)` says the rest where a library has more than a list can hold: every resource of the Stripe API, every service of the AWS SDK. A role is a string, so that function may put in it what a later answer needs, as `resource:checkout.sessions` does.

A model with `gates` says, for each name and the method called on it, under which of §4.3's gates it places a receiver. A name an import binds is then placed as well where the module it comes from imports the library, unless what is called is a function of the workspace's (`workspaceMember`, §5.4), which only a model with `readsWrappers` takes for the library's. So is a `const` a function of the workspace initializes: a plugin whose methods need a statement, or whose names are rare, trades a wrong claim at `medium` for an effect that would leave no trace. Such a model also:

- places what a function of the workspace gives, and a member of it, by the function's name: `getPool().query(text)`, `getStripe().charges.create(…)`;
- takes a member it does not list to say nothing of what it gives back, so that the receiver's name still does, where one without gates takes it for another library's;
- leaves alone what is another package's, whatever it is called: what that package's function gives, `const client = drizzle(pool)`, and what a call gives that is made on such a value or on one of another package's type, `users` of `const users = db.collection("users")` beside `db: Firestore`. `promisify` of `node:util` gives back a function that is as much the library's as the one it is handed, so it says nothing.

A name says less of something called than of a receiver: `dbClient` is a client, where `buildQuery` and `logSql` send nothing. A model says with `called` which names it takes a callee by. A callee that is a member of anything but `this` is named for what it does there, `mongo.db("app")`, so it is taken by its name only where the model says how with `calledMember`: `ctx.knex("users")`.

A library whose users declare classes of their own on it has a role for the class and one for its instances, and a model's `instances` gives the second for the first. A workspace class that extends what the library exports as the instances' class then plays the class's role itself (`User.findAll()` beside `class User extends Model`), and `new Order()` of a class a name holds is an instance (`const Order = sequelize.define("Order", …)`), in the file or in another module.

A library whose object is itself called for another, as Knex's instance is for a query, says with a model's `results` which role calling each gives (`{ knex: "query" }`). `q.update(row)` beside `const q = store("users")` is then the library's wherever `store` is, by its type, by the call that made it or by what the module it is imported from holds, whatever either is named. The same is read of a name another module holds the result in (`ImportEdge.results`, lang-plugin.md §5.1). Without `results`, what such a call gives goes by its name alone.

A plugin that drops calls sets no gates. What a function of the workspace promises then goes by its own name (`const logger = await getLogger()`), and a value of a class a variable of the file holds does not (`const AppLogger = withAudit(Base)`).

## 8. Official Effect Plugins

| plugin | example recognized callees | main effect ids |
|---|---|---|
| `@aburi/effects-nest` | `EventEmitter2` / `eventBus` `.emit(...)` and `.emitAsync(...)`, the same on a field declared as `EventEmitter2` and in a class that extends it, and `@nestjs/cqrs`'s `EventBus` `.publish(...)` / `.publishAll(...)` (§8.9) | `event.publish` |
| `@aburi/effects-prisma` | `prisma.*.{find*,create,update,upsert,delete}` | `db.read` / `db.write` |
| `@aburi/effects-drizzle` | `db.select().from(...)` / `db.insert(...)` | `db.read` / `db.write` |
| `@aburi/effects-kysely` | a client's `selectFrom` / `insertInto` / `updateTable` / `deleteFrom` / `replaceInto` / `mergeInto`, `transaction()` / `startTransaction()`, its `schema`'s changes, a `Migrator`'s runs, and raw SQL the `sql` tag runs, read by its first keyword (§8.8) | `db.read` / `db.write` / `db.transaction` / `db.migration` |
| `@aburi/effects-typeorm` | a `Repository`'s and an `EntityManager`'s `find*` / `save` / `update` / `delete` …, `transaction`, a query builder's `getMany` / `execute`, a query runner's transaction and schema changes, and an Active Record entity's `save` (§8.3) | `db.read` / `db.write` / `db.transaction` / `db.migration` |
| `@aburi/effects-mongoose` | a model's `find*` / `create` / `update*` / `delete*` …, a query changed to another operation along its chain, a document's `save`, a connection's `transaction` and a session's `withTransaction`, typed, injected, made in the file or imported, or named as Mongoose names them (§8.7) | `db.read` / `db.write` / `db.transaction` / `db.migration` |
| `@aburi/effects-sql` | a statement handed to a driver with no ORM between, read by its first keyword: `pool.query("…")` of `pg`, `connection.execute("…")` of `mysql2`, a `` sql`…` `` of `postgres` or Neon, `db.prepare("…").run()` of `better-sqlite3` and `node:sqlite` (§8.12) | `db.read` / `db.write` / `db.transaction` / `db.migration` |
| `@aburi/effects-mongodb` | the `mongodb` driver's `collection.find(…)` / `insertOne` / `updateMany` / `deleteOne` …, `createIndex`, a session's `withTransaction` and a GridFS bucket's streams (§8.13) | `db.read` / `db.write` / `db.transaction` / `db.migration` |
| `@aburi/effects-knex` | a statement built with Knex, one effect however many calls build it: `db("users").where(…)`, `db("users").insert(…)`, with `db.raw(…)`, `db.transaction(…)`, `db.schema`'s changes, migrations and seeds (§8.19) | `db.read` / `db.write` / `db.transaction` / `db.migration` |
| `@aburi/effects-sequelize` | a model's `findAll` / `create` / `update` / `destroy` …, an instance's `save` and its associations' methods, `sequelize.query(…)` and `transaction`, `sync`, and a query interface's changes (§8.20) | `db.read` / `db.write` / `db.transaction` / `db.migration` |
| `@aburi/effects-messaging` | a KafkaJS producer's `send`, a consumer's `subscribe` and `run`, an AMQP channel's `publish` / `sendToQueue` / `consume` (§8.21) | `queue.publish` / `queue.consume` |
| `@aburi/effects-supabase` | a Supabase client's `from("users").select(…)` / `insert` / `update` / `delete`, its storage, its edge functions, its users and its realtime channels (§8.15) | `db.read` / `db.write` / `storage.read` / `storage.write` / `network.http` / `network.ws` |
| `@aburi/effects-aws` | the command a client of the AWS SDK is sent, `s3.send(new PutObjectCommand({ … }))`, a method of a whole client, `new S3({}).putObject(…)`, and of version 2's (§8.14) | `storage.read` / `storage.write` / `db.read` / `db.write` / `db.migration` / `db.transaction` / `queue.publish` / `queue.consume` / `event.publish` / `email.send` / `network.rpc` / `network.http` |
| `@aburi/effects-stripe` | a method of any resource of the Stripe API, `stripe.charges.create(…)`, and what the browser's client confirms (§8.16) | `network.http` |
| `@aburi/effects-socketio` | what a Socket.IO server, a namespace, a room or a socket emits, and a client's connection (§8.17) | `network.ws` |
| `@aburi/effects-mail` | a message Nodemailer, `@nestjs-modules/mailer`, Resend, SendGrid, Postmark or Mailgun is handed (§8.18) | `email.send` |
| `@aburi/effects-trpc` | `trpc.*.{query,mutate,subscribe}`, the React Query hooks, and the TanStack integration's `queryOptions` / `infiniteQueryOptions` / `mutationOptions` / `subscriptionOptions` | `network.rpc` |
| `@aburi/effects-axios` | `axios.{get,post,put,patch,delete,head,options,request}` and a call of the default instance, `axios(config)`; the same on an instance `axios.create` makes, in the file or imported from another module, under the `baseURL` it was made with, and on the `axiosRef` of NestJS's `HttpService`, whose own methods are read too (§8.2) | `network.http` |
| `@aburi/effects-fetch` | `fetch(...)`, the same through `globalThis`, `window`, `self` or `global`, `undici`'s `fetch` / `request`, the `node-fetch` and `cross-fetch` default exports, `ofetch` and Nuxt's `$fetch` / `useFetch`, `got` and `ky` with their instances, a Hono client's `client.users.$get()`, `openapi-fetch`'s `client.GET(...)`, a client `oazapfts` generates, and the request functions `pluginOptions` names (§8.1) | `network.http` |
| `@aburi/effects-node` | what Node.js itself gives: `node:fs` and `node:fs/promises`, `node:child_process`, `process.env` and `import.meta.env`, `process.exit` and signals, `node:http` and `node:https`, timers, `Date.now()` and `Math.random()`, a `WebSocket`, and the packages that stand in for them, `fs-extra`, `execa` and `ws` among them (§8.11) | `fs.read` / `fs.write` / `process.spawn` / `env.read` / `env.write` / `process.exit` / `process.signal` / `network.http` / `network.ws` / `time.now` / `time.timer` / `random` |
| `@aburi/effects-bullmq` | a `Queue`'s `add` / `addBulk` / `upsertJobScheduler` and a `FlowProducer`'s `add` / `addBulk`, typed, constructed or injected (`@InjectQueue`), and `new Worker(name, processor)` (§8.4) | `queue.publish` / `queue.consume` |
| `@aburi/effects-redis` | an ioredis, iovalkey, node-redis or Upstash client's commands, one at a time or through `multi()` / `pipeline()`, typed, constructed, made by `createClient()` or imported, and its Pub/Sub (§8.5) | `x-redis:read` / `x-redis:write` (core `state.*` is in-process only, so Redis is expressed via plugin extension), `event.publish` / `event.subscribe` |
| `@aburi/effects-pino` | `pino(…)`, a logger it makes and its `child(…)` loggers, in the file or imported from another module, and `nestjs-pino`'s `PinoLogger` (§8.6) | none: drops the calls (§7) |
| `@aburi/effects-winston` | `winston.createLogger(…)`, the loggers it and `winston.loggers` make, the default logger, formats and transports, and `nest-winston`'s logger (§8.6) | none: drops the calls (§7) |
| `@aburi/effects-otel` | `@opentelemetry/api`'s `trace`, `metrics`, `context`, `propagation` and `diag`, `@opentelemetry/api-logs`' `logs`, and the tracers, spans, meters, instruments and loggers they hand out (§8.6) | none: drops the calls (§7) |

`@aburi/effects-trpc` answers each call's `request` as `{ protocol: "trpc", method, path }`: the procedure family its terminal sends (`query` for a query, its hooks and its options, `mutation`, `subscription`) and the procedure's path, the keys between the client and the terminal joined by `.` (`api.post.byId.useQuery()` → `post.byId`). A path holding a key the call does not spell (`api[name].list.query()`) leaves the request out, since it names no one procedure.

Implementation details of each plugin live in their respective READMEs. Every plugin in the table is implemented.

### 8.1 `effects-fetch`

`effects-fetch` classifies a request made through the Fetch API, or through a client's request function, as `network.http` at `high`:

- the global `fetch(…)`, and `globalThis.fetch(…)`, `window.fetch(…)`, `self.fetch(…)` or `global.fetch(…)`, where nothing around the call declares the leading name (`unboundHead`, lang-plugin.md LP20n10): a parameter, a local or an import named `fetch` is not the runtime's, and a name a scope inside the module declares (`localHead`, LP20n11) hides an import of the same name;
- the `fetch` SvelteKit hands the functions it calls, which its documentation has them use in place of the global one: in a Symbol whose `extKind` `framework-sveltekit` set to `framework:sveltekit:` `page-load`, `layout-load`, `page-server-load`, `layout-server-load`, `endpoint` or `action`, a `fetch` read off the first parameter, by a pattern (`load({ fetch })`) or as its member (`event.fetch(…)`), which `headParameter` says (lang-plugin.md LP20n17); in a `reroute` the same, in a `handle-fetch` the same and the `fetch` of its `event`, and in a `handle` and a `handle-error` the `fetch` of the `event` alone;
- `undici`'s `fetch` and `request`, `node-fetch`'s default export and `cross-fetch`'s default and `fetch`, through a named, default or namespace import under any local name, and through a workspace module that re-exports them, renamed or whole (`ImportEdge.origins` and `originNames`, lang-plugin.md §4.8). A CommonJS module's `module.exports` is what `require` binds whole and what a default import binds, so a namespace called whole (`const fetch = require("node-fetch")`) calls the default export, and a default import's member (`import undici from "undici"; undici.request(…)`) is the module's export of that name;
- `ofetch`, by its own name or as `$fetch`, its `raw` and its `native`, imported from `ofetch`, and an instance `ofetch.create(…)` makes, in the file or in the module it is imported from, where `ImportEdge.values` names the package its maker is from, which leaves out one a global `$fetch.create(…)` makes in another module; and a value declared as `$Fetch`, `ofetch`'s own or the one `nitropack` exports for its global, in the file or in the module it is imported from;
- `got` and `ky`, `ky-universal` included, called themselves or by the method's name (`got.post(url)`, `ky.get(url)`), got's `stream` and `paginate`, and an instance `got.extend(…)`, `ky.create(…)` or `ky.extend(…)` makes, from another instance too, in the file or in the module it is imported from, or a value declared `Got` or `KyInstance`;
- in a file whose evidence records `nuxt` or `nitro` (`ctx.frameworks`, §4.3), a `$fetch` nothing around the call declares, and in one that records `nuxt` a `useFetch` and a `useLazyFetch`, which Nuxt's build imports for every file; both by an import from `#imports`, `#app` or `nuxt/app` too, and what `useRequestFetch()` gives back;
- the `$fetch` and the `fetch` of the event Nitro hands a handler, in a Symbol whose `extKind` `framework-nitro` set, read off the first parameter as SvelteKit's is;
- the clients below.

**Typed clients.** A client derived from a server's types or from an OpenAPI document spells its request in its members or in a path template, and sends it through `fetch` far from the call. The client is placed by the call that made it, in the file or in the module it is imported from (`receiverRootCall`, `receiverCall`, `ImportEdge.values`), and its base URL is read from what that call was handed (`args`), `*` where the source does not spell it. A base is unspelled, too, where the options are a name or hold a spread that may add one, and where the client is known by its type alone:

| client | request |
|---|---|
| Hono's, `hc<AppType>(base)` from `hono/client`: `client.users[":id"].$get()` | the terminal's method and the path the members between the client and the terminal spell, a `:id` and a member the source does not spell each `*`, a last `index` left out, under the base: `GET /users/*`. `$ws` is a `network.ws`, `$url` and `$path` send nothing |
| the same where nothing places the client, in a file whose evidence records `hono`: a chain that ends in `$get`, `$post`, `$put`, `$patch`, `$delete`, `$options` or `$head` and is handed no text, `undefined` aside | the same with `*` for its base, at `medium`: a server's module commonly hands out a function that calls `hc` for its own routes |
| `openapi-fetch`'s, from `createClient(…)` or declared as its `Client`, in the file or in the module it is imported from: `client.GET("/users/{id}", init)` and `client.request("get", "/users/{id}", init)`; from `createPathBasedClient(…)` or declared as `PathBasedClient`: `client["/users/{id}"].GET(init)` | the member's method, or the first argument's, and the path with each `{…}` a `*`, under the init's `baseUrl` or else the client's |
| one `oazapfts` generates: `oazapfts.fetchJson("/users", oazapfts.json({ ...opts, method: "POST", body }))`, and `fetchText` and `fetchBlob` | the `method` of the options, or of the object handed to the call that wraps them, `GET` where none is written, and the path under the `baseUrl` of `Oazapfts.runtime(…)` |

**A base and a substitution.** A URL is joined to a base with one `/` between the two. One a substitution opens (`` api.get(`${ADMIN}/list`) ``) says nothing of what leads it: the substitution may hold several segments, or a whole URL that ignores the base. Under any base it is therefore `*/list`, whose `*` stands for any number of segments where it leads and for one anywhere else (endpoint-matching.md §3.1). A base on a host outside the workspace is still written before it, so the request is matched to no route.

**Request functions a config names.** Other generators write the function that sends the request into the workspace (`request(OpenAPI, { method, url })`, `customFetch({ url, method })`), and a hand-written wrapper is one too: the plugin cannot tell it from any other function, and at the `fetch` inside it the URL is a parameter. `pluginOptions["effects-fetch"].requestFunctions` names each: `function`, as a call spells it, or with `module`, the last path segments of the module that exports it, as that module exports it; `url` and `method`, where a call spells them, an argument by its position (`0`) or a member of the object there (`"1.url"`), a `method` may be the method itself (`"POST"`) and is `GET` when left out; and `baseUrl`, what the function puts in front of a path, `*` when left out. A call of the function is then a request at `high`, and the callers of a generated operation reach the route it asks for. The function may be a method of a class the workspace declares, as `this.httpRequest.request({ method, url })` is in a generated class client (§5.4). In the path a `{id}` and a `:id` segment are each `*`. A value of any other shape refuses the plugin at startup ([`config.md`](./config.md) §5.4).

`new Request(…)` builds a request without sending it, and a call through a name nothing above places (any other `fetch` parameter, `http.get`, a `$fetch` in a file that records neither Nuxt nor Nitro) is someone else's API, so both are left in `calls[]`, as is a call through a namespace import of a workspace module (`import * as http from "./http"; http.fetch(…)`) and a name a workspace module passes on through `export * from` a package, neither of which `origins` follows. A workspace function that wraps `fetch` is classified at the `fetch` it calls, and reaches its callers as any effect does, propagated along the calls the resolver links (`effect-propagation.md`), so a route that calls `lib/http.ts`'s `post` carries the `network.http` of the request it makes. Propagation merges a caller's effects by effect and target and keeps one `derivedBy`, so a caller sees one request per effect and target however many callees make one, and `derivedFrom` leads to the functions the rest come from.

`derivedBy` is `effects-plugin:fetch:<METHOD>:<url>`, so a reader sees what was asked of whom:

- `<url>` is the first argument when it is a string literal, or a template's text with each run of substitutions read as one `*` (`` `/api/invoices/${id}` `` → `/api/invoices/*`, `` `${base}${path}?page=${n}` `` → `*?page=*`), its whitespace collapsed to one space and cut to 120 code points plus `...`, as a rule's text is (ir-schema.md §8.2), and `*` for any other value. The `request` carries the URL whole: a cut one would be matched as another request.
- `<METHOD>` is the init's `method` when it is a string. `fetch` upper-cases the six methods the Fetch API normalizes (`DELETE`, `GET`, `HEAD`, `OPTIONS`, `POST`, `PUT`) and keeps any other as written, as the Fetch API sends it. Left unstated it is `GET`, unless the first argument may be a `Request`, which carries a method of its own: it may when it is neither a string literal nor a template.
- undici's `request` takes its options second, or alone in place of the URL, and sends `PUT` for options with a `body` and no `method`, `GET` for options with neither. A lone string or template is the URL, a `GET`. Its method is kept as written. A `path` option replaces the URL's path, so the URL is then `*`, and a lone options object's URL is its `origin` and `path` when both are strings.
- `ofetch` and what Nuxt builds on it upper-case the method in full and read an empty one as none, and join a `baseURL` the call's options write, or else the one its instance was made with, to the URL, unless the URL is already under it. An instance's own `method` is read where its options write one, and is `GET` where they go unsaid. `useFetch` takes a function that gives back the URL (`returnedTextArgs`), and is `GET` where it names no method, whatever its first argument is.
- `got` and `ky` upper-case the method, the name it is called by or else the options'. Got takes its options alone as well (`got({ url, method })`), and never a `Request`, so a URL the source does not spell is a `GET` beside options that state no method, and `*` alone. The URL is under the `prefixUrl` of the options, which version 2 of ky calls `prefix`, or else under that of the instance: of the arguments of the `extend` that made it, the last first, then of the instance that was extended, until `ky.create`, which starts over. Ky's `baseUrl` is resolved against as a link on a page is, so a path with a leading `/` keeps its origin alone. An instance another module made from an instance of its own hands on what the last call was handed, so its base is `*` where that states none.
- The method is `*` where the source does not say it: a `method` that is not a string or is empty, and an init or options that are not an object literal. In one that a spread, a computed key or a `__proto__` can add members to, a member written after the last of those is read (`openObjectArgs`, lang-plugin.md §4.4), so `{ ...init, method: "DELETE" }` is `DELETE` and `{ method: "DELETE", ...init }` is `*`.

`Effect.target` stays the callee, `fetch` or `request` as the call spells it, because it is the string `calls[]` records for the call the effect replaces (ir-schema.md §10). The method and the URL therefore ride in each Effect's `derivedBy` for a reader, and in its `request`: the classification answers `{ protocol: "http", method, url }`, the method and the URL spelled as above, and the core records `{ protocol: "http", method, path }`, the path it reads from the URL (ir-schema.md §9.5). The matcher reads the request ([`endpoint-matching.md`](./endpoint-matching.md)), the `logic` fingerprint reads its protocol, method and path beside the target (fingerprint.md §4.1), and the diff's effect delta compares them (diff-algorithm.md §5.2), so an edit to the URL or the method alone is a logic change with the effect `modified`, wherever the call sits. A URL the core records no request for, one naming a host outside the workspace or no path it can read, keeps the method and the URL in `derivedBy` alone, which neither reads: an edit to it moves `syntax` alone where the call sits outside every rule, as an edit to a value a Prisma call's `where` compares does, and moves `logic` inside one, such as `return await fetch(…)`, whose text carries it. A request added, removed or sent through another function is an effect added or removed.

Its `clauses` (§4.4.1) are what the options ask for besides the method, the URL and the body: the headers by name, in lower case since HTTP reads `Authorization` and `authorization` as one (`headers.authorization`), the query (`query.userId`, undici's) and the credentials (`credentials`). A request that drops its `Authorization` header is a change of its effect. The other options (`cache`, `signal`, `timeout`) and the body's keys are not read. Options the source does not spell are `*`.

### 8.2 `effects-axios`

`effects-axios` classifies an axios request as `network.http`, `derivedBy` `effects-plugin:axios:<METHOD>:<url>` spelled as §8.1 spells fetch's, and its `request` the same method and URL. The receiver is placed by what the source says it is, never by its name:

| receiver | read from |
|---|---|
| the default instance: `axios.get(…)`, `axios(…)`, `http.post(…)` after `import http from "axios"`, a namespace import or a `require` (`const http = require("axios")`), which CommonJS makes the instance | the import that binds the leading name, through a workspace barrel's re-export too, renamed or not (`origins` and `originNames`) |
| an instance `axios.create(…)` makes: `api.get(…)` and `api(config)` beside `const api = axios.create(…)`, `this.api.get(…)` beside a field `private api = axios.create(…)`, and `axios.create(…).get(…)` | `receiverCall` (lang-plugin.md LP20n9), and `calleeCall` for a call of the instance itself (LP20n19) |
| the same, made in another module: `api.get(…)` and `api(config)` beside `import { api } from "./lib/api"`, where that module writes `export const api = axios.create(…)` or `export default axios.create(…)` | `ImportEdge.values` (§4.3), from the `valueType` or else the `valueCall` the declaring module writes |
| a value declared as `AxiosInstance`, `AxiosStatic` or `Axios`, or as `@nestjs/axios`'s `HttpService`: `this.http.get(…)` beside `constructor(private http: HttpService)`, and `this.api(config)` beside `constructor(private api: AxiosInstance)` | `receiverType`, and `calleeType` for a call of the instance itself, through the import that binds the type |
| the instance an `HttpService` sends through, its `axiosRef`: `this.http.axiosRef.get(…)` and `this.http.axiosRef(config)` | `receiverRootType` (LP20n16), and `receiverType` for a call of the instance itself |

A receiver or a callee the source declares with a type is decided by that alone. Otherwise the import that binds its leading name places it, and then the call it is the result of, so `cache.get(…)` beside `const cache = makeCache()` is left alone in a file that imports axios: no import binds `cache`, and `makeCache` is not axios's. A `require` binds the name as an import does, so the call that initializes `const axios = require("axios")` is the import itself. A name a scope inside the module declares (`localHead`) is no import's, and neither is one nothing declares, so a parameter named `axios` is left alone, called whole or through a member.

The methods are an instance's and `HttpService`'s: `get`, `delete`, `head` and `options` take `(url, config)` and send their own method; `post`, `put` and `patch`, and the `postForm`, `putForm` and `patchForm` that send a form, take `(url, data, config)`; `request(config)` and a call of an instance, the default one or any other, read the method and the URL from the config, `GET` where it names no method or an empty one, as axios sends it, and `*` where it is not an object literal. A call of an instance is `axios(url, config)` where the source spells its first argument as a URL, or where it passes a second, which only that form takes, and `axios(config)` otherwise. A config's `url` is spelled as an argument is, a template's substitutions each `*` (`objectTemplateArgs`, lang-plugin.md §4.4). Unlike fetch's, the method is upper-cased in full, since axios sends any method upper-cased. `create`, `getUri` and the helpers (`isAxiosError`, `all`) are not requests. An `HttpService` is not callable, so only its methods and its `axiosRef` are read. A call with more arguments than its method takes is `medium` (§5.4 item 4): more than one for `axios(config)` and `request(config)`, more than two for `axios(url, config)`.

The URL is the one the call spells, joined to a `baseURL` the call's own config writes as axios's `combineURLs` joins them: a relative URL under the base, one `/` between the two, and a URL a scheme or `//` leads as written. A `baseURL` the config writes as anything but a string or a template is `*`, so `axios.get("/users", { baseURL: base })` asks for `*/users`, and `axios.get("/v1/charges", { baseURL: "https://api.stripe.com" })` for a named host, which the core leaves without a request. Where the call's config states none, the one `axios.create` was handed is joined the same way, in the file or in the module the instance is imported from (the `args` of `receiverCall`, `calleeCall` and `ImportEdge.values`): beside `const api = axios.create({ baseURL: "/api" })`, `api.get("/users")` asks for `/api/users`, and beside one that reads its `baseURL` from the environment, for `*/users`. A call's config that is a name, or one a spread may add a `baseURL` to, states none. An instance made with such a config, and one known by its type alone (`AxiosInstance`), has a base the source does not say, so its URLs are under `*`: `*/users`. A URL a substitution opens is joined as §8.1 says.

The `clauses` are §8.1's, read off the config: `headers.…` in lower case, `params.…`, `auth.…` and `withCredentials`.

### 8.3 `effects-typeorm`

`effects-typeorm` classifies what TypeORM 0.2, 0.3 and 1.0 send to the database. A receiver is placed by what the source says it is, read in this order. A declared type and what an imported name holds decide alone, so `this.userRepository.delete(key)` beside `userRepository: Map<…>` is no repository; the call a receiver is the result of places it where that call is TypeORM's, through its import, or where its method's name says what it gives back, which counts as a name does under §4.3's gate; and its name only where nothing before it does, since a workspace method that gives back a builder (`const qb = this.listQueryBuilder.build(…)`) says nothing either way:

| receiver | read from |
|---|---|
| a type `typeorm` exports — `Repository`, `TreeRepository`, `MongoRepository`, `EntityManager`, `MongoEntityManager`, `DataSource`, `Connection`, `QueryRunner`, `BaseEntity`, a query builder's class — or a workspace class that inherits the member called from one: `this.users.find()` beside `@InjectRepository(User) private users: Repository<User>`, `this.findOneBy(…)` in `class UsersRepository extends Repository<User>`, `user.save()` beside `class User extends BaseEntity` | `receiverType`, through the import that binds it, then `inheritedFrom` (§4.3) |
| the call it is the result of: `dataSource.getRepository(User)`, `getTreeRepository`, `getMongoRepository`, `withRepository`, `extend` called on what one of them gives back, `createEntityManager`, `createQueryRunner`, a `createQueryBuilder(…)` chain, and 0.2's and 0.3's exported `getRepository`, `getManager`, `getConnection` and `createQueryBuilder`, with the chain written on what they give back (`getConnection().createQueryBuilder().delete()…`, `getConnection().createQueryRunner()`) | `receiverCall` (lang-plugin.md LP20n9) |
| what an imported name holds: `export const AppDataSource = new DataSource(…)`, and a `manager` read off it | `ImportEdge.values` (§4.3) |
| the names TypeORM's and NestJS's documentation give each: a name whose last word is `repository` or `repo`; `manager`, `em`, or a name ending in `entityManager` or `mongoManager`; one ending in `dataSource`, `queryRunner` or `queryBuilder`; `qb` | the segment holding the receiver, or the leading name of a builder's own calls (`qb.update().set(…).execute()`), where the file reaches `typeorm` or `@nestjs/typeorm` (§4.3's gate) |

A member that holds another receiver carries its role on: a data source's and a repository's `manager`, a manager's `queryRunner`, a query runner's `manager`. A name is not taken behind a segment that names a Prisma client (`prisma.manager.update(…)`), and `tx` and `trx`, which Prisma and Drizzle name their transactions by, place nothing: an annotated `async (tx: EntityManager) =>` does.

| receiver | method | effect |
|---|---|---|
| repository | `find`, `findBy`, `findOne`, `findOneBy` and their `OrFail` forms, `findAndCount`, `findAndCountBy`, `findByIds`, `count`, `countBy`, `exist`, `exists`, `existsBy`, `sum`, `average`, `minimum`, `maximum`, `preload`, and a tree's `findTrees`, `findRoots`, `findDescendants`, `findAncestors`, their `Tree` forms and `countDescendants`, `countAncestors` | `db.read` |
| repository | `save`, `insert`, `update`, `updateAll`, `upsert`, `delete`, `deleteAll`, `remove`, `softDelete`, `softRemove`, `restore`, `recover`, `increment`, `decrement`, `clear` | `db.write` |
| manager | a repository's, the entity first (`manager.find(User, options)`), and `transaction` | as a repository's, `db.transaction` |
| data source | `transaction`; `showMigrations`; `runMigrations`, `undoLastMigration`, `synchronize`, `dropDatabase` | `db.transaction`, `db.read`, `db.migration` |
| query runner | `startTransaction`; `clearTable`; the schema a migration changes (`createTable`, `addColumn`, `dropIndex`, …); the catalog it reads (`hasTable`, `getTable`, …) | `db.transaction`, `db.write`, `db.migration`, `db.read` |
| entity | `save`, `remove`, `softRemove`, `recover`; `reload` | `db.write`, `db.read` |
| query builder | a select's `getMany`, `getOne`, `getRawMany`, `getRawOne`, `getManyAndCount`, `getRawAndEntities`, `getCount`, `getExists`, `stream` and `execute`; the `execute` of an `insert()`, `update()`, `delete()`, `softDelete()` or `restore()`; a relation's `add`, `remove`, `set`, `addAndRemove`, and `loadOne`, `loadMany` | `db.read`; `db.write`; `db.write`, `db.read` |

A builder is told by its chain, the calls written after `createQueryBuilder` up to the one classified, in the call's own target or in the `receiverCall` of a `const` that holds it, by the builder's own calls written after a name that places it (`qb.update().set(…).where(…).execute()`), or by its declared class. A call that is not the builder's own ends that reading: `this.listQueryBuilder.build(…).getMany()` is placed by nothing. One placed by its name alone with no write or relation among the calls after it, or declared as the `QueryBuilder` every builder extends, is read only by a select's methods, and its `execute`, which runs whatever it built, is declined (`effects-plugin:typeorm:query-builder`). `query(sql)` and the `sql` tag of a repository, a manager, a data source, a query runner or an entity are read by the statement where the call spells it, as §8.8 reads one, with its keywords as `clauses`, and declined as raw SQL (`effects-plugin:typeorm:raw-query`, §4.5) where it does not or the text does not say what it does. What no query reaches — `create`, `merge`, `hasId`, `getId`, `createQueryBuilder` itself, a builder's `where` — and `commitTransaction` and `rollbackTransaction`, which end the transaction `startTransaction` opened, are `null`. `derivedBy` is `effects-plugin:typeorm:read`, `:write`, `:tx` or `:migration`, and a call with more arguments than its method takes in any of the three versions is `medium` (§5.4 item 4).

`Effect.target` is the callee, as for every plugin (ir-schema.md §9): the entity a repository is declared for (`Repository<User>`) or a manager is handed (`manager.find(User)`) reaches the plugin nowhere, a type's arguments being set aside (lang-plugin.md §4.4) and an argument that is a name being no literal.

### 8.4 `effects-bullmq`

`effects-bullmq` classifies what BullMQ 5 and 6, and BullMQ Pro, add to a queue as `queue.publish`, and what takes a queue's jobs as `queue.consume`. A receiver is placed by what the source says it is, never by its name, so `this.sent.add(to)` beside `sent = new Set<string>()` is left alone in a file that imports BullMQ:

| receiver | read from |
|---|---|
| a class `bullmq` or `@taskforcesh/bullmq-pro` exports — `Queue`, `QueuePro`, `FlowProducer`, `FlowProducerPro`, `Worker`, `WorkerPro` — or a workspace class that inherits the member called from one: `this.emails.add(…)` beside `@InjectQueue("emails") private emails: Queue`, `audit.addBulk(…)` beside `const audit = new Queue("audit")` | `receiverType`, through the import that binds it, then `inheritedFrom` (§4.3) |
| what an imported name holds: `reports.add(…)` beside `import { reports } from "./queues"`, where `./queues` writes `export const reports = new Queue("reports")` | `ImportEdge.values` (§4.3) |

A receiver that is another call's result is not placed: the plugin is handed that call's target and line alone (`receiverCall`), not the return type its declaration names, so `this.getQueue(name).add(…)` beside `private getQueue(name: string): Queue` stays in `calls[]`. Nor are the classes BullMQ 6's `withBackend` gives back: `const { Queue, Worker } = withBackend(createPostgresBackend)` binds them in the workspace, where no import says they are BullMQ's, so `new Worker("emails", processor)` and the `add` of a queue built from them stay in `calls[]`. The same classes imported from `bullmq` and handed the backend factory as their last argument are read as any are.

A worker subclass is read through its own `super(…)` alone. `new EmailWorker("emails", processor)` beside `class EmailWorker extends Worker {}`, which declares no constructor, is read through the import that binds `EmailWorker`, and none does, so it stays in `calls[]`. A `super(…)` two classes down, in `class Mailer extends Base` beside `class Base extends Worker`, is left alone too: `receiverType` names `Base`, and the arguments `Base`'s own constructor takes need not be `Worker`'s, so reading them as the queue and the processor could name the wrong queue.

| receiver | call | effect | names in `derivedBy` |
|---|---|---|---|
| queue | `add(name, data, opts)` | `queue.publish` | `*` and the job's `name` |
| queue | `addBulk(jobs)` | `queue.publish` | `*` and `*` |
| queue | `upsertJobScheduler(id, repeat, template)` | `queue.publish` | `*` and the template's `name`, or the scheduler's `id` where the call passes no template or one that names no job, as BullMQ names the jobs a scheduler adds |
| flow producer | `add(flow, opts)` | `queue.publish` | the flow's `queueName` and its `name` |
| flow producer | `addBulk(flows)` | `queue.publish` | `*` and `*` |
| worker | `new Worker(name, processor, opts, …)`, its fourth argument BullMQ 5's connection class or BullMQ 6's backend factory, and `super(…)` with the same arguments in the constructor of a class that extends it | `queue.consume` | the queue's `name` |
| worker | `getNextJob(token, opts)` | `queue.consume` | `*` |

A worker built without a processor, or with `null` or `undefined` in its place, takes no job until `getNextJob` asks for one, so its construction stays in `calls[]`. So do `new Queue(…)` and `new FlowProducer(…)`, which add nothing, a queue's reads (`getJobs`, `count`, …) and upkeep (`pause`, `drain`, `clean`, `obliterate`, `remove`, …), and a worker's `run`, which starts one built with `autorun: false` and takes the jobs its construction already marks. A call with more arguments than its method takes is `medium` (§5.4 item 4), and so is one through a computed member (`dynamicReceiver`).

`derivedBy` is `effects-plugin:bullmq:publish:<queue>:<job>` or `effects-plugin:bullmq:consume:<queue>`, each name a literal's value or a template's text as §8.1 spells a URL, and `*` where the call spells neither. BullMQ refuses a queue name holding a `:`, so the job's name, which may hold one, comes last. `Effect.target` stays the callee (`this.emails.add`, `Worker`), as for every plugin (ir-schema.md §9), so the queue a job goes to rides in `derivedBy`, for a reader and for the event-topic matching `multi-language-id.md` describes. A queue's own name is written where the queue is constructed or injected (`new Queue("emails")`, `@InjectQueue("emails")`) and reaches the plugin nowhere, a receiver's type naming its class alone and `ImportEdge.values` the class or the call that makes the value, not their arguments: a queue's `add` reads `*` for its queue, where a flow and a worker spell theirs at the call.

A NestJS consumer, the `process` method of a `@Processor("emails")` class that extends `@nestjs/bullmq`'s `WorkerHost`, holds no call that takes a job: the worker that runs it is built inside `@nestjs/bullmq`, so no effect marks it. Marking it is a framework plugin's work, a method role read off its class's decorator, and `classifySymbol` is handed a method without its class (lang-plugin.md §5.2).

### 8.5 `effects-redis`

`effects-redis` classifies the commands an ioredis 5 or 6, iovalkey, node-redis 4 to 6 (`redis`, `@redis/client`) or Upstash (`@upstash/redis`) client sends. Redis is a store outside the process, which the core's `state.*` does not mean (ir-schema.md §9.1), so the plugin declares its own two effects, `x-redis:read` and `x-redis:write`; its Pub/Sub is the core's `event.publish` and `event.subscribe`, a message on a channel being an event and not a key.

A receiver is placed by what the source says it is, in this order. A type a package declares, the call that made it and what an imported name holds decide alone, so `this.cache.get(key)` beside `cache: Map<…>`, and `client.get(…)` beside `const client = makeHttpClient()`, are left alone in a file that imports Redis:

| receiver | read from |
|---|---|
| a class or a type a client package exports — ioredis's and iovalkey's `Redis` (their default export, and the module CommonJS's `require` gives), which iovalkey names `Valkey` too, `Cluster`, `Redis.Cluster` and `RedisCommander`; node-redis's `RedisClientType`, `RedisClusterType`, `RedisSentinelType`, `RedisSentinelClientType`, `RedisClientPoolType` and their classes; Upstash's `Redis`; the pipelines ioredis and Upstash type as `Pipeline` and `ChainableCommander`, and node-redis as `RedisClientMultiCommandType`, `RedisClusterMultiCommandType` and `RedisSentinelMultiCommandType` — or a workspace class that inherits the command from one: `this.redis.get(…)` beside `@InjectRedis() private redis: Redis`, `redis.get(…)` beside `const redis = new Redis()`, `this.set(…)` in `class Locks extends Redis` | `receiverType`, through the import that binds it, then `inheritedFrom` (§4.3) |
| the call it is the result of, where a client package makes it: node-redis's `createClient`, `createCluster`, `createSentinel`, `createClientPool`, their `createMultiDb…` forms and the classes' `RedisClient.create`, `RedisClientPool.create`, `RedisCluster.create` and `RedisSentinel.create`, Upstash's `Redis.fromEnv`, and past them the methods that give a client back (`on`, `once`, `off`, `duplicate`, node-redis's `withTypeMapping`, `withCommandOptions`, `withAbortSignal`, `asap`, `legacy`, `createPool`) and the ones that open a pipeline (`multi`, `pipeline`), past which every method that queues a command gives the pipeline back, as far as `exec`: each command Redis names, those it flags neither way included (`ping`, `select`), ioredis's `call` and `callBuffer` and node-redis's `addCommand`. `client.get(…)` beside `const client = createClient().on("error", log)`, `tx.set(…)` beside `const tx = createClient().multi()` | `receiverCall` (lang-plugin.md LP20n9) |
| what an imported name holds: `redis.get(…)` beside `import { redis } from "./redis"`, where `./redis` writes `export const redis = new Redis()` or `= createClient()`, and the pipeline such a name opens | `ImportEdge.values` (§4.3) |
| a name that says it is a Redis client, where nothing above places it, a field a function of the workspace initializes (`private redis = openStore()`) included: one whose last word is `redis` or `valkey` (`this.redis`, `cacheRedis`), or `client`, `subscriber` or `publisher` alone or after `redis`, `valkey`, `pub` or `sub` (`redisClient`, Socket.IO's `pubClient`); the same name of a type the module or a workspace module declares, such as `type RedisClient = ReturnType<typeof createClient>`; a receiver whose type is TypeScript's `ReturnType<…>`, `Awaited<…>`, `InstanceType<…>` or `NonNullable<…>`, which names what it declares only in its type arguments, by its own name; and a pipeline called open on any receiver (`this.store.multi().set(…)`, `tx.set(…)` beside `const tx = client.multi()` and a `client` the chain does not place). Of a chain of members only the last names the receiver, so `this.opts.pipeline.keys(…)` opens no pipeline | the receiver's chain or its type, where the file reaches a client package: §4.3's gate `direct` or `bound`, and `reached` too for a name whose last word is `redis` or `valkey`, so `this.redisService.redis.get(…)` beside a `RedisService` that holds the client is placed |

The last row is `medium` and the rest `high`, `medium` through a computed member (`dynamicReceiver`). It exists because the plugin does not follow what an awaited call gives back: node-redis's own documentation connects a client with `const client = await createClient().on("error", log).connect()`, and a pipeline's commands are chained on the call that opens it, whose receiver the chain does not carry, so `this.redis.pipeline().hset(…)` on a typed `this.redis` is `medium` too. `httpClient` and `redisService` name no client, and a call of a workspace function (`this.getClient().get(…)`) places nothing whatever its name. Nor does LP20n9 follow the receiver of a receiver's call to its own initializer, or a class field to the call that initialises it, so `tx` beside `const tx = client.multi()` and a local `client` is `medium`, and `this.made.get(…)` beside `private readonly made = createClient()` is placed by `made` alone, which says nothing.

A command is the one Redis's command table (`COMMAND INFO`) names: one flagged `write` is `x-redis:write`, one flagged `readonly` `x-redis:read`, and one flagged neither (`PING`, `WATCH`, `MULTI`, `EXEC`, `QUIT`, `CLIENT …`) is `null`, as is a call the table does not name (`connect`, `setMaxListeners`, a module's `json.get`). The method a client calls names it as the client spells it: ioredis's and Upstash's lower case (`hgetall`, `georadius_ro`), node-redis's camelCase and upper case (`hGetAll`, `HGETALL`), a subcommand after its container (`xGroupCreate`) or as the first argument (`xgroup("CREATE", …)`), and after the command's own words a form of it that returns another reply: ioredis's `Buffer` form of any command (`getBuffer`) and its scans' `Stream` and `BufferStream`, and the forms node-redis gives a command, each that command's alone (`zRangeWithScores`, `ZRANGE_WITHSCORES`, `lPopCount`, `hScanNoValuesIterator`, `xAddNoMkStream`), so `getCount` and `setId` name no command. ioredis's `call("SET", key, …)` and `callBuffer` name their command in their first argument. `PUBLISH` and `SPUBLISH` are `event.publish`; `SUBSCRIBE`, `PSUBSCRIBE` and `SSUBSCRIBE` are `event.subscribe`.

Two calls are the library's yet say nothing of what they do, and are declined (§4.5): a script, `EVAL`, `EVALSHA` and `FCALL`, which can read or write any key it is handed (`effects-plugin:redis:script`; their `_RO` forms are `x-redis:read`), and a command the source does not spell, through `call` or `callBuffer` with a first argument that is no literal, node-redis's `sendCommand([…])` and a transaction's `addCommand([…])`, ioredis's `pipeline([…])` and `multi([…])`, which queue the commands they are handed, or a container whose subcommand is no literal (`effects-plugin:redis:command`). A `multi` handed a literal, the key node-redis's cluster routes it by, or an object literal, ioredis's options, queues nothing; one handed any other value, such as a variable holding the key, is read as handed commands. A receiver placed by its name alone is not claimed so firmly, so its scripts and unspelled commands are `null`.

`derivedBy` is `effects-plugin:redis:<command>:<key>`: the command as Redis spells it, lower case, a subcommand after its container and a `|` (`xgroup|create`), and the key as §8.1 spells a URL, a literal's value or a template's text (`` `session:${id}` `` → `session:*`), `*` where the call spells none or passes several. A key is the argument Redis's key specification places, read where the command's first key is its first argument: the first argument of a command that takes one key, and the one argument of `DEL`, `EXISTS`, `MGET` and the commands each of whose arguments is a key, the first of `MSET`'s one pair, and the first of a blocking pop's one key before its timeout, so `del("a", "b")`, `rename(from, to)` and `zunionstore(dest, 2, a, b)` are `*`, each as Redis's key specification places the keys of the call. Pub/Sub spells its channel instead, `*` for several (`subscribe("a", "b")`); a second argument that is no literal is read as node-redis's listener or ioredis's trailing callback, so `subscribe("a", onMessage)` spells `a`. The key goes last because a Redis key is conventionally `:`-separated. `Effect.target` is the callee (`this.redis.hgetall`), as for every plugin (ir-schema.md §9).

The Redis Stack modules' commands (`JSON.*`, `FT.*`, `TS.*`, …) and the custom commands ioredis's `defineCommand` adds are not in the table, so a call of one is `null`, through `call("JSON.SET", …)` too.

### 8.6 `effects-pino`, `effects-winston` and `effects-otel`

The three drop-only plugins (§7) drop every call into a logging or tracing library: a call of a function its modules export, and a call on an object it hands out, each read as §7.1 reads one. They classify nothing, so what a logger writes, and where, never reaches `effects[]`; they keep the calls out of `calls[]`, the explain view and the `external` bucket, where a reviewer would otherwise read past them.

| plugin | modules | what a chain is followed through | names |
|---|---|---|---|
| `effects-pino` | `pino`, `pino-http`, `nestjs-pino` | pino's function, which is the module itself (`require("pino")`, its default, `pino.pino`), the logger it makes and the loggers `child(…)` makes, the destinations `destination`, `transport` and `multistream` make, `pino-http`'s middleware and its `logger`, and `nestjs-pino`'s `PinoLogger`, `Logger` and `NativeLogger`, with the pino logger `PinoLogger` holds (`logger`, `PinoLogger.root`) | a last word `logger` or `log` (`logger`, `auditLog`), with a level method (`trace` … `fatal`, `silent`), `child`, `isLevelEnabled`, `bindings` or `setBindings` |
| `effects-winston` | `winston`, `logform`, `winston-transport`, `winston-daily-rotate-file`, `nest-winston` | winston's module, which holds its default logger, the loggers `createLogger`, `child` and a `Container`'s `add` and `get` give back (`winston.loggers`, `new Container()`), the logger a level method, `log`, `add`, `remove`, `clear`, `close` and `profile` give back, a logger's `exceptions` and `rejections` handlers, the profiler `startTimer` gives back, the formats `format` and its functions make (`logform`'s module), the transports (`winston-transport`'s and `winston-daily-rotate-file`'s modules), and `nest-winston`'s `WinstonLogger`, the logger `WinstonModule.createLogger` makes, and the winston logger `getWinstonLogger` gives back | a last word `logger` or `log`, with a level method (npm's, cli's and syslog's), `log`, `child`, `profile`, `startTimer`, `isLevelEnabled` or an `is…Enabled` |
| `effects-otel` | `@opentelemetry/api`, `@opentelemetry/api-logs` | the APIs the module holds (`trace`, `metrics`, `context`, `propagation`, `diag`, `logs`, and its default, which holds them), a tracer (`getTracer`, a provider's too), a span (`startSpan`, `getActiveSpan`, `getSpan`, `wrapSpanContext`, and each span setter, which gives the span back), a meter (`getMeter`) and the instruments it creates, a context (`active`, `setValue`, `deleteValue`, `extract`, `setSpan`, `setBaggage`), a baggage, a trace state, a component logger (`diag.createComponentLogger`) and a logs API logger (`getLogger`) | a last word `span`, `tracer`, `meter`, `counter`, `histogram` or `gauge` (`rootSpan`, `requestCounter`), with a method of what it names: a span's (`setAttribute`, `addEvent`, `setStatus`, `recordException`, `end`, …), a tracer's (`startSpan`, `startActiveSpan`), a meter's (`createCounter`, …), and an instrument's (`add`, `record`, `addCallback`, `removeCallback`) |

`logger.info({ orderId }, "placed")` beside `import { logger } from "./lib/logger"`, where `lib/logger.ts` writes `export const logger = pino()`, is dropped, and so are `log.warn(…)` beside `const log = logger.child({ module: "billing" })`, `this.logger.error(…)` beside `constructor(private readonly logger: PinoLogger)`, `this.logger.info(…)` beside `@Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger` with winston's `Logger`, and `span.setAttribute("order.id", id)` and `span.end()` in `tracer.startActiveSpan("checkout", async (span) => { … })`, along with `startActiveSpan` itself, in a file that imports only `tracer`, from `./tracing`. The calls inside that callback that are not the span's are the enclosing Symbol's as before (ir-schema.md §3.3).

A logger a framework hands out is placed by its name alone, where the file reaches the library: Fastify's `request.log` and `app.log` and `pino-http`'s `req.log` stay in `calls[]` in a file that reaches no pino module, and NestJS's own `Logger` and `LoggerService`, including `nest-winston`'s `WINSTON_MODULE_NEST_PROVIDER` injected as a `LoggerService`, stay in it in every file, their type saying they are not the library's. A logger a workspace function gives back is not placed (`getLogger().info(…)`), since the plugin is handed that call's target and line, not the return type its declaration names, and neither is a function taken out of the library's object (`const { combine, timestamp } = format`), since it is handed the name the call is written with. A value a module makes from a constant of its own and exports is not placed: `export const placed = meter.createCounter("p")` beside `const meter = metrics.getMeter("orders")` hands a file that imports `placed` no value for it, so `placed.add(1)` stays in `calls[]`, as `placedCounter.add(1)` does. `config.suppress` drops those by their spelling (drop-list.md §6.1). A class field that names no type is placed by its name: `this.hitCounter.add(1)` beside `private hitCounter = openHitCounter()` is dropped, where beside `private hitCounter = new HitCounter()` or `hitCounter: HitCounter` it is kept: its type, `HitCounter`, is the workspace's. `config.keep` keeps one by its spelling (drop-list.md §6.2).

### 8.7 `effects-mongoose`

`effects-mongoose` classifies what Mongoose 6 to 9 sends to MongoDB through a model, a document, a query, an aggregation, a connection or a session, made by `mongoose`, injected by `@nestjs/mongoose`, which exports nothing that queries itself, or made from a class by Typegoose (`@typegoose/typegoose`). A receiver is placed by what the source says it is, read in this order. A declared type, what an import binds and what an imported name holds decide alone, so `this.cache.delete(key)` beside `cache: Map<…>` is no document. A type that names a value the scan could not read (`receiverTypeDeclaration`, §4.3) says as little as none, so `doc.save()` beside `let doc = new Cat(input)` goes on to the rows below where `Cat` is a `var`, `mongoose.models.Cat || mongoose.model(…)`, a model a connection of the file's makes or one a CommonJS module assigns its exports. The call a receiver is the result of places it where Mongoose makes it, and its name where nothing before it does:

| receiver | read from |
|---|---|
| a type `mongoose` exports — `Model`, `Document`, `HydratedDocument`, `HydratedDocumentFromSchema`, `Query`, `Aggregate`, `Connection`, `ClientSession`, `Mongoose` — one Typegoose exports — `ReturnModelType`, a model, and `DocumentType`, `SubDocumentType` and `ArraySubDocumentType`, a document — or a workspace class that inherits the member called from one: `this.catModel.find()` beside `@InjectModel(Cat.name) private catModel: Model<Cat>`, `this.connection.transaction(…)` beside `@InjectConnection() private connection: Connection` | `receiverType`, through the import that binds it, then `inheritedFrom` (§4.3) |
| an instance of what an imported name or a variable of the file holds: `user.save()` beside `const user = new User(input)`, where `./models` writes `export const User = mongoose.model("User", schema)`, and Mongoose's quickstart, `kitty.save()` beside `const kitty = new Cat({ name })` and `const Cat = mongoose.model("Cat", schema)` in the same file | `receiverType`, and `ImportEdge.values` (§4.3) for the name it is written as, or `receiverTypeValue` for the file's own |
| what the module holds and makes: `mongoose.connection.transaction(…)`, `mongoose.models.Cat.find()`, `syncIndexes()` beside `import { syncIndexes } from "mongoose"`, `mongoose.model("Cat").find()`, `conn.transaction(…)` beside `const conn = mongoose.createConnection(uri)`, the model Typegoose's `getModelForClass`, `getModelWithString`, `getDiscriminatorModelForClass` and `addModelToTypegoose` give back, and the `mongoose` it passes on | the import that binds the leading name, through a workspace barrel's re-export too (`origins`), and `receiverCall` (lang-plugin.md LP20n9) |
| what an imported name holds: `User.findById(id)` beside `import { User } from "./models"`, a connection `createConnection` makes, and `UserModel.findOne(…)` beside an import of `UserModel`, whose module writes `export const UserModel = getModelForClass(User)` | `ImportEdge.values` (§4.3) |
| the names Mongoose's and NestJS's documentation give each: a name whose last word is `model` (`catModel`, `this.model`), `session`, `connection`, `doc` or `document`; a lower-case name whose last word is the entity of a capitalised name the file imports from a workspace module that imports `mongoose` or `@nestjs/mongoose`, a document, where the name says it is a schema's, a model's or a document's or the module is named for its schemas or models (`createdCat` and `cat` beside `import { Cat } from "./schemas/cat.schema"`, `createdUser` beside `import { UserSchemaClass } from "./user.schema"`), the entity being the name's last word once `Schema`, `Class`, `Model`, `Document`, `Doc` and `Entity` are dropped; such a capitalised name itself, a model, where the module is named for its models or schemas or the name ends in `Model` and the scan reads no value for it (`Tag.find()` beside `import Tag from "../models/tag"`, whose module writes `export default mongoose.models.Tag || model("Tag", schema)`); and the same names of a type a workspace module declares beside Mongoose (`cat.save()` beside `cat: CatDocument`, imported from where `type CatDocument = HydratedDocument<Cat>` is written) | the receiver's chain or its type. A leading name an import binds, a type's included, is placed only where a workspace module that imports Mongoose declares it (§4.3's gate `bound`), so a `session` another package exports is no Mongoose session; a name no import binds by the names Mongoose's documentation gives only where the file imports Mongoose itself (`direct`), and by an entity's only beside the import of its model |

The last row is `medium` and the rest `high`, `medium` through a computed member (`dynamicReceiver`) or with more arguments than the method takes in any of Mongoose 6 to 9 (§5.4 item 4). It exists because the plugin does not follow what an awaited call gives back and a construction of a member names no class, and those are how Mongoose's and NestJS's documentation make a document: `const user = await User.findOne(…)` and `new this.catModel(dto)`. A name says what it is only where the source says Mongoose is near: `this.model.create(dto)` in a file that reaches Mongoose only through a schema module it imports, `doc.save()` beside `const doc = await PDFDocument.create()` in a file that imports `pdf-lib` and a schema module, and `vm.update(…)` beside `vm: ViewModel` and an interface the file declares stay in `calls[]`, a type the file declares itself saying nothing of what it holds. A name read two ways is what has the method called, so `createdSession.save()` beside an import of a `SessionSchemaClass` saves a document and `session.withTransaction(…)` in the same file opens a transaction. A plural is not the entity's word, so `cats.find((cat) => …)` beside an import of `Cat` is an array's, and a service is no entity, so `catsService.remove(id)` beside an import of `CatsService` from `./cats.service` is left alone.

A member that holds another receiver carries the role on, and so does a call that gives one back, read along a call's own chain and along the `receiverCall` of a `const` that holds its result: a model's query statics (`find`, `where`, `$where`, `updateOne`, …) give a query, each of a query's builders (`sort`, `limit`, `lean`, `populate`, `session`, …) gives it back, `aggregate` gives an aggregation and each of its stages gives it back, `hydrate` gives a document, `db` and `useDb` a connection, a connection's `model` and its `models` a model. So `this.catModel.find().sort({ name: 1 }).exec()` is one read, at `find`, and `this.catModel.where("age").gte(21).deleteMany()` one write, at `deleteMany`. A query changed to another operation further down its own chain runs that operation instead of the one it was built with, so a call whose query the members called on its result change (`chainedCalls`, lang-plugin.md LP20n14) is left in `calls[]`: `User.find(filter).countDocuments()` is one read, at `countDocuments`, and `User.find(filter).deleteMany()` one write, at `deleteMany`.

| receiver | method | effect |
|---|---|---|
| model | `find`, `findOne`, `findById`, `countDocuments`, `estimatedDocumentCount`, `distinct`, `exists`, `$where`, `findAndCount`, `aggregate`, `populate`, `watch`, `listIndexes`, `listSearchIndexes`, `diffIndexes`, and Mongoose 6's and 7's `count` | `db.read` |
| model | `create`, `insertMany`, `insertOne`, `bulkWrite`, `bulkSave`, `updateOne`, `updateMany`, `replaceOne`, `findOneAndUpdate`, `findByIdAndUpdate`, `findOneAndReplace`, `findOneAndDelete`, `findByIdAndDelete`, `deleteOne`, `deleteMany`, Mongoose 6's `update` and `remove`, and 6's and 7's `findOneAndRemove` and `findByIdAndRemove` | `db.write` |
| model | `init`, `createCollection`, `createIndexes`, `ensureIndexes`, `syncIndexes`, `cleanIndexes`, `createSearchIndex`, `createSearchIndexes`, `updateSearchIndex`, `dropSearchIndex` | `db.migration` |
| query | the operation it is changed to, as a model's query static of the same name; `findAndCount`, which runs the query and a count | `db.read`, `db.write` |
| aggregation | `out` | `db.write` |
| document | `save`, `$save`, `deleteOne`, `updateOne`, `replaceOne`, and Mongoose 6's `remove` and `update`; `populate` | `db.write`; `db.read` |
| connection | `transaction`; `listCollections`, `listDatabases`, `watch`, `aggregate`; `bulkWrite`; `createCollection`, `createCollections`, `dropCollection`, `dropDatabase`, `syncIndexes` | `db.transaction`, `db.read`, `db.write`, `db.migration` |
| session | `withTransaction`, `startTransaction` | `db.transaction` |
| `mongoose` | `syncIndexes` | `db.migration` |

What builds a query or an aggregation sends nothing until it runs, so an operation is classified where the source names it, not at the `exec()`, the `then` or the `await` that runs it: `User.where({ active: true })` alone, a find once it is awaited, stays in `calls[]`, and so does a query's `exists`, which is the `$exists` condition and not a model's `exists`. So do `commitTransaction` and `abortTransaction`, which end the transaction `startTransaction` opened, `startSession`, whose promise the plugin does not follow, `connect`, a document's change tracking (`set`, `markModified`, `validate`), and a call with fewer arguments than its method needs: a `transaction` or a `withTransaction` without its callback, and a model's `findAndCount` without the options that hold the `sort` and `limit` it requires. A model's `collection` and a connection's `db` and `collection(…)` are the MongoDB driver's and are not followed. A `const` that holds `require(…)` is placed as its import is, the call placing nothing itself, and so is one holding a workspace function's result. `this` in a function a schema's `statics` or `methods` holds is not placed, no class declaring it, and neither is a name a CommonJS barrel passes on (`module.exports.User = require("./user.model")`), which is no re-export `upstream` follows. `derivedBy` is `effects-plugin:mongoose:read`, `:write`, `:tx` or `:migration`.

Three readings fall short of what runs. A query a `const` holds and changes later is counted where it is built and where it is changed (`const q = User.find(filter)`, then `q.countDocuments()`), the chain the plugin is handed ending at the `const`. A lower-case name read as an imported model's entity is a document wherever nothing declares it otherwise, so `job.remove()` over a BullMQ job, in a file that imports a `Job` model from its schema module, is a write. And a type the file declares itself places nothing, so `cat.save()` beside `cat: CatDocument` and a `type CatDocument = HydratedDocument<Cat>` of the same file stays in `calls[]`, where the same type imported from the schema module is placed.

`Effect.target` is the callee, as for every plugin (ir-schema.md §9): the collection a model is bound to (`mongoose.model("Cat", schema)`, `@InjectModel(Cat.name)`) is written where the model is made and reaches the plugin nowhere, so two models are told apart by their targets, `this.catModel.find` and `this.dogModel.find`.

### 8.8 `effects-kysely`

`effects-kysely` classifies the statements Kysely builds. A statement is classified where the source names it, at the call that opens its builder, not at the `execute()`, `executeTakeFirst()` or `await` that runs it, as Drizzle's and Mongoose's are (§8.7): `db.selectFrom("person").selectAll().where(…).executeTakeFirst()` is one read, at `db.selectFrom`.

| receiver | method | effect |
|---|---|---|
| client | `selectFrom`, `selectNoFrom` | `db.read` |
| client | `insertInto`, `updateTable`, `deleteFrom`, `replaceInto`, `mergeInto` | `db.write` |
| client | `transaction`, `startTransaction` | `db.transaction` |
| the client's `schema` | `createTable`, `createIndex`, `createSchema`, `createType`, `createView`, `alterTable`, `alterType`, `dropTable`, `dropIndex`, `dropSchema`, `dropType`, `dropView`; `refreshMaterializedView` | `db.migration`; `db.write` |
| migrator | `migrateToLatest`, `migrateUp`, `migrateDown`, `migrateTo` | `db.migration` |

The client is a `Kysely`, a `Transaction` or a `ControlledTransaction`, or one of the read-only `ReadonlyKysely`, `ReadonlyTransaction` and `ReadonlyControlledTransaction` of `kysely/readonly`. A call that only hands it on to a statement built on what it gives back is read past to it: a CTE (`with`, `withRecursive`), a schema prefix (`withSchema`), a plugin (`withPlugin`, `withoutPlugins`) and a narrowed table set (`withTables`, `$extendTables`, `$omitTables`, `$pickTables`), so `db.with("recent", …).selectFrom("recent")`, target `db.with.selectFrom`, is a read of `db`'s at the tier `db.selectFrom` gets, and `db.schema.withSchema("audit").createIndex(…)` and `db.withSchema("audit").schema.createIndex(…)` are schema changes of `db`'s. So is a statement built on a `const` that holds what such a call gave back: `scoped.insertInto("log")` beside `const scoped = db.withSchema("audit")` is read off `db`, through the call `receiverCall` names (lang-plugin.md LP20n9). A schema change is called on the client's `schema`, or on a schema module held apart from it: one a parameter or a variable is declared with (`schema: SchemaModule`), and one a `const` or a destructuring holds under the name `schema` (`const { schema } = db`). A receiver is placed, in this order, by:

- a type `kysely` exports, `Kysely<DB>`, `Transaction<DB>`, `SchemaModule` or `Migrator` among them, declaring the call's own receiver (`receiverType`, §5.4): `this.store.selectFrom(…)` beside `constructor(private readonly store: Kysely<Database>)`;
- what a workspace module it is imported from declares it to hold (`ImportEdge.values`, §4.3): `reporting.selectFrom(…)` beside `import { reporting } from "./db"`, whose module writes `export const reporting = new Kysely<Database>(…)` or declares it with such a type, whatever the name, and whether that module imports `Kysely` from `kysely` or from a workspace barrel that re-exports it;
- its name, matched word-wise against `kysely`, `db`, `database`, `trx`, `tx`, `conn` and `connection` for a client and `migrator` for a migrator, where the file's imports reach Kysely (§4.3's gate);
- the file's imports alone, at `medium` (§5.4), for a receiver nothing above places. The file's own import of Kysely (`direct`) places any: `gateway.selectFrom(…)`, and the subquery an expression builder opens, `eb.selectFrom("pet")`, which reads `pet` inside the statement around it. A module the file imports from using Kysely is a weaker sign, and places only a receiver the file itself declares, a parameter, a callback's or a local, or one read off `this`: the builder a CTE's callback is handed is one, so `db.with("gone", (qb) => qb.deleteFrom("person").returningAll()).selectFrom("gone")` deletes from `person` as well as reading `gone`. A name the file imports is placed by what its module declares it to hold, the second step, or by its name, and not by this one: `store.selectFrom(…)` beside an import of a `store` its module makes a `Map` is `null`. A schema module held apart from its client is placed by this step only under the name `schema`.

The first two steps read the receiver before the file's imports are asked, so what they place is Kysely's whatever else the file imports: a parameter declared `Kysely<Database>` beside an import of another library's `db`, or a client a module makes with a `Kysely` its own barrel re-exports. For a name a scope inside the module declares (`localHead`), which hides any import of the same name, the gate answers by the file's imports whole.

Each of these is `high`, but the last and a call through a computed receiver (`getDb().selectFrom(…)`), which are `medium`, as is a call with more arguments than its method takes (§5.4 item 4). A transaction is placed only by the first three. Knex's and Sequelize's unmanaged `transaction()`, TypeORM's `QueryRunner.startTransaction()` and MongoDB's `ClientSession.startTransaction()` take nothing either, so the file's imports alone place no transaction, and one whose receiver another package's type declares is that package's whatever its name: `runner.startTransaction()` beside `runner: QueryRunner` and `db.transaction()` beside `db: Knex` are `null`. A `transaction` or a `startTransaction` handed anything is `null` too: Kysely's open a builder whose `execute` takes the callback, while Drizzle's, Knex's, TypeORM's and Mongoose's `transaction(callback)` are each their own library's. So in a file that imports Drizzle and Kysely, `orm.transaction(async (tx) => …)` is Drizzle's and `db.transaction().execute(…)` Kysely's whichever plugin is asked first. A statement's builder takes the name of what it is about, `selectNoFrom` its selection, a migrator's `migrateToLatest`, `migrateUp` and `migrateDown` their options or nothing, and `migrateTo` the name of the migration to run to and its options; a call without the argument its method needs is `null` (§5.4 item 1). A `ControlledTransaction`'s `commit`, `rollback` and savepoints end or mark what `startTransaction` opened and stay in `calls[]`, as do `connection()`, which reserves a connection, and `executeQuery(query)`, which runs a statement compiled where it is built and counted there.

The plugin reads the receiver as written, and two things about it are not handed to it. A type declares the call's own receiver, which behind a call that hands the client on is that call's result, and behind `schema` the module: `store.withSchema("audit").deleteFrom("log")` and `store.schema.dropTable("log")` beside `store: Kysely<Database>` are placed as `store` would be without its type, since the language plugin hands no type for where a chain starts. And past a call that hands the client on, a client written as a call is not told apart from one written as a name: `getDb().with(…).selectFrom(…)` gets the tier `db.with(…).selectFrom(…)` gets. A schema module a `const` holds under another name (`const ddl = db.schema`) is not followed, since nothing says what an unannotated `const` holds where that is not a call.

`derivedBy` is `effects-plugin:kysely:` followed by `read:`, `write:` or `migration:` and what the statement is about, or `tx` for a transaction: the first argument where it is a string or a template, read as `effects-fetch` reads a URL (§8.1), with an alias Kysely reads off it (`"person as p"`) dropped, and `*` for any other argument and for `selectNoFrom` and the migrator. So `db.insertInto("person as p")` is `effects-plugin:kysely:write:person` and `db.schema.createIndex("person_name")` `effects-plugin:kysely:migration:person_name`. `Effect.target` stays the callee (ir-schema.md §9), so, as for a request's URL, an edit to the table alone moves `syntax` and adds or removes no effect, while a statement built with another verb is an effect added and one removed.

A statement's `clauses` (§4.4.1) are the methods chained on it that decide which rows and columns it reads or writes, or how (`where`, `having`, the joins, `select`, `selectAll`, `limit`, `forUpdate`, `onConflict`, `returning`, a merge's `whenMatchedAnd` and `thenDelete`, `$if`, …), each as often as it is chained: `db.deleteFrom("person").where("id", "=", id)` names `where`, and loses it when the `where` goes. What every statement of its kind has (`set`, `values`) and what types, prints or runs it are left out. The arguments of a chained call reach the plugin nowhere, so which column a `where` compares is not said, and an edit inside one moves `syntax` alone.

**Raw SQL.** The `sql` tag builds a statement or a fragment of one (`` where(sql`lower(name)`, "=", x) ``), and only a statement run or compiled whole in place, with `execute` or `compile` among the calls made on what the tag gives back (`chainedCalls`, lang-plugin.md LP20n14), is classified: `` sql`delete from person where archived`.execute(db) `` at `sql`, `sql.raw("truncate pet").execute(db)` at `sql.raw`. `CompiledQuery.raw(text)` is a whole statement wherever it is written. The tag is Kysely's only where an import binds it from `kysely`, through a workspace barrel's re-export too, so postgres.js's `` sql`…`.execute() `` beside a `const sql = postgres()` is left alone. The statement is read off its text, which lang-typescript hands the tag as its first argument (lang-plugin.md §4.4, "Argument-list contract"), by its first keyword past whitespace, comments and opening parentheses. Quoted text — a string, a quoted identifier, a dollar-quoted body (`$$ … $$`, `$name$ … $name$`) — and comments are skipped before the `;` and the `into` below are looked for, so `create function touch() returns trigger as $$ begin …; return new; end; $$ language plpgsql` is one statement:

| first keyword | effect |
|---|---|
| `select`, `values`, `table`, `show` | `db.read` |
| `insert`, `update`, `delete`, `merge`, `replace`, `upsert`, `truncate` | `db.write` |
| `create`, `alter`, `drop`, `rename` | `db.migration` |
| `begin`, `start transaction` | `db.transaction` |
| `commit`, `rollback`, `savepoint`, `release` | none: the call stays in `calls[]` |

Any other text is declined (§4.5): a keyword the table does not hold, `with`, whose CTE can write, `explain`, which runs what it explains with `analyze`, `call`, and a `select` that names `into`, which makes a table or writes a variable; a statement a substitution opens (`` sql`${sql.raw(verb)} from person` ``); a text with a second statement after a `;`; a text that ends inside a quote or a comment; a text the dialects Kysely runs on read apart, which a backslash inside quotes (an escape to MySQL and not to Postgres), `--` with no whitespace after it (a comment to Postgres and two minus signs to MySQL), a comment inside a comment (which Postgres nests and MySQL does not) and MySQL's `/*! … */` (which runs what it holds) make; and a `sql.raw` handed a name no `const` of the file binds to a text. So is `execute` or `compile` on a `const` that holds what the tag or `sql.raw` built, typed or planned on the way (`.$castTo<Row>()`, `.$notNull()`, `.withPlugin(…)`), or that is declared `RawBuilder`, whose text is written where the plugin does not see it. The tag such a `const` holds is read through the import that binds its name in the file, so a `sql` a scope inside the module declares again, held and run, is declined as Kysely's. Reading text the table does not hold as a read would record one for `with gone as (delete from person returning *) select * from gone`, which deletes. `derivedBy` is the effect's, with `*` for what it is about: `effects-plugin:kysely:write:*`. A keyword opens a statement only with whitespace, a parenthesis, a quote or the end after it, and is one alone only as `begin`, `commit` or `rollback`: a cache handed `update:42` or `table` is asked for a key. The `clauses` are the statement's keywords (§4.4.1), so `` sql`delete from person where id = ${id}` `` names `delete` and `where`.

### 8.9 `effects-nest`

`effects-nest` classifies a call that publishes an event as `event.publish` at `high`: `emit` and `emitAsync` of `EventEmitter2`, from `@nestjs/event-emitter` or `eventemitter2`, and `publish` and `publishAll` of `@nestjs/cqrs`'s `EventBus`. The method picks the class, and the receiver is placed as one of that class by, in turn:

| receiver | read from |
|---|---|
| a name NestJS's documentation gives it: `eventBus` and `EventEmitter2` for `emit`, `eventBus` for `publish` | the name, in a file that imports the class's library |
| a value declared as the class, and `super` in a class that extends it | `receiverType`, through the import that binds the type |
| a workspace class that inherits the method: `this.emit(…)` in `class Bus extends EventEmitter2`, and `this.bus.emit(…)` beside `bus: Bus` in a file that imports nothing from the library | `inheritedFrom` (§4.3) |

A class that declares the method itself is not one that inherits it, so a call of it resolves to that method, and the `super.emit(…)` it makes reaches the caller by propagation.

`derivedBy` is `effects-plugin:nest:<receiver>.<method>:<event>`, `<receiver>` the name that places the call or else the class's own. `<event>` ties a publisher to its listener: for `emit` the first argument, a literal's value or a template's text as §8.1 spells a URL, which `@OnEvent("order.created")` names; for `publish` the class its argument constructs (`constructedArgs`, lang-plugin.md §4.4), which `@EventsHandler(OrderCreated)` names. It is `*` where the call spells neither: an event a variable or an array names, and every `publishAll`, whose events are a list. An edit to the event alone moves `syntax`, as an edit to a job's name does (§8.4).

### 8.10 `effects-prisma` and `effects-drizzle`

What a React ref holds is no client by its shape. `dbRef.current.delete(id)` beside `const dbRef = useRef(new Set())` has the shape of a delegate call on a model named `current`, and `clientRef.current.update(state)` that of a builder on one of Drizzle's clients, whatever the file imports. A call through the `current` of a value whose name ends in the word `ref`, or that `useRef` or `createRef` makes (`receiverRootCall`), is therefore neither plugin's (`receiverHeldByRef` in `@aburi/plugin-registry/plugin-input`), unless the ref's own type says it holds the library's client (`useRef<PrismaClient>(null)`), which `receiverType` carries (lang-plugin.md LP20n20). A model that is itself named `current` is still one on a client (`prisma.current.findMany()`), since what stands in front of it is no ref.

What a delegate call asks for is in its first argument, so `effects-prisma` answers its key paths as `clauses` (§4.4.1): `prisma.order.updateMany({ where: { id, userId }, data: { status } })` names `data.status`, `where.id` and `where.userId`. A column a `select` or an `include` switches off with `false` is left out, as Prisma reads it. One an `omit` holds `false` is `omit.!hash`: it brings back a column the client was made to omit. `AND`, `OR` and `NOT` hold a condition an element.

`effects-drizzle` reads a relational query's options the same way, a relation `with` turns off left out and a column `columns` takes away written with a `!` (`db.query.users.findMany({ columns: { hash: false } })` names `columns.!hash`). A `select`, a `selectDistinct` and a `selectDistinctOn` name the keys of the selection they are handed, and every statement the methods chained on it that decide which rows and columns it reads or writes, or how (`where`, the joins, `limit`, `for`, `onConflictDoUpdate`, `returning`, …), as §8.8 reads Kysely's: `db.delete(users).where(eq(users.id, id))` names `where`. The columns a chained `where` compares are not said, for the reason given there.

A raw query is read by the statement where the call spells it, as §8.8 reads one, with its keywords as `clauses`, whatever method it is handed to: a string (`prisma.$executeRawUnsafe("…")`, `db.execute("…")`) or the name of a `const` of the file that holds one, the template a Prisma method is the tag of (`` prisma.$queryRaw`…` ``), or what `` Prisma.sql`…` `` and `Prisma.raw("…")`, and Drizzle's `` sql`…` `` and `sql.raw("…")`, are handed in the argument's place. Those are read as the library's where an import binds the name from it. So `` prisma.$queryRaw`delete from session returning *` `` is a `db.write`, and a `commit` stays in `calls[]`. A statement a tag builds for a `const` (``const all = sql`…` ``), one an import or another function gives, and a text that does not say what it does, are declined (§4.5), as `$queryRawTyped`, `$runCommandRaw` and `aggregateRaw` always are.

### 8.11 `effects-node`

`effects-node` classifies what a program asks of the platform it runs on. Each function is known by one name however the file reaches it: `fs.readFile` for `readFile` of `node:fs/promises`, `fs.promises.readFile` and `fsp.readFile` beside `import { promises as fsp } from "fs"`. A module's function is read through the import or the `require` that binds the target's leading name, through a workspace barrel's re-export too, and through a `require` written in place or held by a `const` of a function (`require("dotenv").config()`, by the `receiverCall`). A global is read where nothing around the call declares its name (`unboundHead`), under `globalThis`, `window`, `self` or `global` as well, so a parameter named `process` or a `setTimeout` the module declares is left alone.

| effect | from |
|---|---|
| `fs.read` | `readFile`, `readdir`, `stat`, `access`, `exists`, `realpath`, `createReadStream`, `watch` and their like, with `Sync` or not; `fs-extra`'s `readJson` and `pathExists`; a `FileHandle`'s `read`, `readFile`, `readLines`, `stat` …, by its type or beside `const file = await open(path)` (`receiverAwaitedCall`) |
| `fs.write` | `writeFile`, `appendFile`, `mkdir`, `rm`, `rename`, `copyFile`, `chmod`, `createWriteStream` and their like; `fs-extra`'s `outputFile`, `ensureDir`, `copy`, `move`, `remove`, `emptyDir` …; a `FileHandle`'s `write`, `writeFile`, `truncate` … |
| `fs.read` or `fs.write` | `open` and `openSync`, by the flags: `r`, the default, reads, and one with `w`, `a` or `+` writes and is a clause (`flags.w`) |
| `process.spawn` | `exec`, `execFile`, `spawn` and `fork` of `node:child_process`, with `Sync` or not, `cluster.fork`, `execa`'s functions, those of the default export it had up to version 5 included, its `$` and `zx`'s with their `sync`, and `cross-spawn` |
| `env.read`, `env.write` | a member of `process.env` or `import.meta.env` read, and one assigned or deleted, whose clause is `write` (§4.6); `process.loadEnvFile()` and `dotenv`'s `config()`, which write it |
| `process.exit` | `process.exit()`, `process.abort()`, and an assignment to `process.exitCode` |
| `process.signal` | `process.on("SIGTERM", …)`, `once` and the other ways to add a listener, one chained on another included, for an event whose name starts with `SIG`; `process.kill(pid)`; and `kill()` on what `spawn`, `fork` or another of `process.spawn`'s functions gives back, or on a `ChildProcess` |
| `network.http` | `request` and `get` of `node:http` and `node:https` |
| `network.ws` | `new WebSocket(url)`, the platform's or the `ws` package's, and `send`, `ping` and `pong` on one |
| `time.timer` | `setTimeout`, `setInterval` and `setImmediate`, global, from `node:timers` or from `node:timers/promises`, and its `scheduler.wait` |
| `time.now` | `Date.now()`, `new Date()` with no argument and `Date()`, `performance.now()`, `process.hrtime()` and `process.hrtime.bigint()`, and the functions of `Temporal.Now` that give a time |
| `random` | `Math.random()`, and `randomUUID`, `randomBytes`, `randomInt`, `randomFill` and `getRandomValues` of `node:crypto` or the global `crypto` |

Each is `high`. `derivedBy` is `effects-plugin:node:<function>`, then what the call acts on where it takes such an argument: the path (`fs.readFile:config.json`; the one written, for a function that takes two), the command (`child_process.exec:git log *`), the exit code, the signal, the variable (`process.env:PORT`), the socket's URL. It is spelled as §8.1 spells a URL, and is `*` where the source does not say it.

A request declares its `request` as `effects-fetch` does, the URL as the first argument spells it or as an options object there gives it: `protocol` from the module, `hostname` before `host`, `localhost` where neither is written, `port`, and `path`, `/` by default. The two are joined as §8.1 joins a base and a URL, so a path a substitution opens is `*/users` under a host that may be the workspace's or is not spelled. The method is what the options say, which Node.js sends for `get` too, whose own `GET` stands where they name none or do not say. One argument of `request` the source does not spell is a URL or options naming any method, so its method is `*`.

`promisify` gives back a function that does what the one it is handed does. `run("ls")` beside `const run = promisify(exec)` is read by that function's name (`calleeCall` and its `pathArgs`, or its `requiredArgs` for `promisify(require("child_process").exec)`, lang-plugin.md §4.4). Where another module makes it (`ImportEdge.values`, §4.3), the name it was made of is that module's and nothing says what binds it there, so `promisify` of `node:util` handed a name `node:child_process` or `node:fs` exports is read as that function at `medium`. A function `requiredArgs` names is known whichever module made it, and is `high`.

`execa`'s functions and `zx`'s `$` handed an object literal run nothing: they give back the function with those options bound. So `` $({ quiet: true })`npm ci` `` starts one process, at the tag, and `` q`ls` `` beside `const q = $({ quiet: true })`, in the file or in a module it imports, is read as `$` is.

What it leaves alone, each a known limit: an alias of a module's member (`const load = fs.readFile`), what a function takes apart of a `require` of its own (`const { exec } = require("child_process")`), and one of `process.env`, whose own line reads the environment whole; a child's `stdin`, a stream's `write` and `process.stdout`, which the core drops ([`drop-list.md`](./drop-list.md) §5.1); `net`, `tls`, `dgram`, `dns` and `http2`; and the servers these modules listen with. `state.mutate` and `collection.mutate` are about a program's own memory and no plugin emits them ([`ir-schema.md`](./ir-schema.md) §9.1).

### 8.12 `effects-sql`

`effects-sql` classifies a statement by its text where the code hands it to a database driver with no ORM between: `pg` and `pg-pool`, Neon's `@neondatabase/serverless`, `postgres`, `mysql2` and `mysql`, `better-sqlite3`, `sqlite3`, `sqlite` and Node.js's own `node:sqlite`. A receiver is one of a driver's objects as §7.1 reads one, and each object has methods that take a statement:

| object | from | a statement | a transaction |
|---|---|---|---|
| a pool, a client or a connection | `new Pool()`, `new Client()`, `createPool()`, `createConnection()`, what `connect()`, `getConnection()` or `promise()` gives back, or a method of an event emitter's (`new Pool().on("error", log)`) | `query`, `execute` | `beginTransaction` |
| an open SQLite file | `new Database(path)`, `new DatabaseSync(path)`, `open(options)`, and past a method that gives the database back, `unsafeMode()` | `exec`, `run`, `get`, `all`, `each` | `transaction` |
| a tag | `postgres(url)`, `neon(url)`, what `reserve()` gives back | a template it is tagged on, `query`, `file`, `unsafe` | `begin`, `savepoint`, `transaction` |
| a prepared statement | `prepare(text)` of a database or a connection, through its `bind`, `pluck`, `raw`, `expand` and `safeIntegers` | `run`, `get`, `all`, `each`, `iterate` and `execute` run the text it was prepared from | |

What a promise gives is read through `receiverAwaitedCall`, so `client.query(…)` beside `const client = await pool.connect()` is a client's. A tag is itself what is called, so it is read by `calleeCall`, `calleeAwaitedCall` and `calleeType` (`libraryCalleeOf`, §7.1).

The text is read as §8.8 reads one, off the first argument `readStatementArgument` reads (§4.4.1) or the `text` or `sql` of an object there: `pool.query({ text: "…", values })` and `connection.query({ sql: "…" })`. A tag that builds a statement for a driver (`` pool.query(SQL`…`) `` of `sql-template-strings`, `sql-template-tag` and `@nearform/sql`) sends nothing itself, and a method of what it builds (`` SQL`…`.append("…") ``) is handed another part of the statement, so a `query` handed its result is declined. A `const` that holds a prepared statement is followed to its `prepare`, in the file or in the module it is imported from (`receiverMaker`, §7.1). `BEGIN` is `db.transaction`, and what ends one, `COMMIT` and `ROLLBACK`, is no effect of its own.

An object the source declares is `high`, and one told by its name `medium`: `client` in `pool.connect((err, client) => …)`, `conn`, `db`, `tx`, `sql`, and a function called `query`, `execute`, `sql`, `db`, `tx` or `trx`, by its whole name, for one of the workspace's around a driver's (`import { query } from "./db"`). These names are common, and so are methods named `get` and `run`, but each is taken for a driver's only in a file that reaches one, if through a module it imports, and only beside a text that reads as a statement. So here a name an import binds is placed too, unless its module declares it to be another package's (`LibraryModel.gates`, §7.1), and nothing placed by its name alone is declined.

A template is declined only where the call shows that it is sent: awaited, alone or in an awaited `Promise.all`, or with a method of a query called on it, `` sql`…`.values() ``. Any other, `` sql`WHERE id = ${id}` ``, may be a part of the statement another one sends, and only the whole one is an effect.

What it leaves alone, each a known limit: a statement held by a `let`, a field or another module's `const`; one a function builds; a callback's rows; a query stream (`pg-query-stream`, `pg-cursor`); and `COPY`.

`derivedBy` is `effects-plugin:sql:read`, `:write`, `:tx` or `:migration`. The table is not in the effect, as in §8.3, and the clauses are the statement's.

### 8.13 `effects-mongodb`

`effects-mongodb` classifies what a call of the `mongodb` driver's sends, with no Mongoose between (§8.7). A receiver is one of the driver's objects as §7.1 reads one, followed back from the collection to the client: `users.insertOne(user)` beside `const users = db.collection("users")` and `const db = client.db("app")`.

| object | method | effect |
|---|---|---|
| collection | `find`, `findOne`, `count`, `countDocuments`, `estimatedDocumentCount`, `distinct`, `aggregate`, `watch`, `indexes`, `listIndexes`, `listSearchIndexes`, `indexExists`, `indexInformation`, `isCapped`, `options` | `db.read` |
| collection | `insertOne`, `insertMany`, `updateOne`, `updateMany`, `replaceOne`, `deleteOne`, `deleteMany`, `findOneAndUpdate`, `findOneAndReplace`, `findOneAndDelete`, `bulkWrite`, version 4's `insert`, `update` and `remove`; a bulk operation's `execute` | `db.write` |
| collection | `createIndex`, `createIndexes`, `dropIndex`, `dropIndexes`, the search indexes' `create…`, `update…` and `drop…`, `drop`, `rename` | `db.migration` |
| database | `aggregate`, `collections`, `listCollections`, `indexInformation`, `stats`, `watch`; `createCollection`, `createIndex`, `dropCollection`, `dropDatabase`, `renameCollection` | `db.read`; `db.migration` |
| client | `watch`; `bulkWrite` | `db.read`; `db.write` |
| session | `startTransaction`, `withTransaction` | `db.transaction` |
| `GridFSBucket` | `find`, `openDownloadStream`, `openDownloadStreamByName`; `openUploadStream`, `openUploadStreamWithId`, `delete`, `rename`; `drop` | `db.read`; `db.write`; `db.migration` |

`derivedBy` is `effects-plugin:mongodb:<read|write|tx|migration>:<collection>`. The collection is the text `collection(…)` or `createCollection(…)` is handed, by the call that made the receiver, in the file or in the module it is imported from (`receiverMaker`, §7.1), and `*` where the source does not spell it. Its clauses are the key paths of what it asks for under what each argument is: `filter.team`, `update.$set.name`, `options.upsert`, `document.email`, `replacement.*`, each condition of an `$and`, an `$or` or a `$nor` counted (§4.4.1), and the `filter`, `sort`, `limit`, `skip` and `project` chained on a `find`. So a query that loses a condition is a logic change.

An object the source declares is `high`. One told by its name is `medium`: `db`, `client`, `mongo` and `session` in a file that reaches the driver, if through a module it imports, which is how a function of the workspace gives a database (`const db = getDb()`), and `collection`, `coll`, `bulk` and `bucket` only where the file, or the module an import takes the name from, imports the driver itself: a list called `collection` has a `find`, and another store's bucket a `delete`.

What it leaves alone, each a known limit: an `aggregate` whose pipeline ends in `$out` or `$merge`, which is a read here; a cursor a `const` holds, whose `sort` or `limit` is no clause of the `find` that made it; and a collection a function of the workspace gives back (`const users = await usersCollection()`), unless its name says it is one.

### 8.14 `effects-aws`

`effects-aws` classifies what a call of the AWS SDK for JavaScript asks a service for. Version 3 sends a command, and the command says it, whatever the client is held by: `client.send(new PutObjectCommand({ Bucket: "a" }))`, or `client.send(command)` beside `const command = new PutObjectCommand(…)`, is read off the construction (`constructionArgs`, lang-plugin.md §4.4), whose class an import binds to `@aws-sdk/client-<service>` or `@aws-sdk/lib-dynamodb`. So a client a function is handed, or a class of the workspace's holds, needs no declaration, and each is `high`. An operation is asked for in four other ways:

| call | operation |
|---|---|
| `new S3({}).putObject(input)`, `DynamoDBDocument.from(client).put(input)`; `s3.upload(input)` and `new AWS.DynamoDB.DocumentClient().get(input)` of version 2, any service of `aws-sdk` or `aws-sdk/clients/<service>` | the method's name |
| `paginateListObjectsV2(config, input)`, and `s3.paginateListObjectsV2(input)` of a whole client | the one it repeats |
| `new Upload(options).done()` of `@aws-sdk/lib-storage`, and `new AWS.S3.ManagedUpload(options).promise()` or its `send` of version 2 | `Upload` |

A service and its operation give the effect:

| service | operations | effect |
|---|---|---|
| S3 | `Get…`, `Head…`, `List…` and `Select…`; every other of a bucket, an object or an upload | `storage.read`; `storage.write` |
| DynamoDB, its document client included | `Get`, `BatchGet`, `TransactGet`, `Query`, `Scan`, `SearchVectors`, `Describe…` and `List…`; `Put`, `Update`, `Delete`, `BatchWrite` and `TransactWrite`, each with or without `Item`; of a table, a backup or a time to live | `db.read`; `db.write`; `db.migration` |
| RDS Data, Redshift Data | a statement, by its text as §8.8 reads one; `BeginTransaction` | the statement's; `db.transaction` |
| SQS, Kinesis, Firehose | `SendMessage`, `SendMessageBatch`, `PutRecord`, `PutRecords`, `PutRecordBatch`; `ReceiveMessage`, `GetRecords`, `SubscribeToShard` | `queue.publish`; `queue.consume` |
| SNS, EventBridge | `Publish`, `PublishBatch`, `PutEvents` | `event.publish` |
| SES, versions 1 and 2 | `Send…` | `email.send` |
| Lambda | `Invoke`, `InvokeAsync`, `InvokeWithResponseStream` | `network.rpc` |
| any other, and any other operation of these | | `network.http` |

`derivedBy` is `effects-plugin:aws:<service>.<Operation>`, and where the service has one, `:` and what the input names the operation's subject by: its `Bucket`, `TableName`, `QueueUrl`, `StreamName`, `DeliveryStreamName`, `TopicArn` or `FunctionName`, `*` where the source does not spell it. The clauses are the operation and the key paths of the input, since every command goes through the same `send`: a `PutCommand` that loses its `ConditionExpression`, and one that becomes a `DeleteCommand`, are each a logic change.

A client whose name says its service (`s3`, `sqsClient`, `docClient`) is `medium`, in a file that reaches the SDK, and only for an operation the table gives an effect of its own.

`send` of a client the source declares, handed anything else, is declined, and so is a statement whose text does not say what it does (§4.5). A URL signed for someone else to use (`getSignedUrl`, `createPresignedPost`) sends nothing, and `destroy`, `on` and `config` are the client's own.

What it leaves alone, each a known limit: a command a function builds, on a client nothing declares; what an `Upload` was made with, which its `done()` does not show; and the waiters (`waitUntilTableExists`, and `s3.waitUntilObjectExists` of a whole client), which ask until something is so.

### 8.15 `effects-supabase`

`effects-supabase` classifies what a call of a Supabase client asks its project for. A client is what `createClient`, `createBrowserClient` or `createServerClient` gives, from `@supabase/supabase-js`, `@supabase/ssr`, one of the older `@supabase/auth-helpers-*` or `@nuxtjs/supabase`, or a value declared `SupabaseClient`, read as §7.1 reads one, and its parts are read off it:

| part | method | effect | `derivedBy` ends in |
|---|---|---|---|
| a table, `from("users")` or `schema("s").from("users")` | `select`; `insert`, `update`, `upsert`, `delete` | `db.read`; `db.write` | `:read:users`; `:write:users` |
| the database | `rpc(name, args, { get: true })` | `db.read` | `:rpc:<name>` |
| `storage` | `getBucket`, `listBuckets`; `createBucket`, `updateBucket`, `emptyBucket`, `deleteBucket`, `purgeBucketCache` | `storage.read`; `storage.write` | `:storage.<method>:<bucket>` |
| a bucket, `storage.from("avatars")` | `download`, `list`, `listV2`, `info`, `exists`; `upload`, `uploadToSignedUrl`, `update`, `move`, `copy`, `remove`, `purgeCache`; `createSignedUrl`, `createSignedUrls`, `createSignedUploadUrl` | `storage.read`; `storage.write`; `network.http` | `:storage.<method>:<bucket>` |
| `functions` | `invoke` | `network.http` | `:functions.invoke:<name>` |
| `auth`, its `admin` and its `mfa` | what asks the server: `getUser`, `signInWithPassword`, `signOut`, `updateUser`, `deleteUser` … | `network.http` | `:auth.<method>` |
| a channel, `channel("room")` | `subscribe`, `send`, `track`, `untrack`, `unsubscribe`; `httpSend` | `network.ws`; `network.http` | `:channel.<method>:<room>` |

The query is what its first method says, and the methods chained on it narrow it: the clauses are the columns a `select` names, each under the relation it is read off (`select.id`, `select.posts.title`), the keys that are written (`values.name`), those of the options (`options.onConflict`), and each filter or modifier in the chain (`eq`, `in`, `order`, `limit`, `single`). A relation a `select` reads no column of is named itself, `select.team!inner` for `team!inner()`, which says which rows are read, and so is what a function gives, `select.amount.sum`. Any other call names the keys of what it sends and of its options (`values.email`, `options.upsert`), `*` for one the source does not spell. So a `delete` that loses its `eq`, and an `upload` that gains an `upsert`, are logic changes.

`rpc` without `{ get: true }` is declined (§4.5): the function may write. `getSession` reads what the client holds, `signInWithOAuth` sends the browser elsewhere, and `getPublicUrl` builds an address itself, where the server signs one, so each stays in `calls[]`.

A client a function of the workspace gives back (`const supabase = await createClient()` beside `import { createClient } from "@/lib/supabase/server"`) is told by its name, at `medium`. So is one a framework hands a route with no import in the file (SvelteKit's `locals.supabase`): a name holding the word `supabase` places a client in any file, and `client` and `channel` only in one that reaches the library.

What it leaves alone, each a known limit: a filter added to a query a name holds (`query = query.eq("team", id)`), which is no clause of the query; and what a row-level policy lets through, which is in the database.

### 8.16 `effects-stripe`

`effects-stripe` classifies a call of the Stripe API as `network.http`: any method of any resource of a client, `stripe.charges.create(…)`, `stripe.checkout.sessions.create(…)`, `stripe.v2.core.events.retrieve(…)`, and `rawRequest`. The API gains resources with every release, so the plugin lists none: a member of a client is a resource, a member of a resource is another, and a method is told from both by the verb it begins with, whose result is no resource. In the browser it is what `loadStripe` and `useStripe` give, whose `confirmPayment`, `createPaymentMethod`, `retrievePaymentIntent` and `redirectToCheckout` ask the same API.

`derivedBy` is `effects-plugin:stripe:<resource>.<method>`, `checkout.sessions.create`, the namespace of the first version left out. The clauses are the key paths of the parameters and of the request's options, `line_items.price` and `idempotencyKey`, and `*` for either where the source does not spell it, so a charge that loses its idempotency key is a logic change. The id of an object, the first argument of any method but the likes of `create` and `list`, is none.

A client is placed by its type, by the construction or the call that made it, or by what the name it is imported by holds, at `high`. A name holding the word `stripe` places one at `medium` in any file, where a service of the workspace holds the client too (`this.stripeService.client.refunds.create(…)`), and only for the verbs most resources share: an element of a page is called `stripe` too, and its `classList.add` is no resource's.

`webhooks.constructEvent` reads what was sent to the program, `oauth.authorizeUrl` builds an address and `on` listens to the client, so each stays in `calls[]`.

### 8.17 `effects-socketio`

`effects-socketio` classifies what a program sends over Socket.IO as `network.ws`:

| object | method | `derivedBy` ends in |
|---|---|---|
| a server or a namespace of `socket.io`, a socket of one, and what `to`, `in`, `except`, `of`, `broadcast`, `volatile`, `local`, `timeout` and `compress` give of them | `emit`, `emitWithAck`, `serverSideEmit`, `serverSideEmitWithAck` | `:<method>:<event>` |
| the same | `send`, `write`, `disconnect`, `disconnectSockets` | `:<method>` |
| the module `socket.io-client` | `io(url)`, `connect(url)` | `:connect:<url>` |
| a socket of a client's | `emit`, `emitWithAck`; `send`, `connect`, `open`, `disconnect` | `:<method>:<event>`; `:<method>` |

The clauses are which sockets the message goes to, `to` and `broadcast` among them, in the chain or in the call that made the receiver, and the keys of what is sent, or of the options a connection is made with, `*` for what the source does not spell. So a message no longer kept to a room is a logic change.

An object is placed by its type (`@WebSocketServer() server: Server`), its construction, or the call that gave it, at `high`. The socket a connection hands its listener is told by its name, `socket`, at `medium`, as `io` and a `namespace` are, in a file that reaches the library; `io` alone places a server in any file, since a route is handed one with no import (`req.io.emit(…)`), and only for the methods that emit: a console or a stream is called `io` too, and has a `write`.

A listener (`on`, `once`, `use`), a room joined or left, and an acknowledgement a handler calls send nothing the plugin reads.

### 8.18 `effects-mail`

`effects-mail` classifies a message a library is handed to mail as `email.send`:

| library | call |
|---|---|
| `nodemailer` | `sendMail` of what `createTransport` gives, or of a `Transporter` or a `Mail` |
| `@nestjs-modules/mailer` | `sendMail` of a `MailerService` |
| `resend` | `emails.send` and `emails.create`, the same of `batch`, and `broadcasts.send` |
| `@sendgrid/mail` | `send` and `sendMultiple`, of the module or of a `MailService` |
| `postmark` | `sendEmail`, `sendEmailWithTemplate`, `sendEmailBatch` and `sendEmailBatchWithTemplates` of a `ServerClient` |
| `mailgun.js` | `messages.create(domain, message)` of a client |

A message SES sends is `effects-aws`' (§8.14). `derivedBy` names the library and the method, `effects-plugin:mail:resend.emails.send`. The clauses are the message's keys, `to`, `bcc`, `template`, and those of the options Resend takes beside it, `options.idempotencyKey`, so a recipient it gains is a logic change; the messages of a list are `*`.

A sender is placed by its type, by what made it, or by what the name it is imported by holds, at `high`, and by its name at `medium` in a file that reaches one of the libraries: `transporter`, `transport`, `mailer` and `smtp`, and one holding the word `resend`, `postmark` or `sendgrid`. What else a sender does, `verify` or `setApiKey`, stays in `calls[]`, and so does a Resend client's other resources.

### 8.19 `effects-knex`

`effects-knex` classifies a statement built with Knex. A builder sends nothing until it is awaited, and every call of its chain says a part of the one statement, so the chain is one effect, on its first call: the call of an instance (`db("users")`) or of its first method (`db.select("id").from("users")`). What the statement does is read off the names of the chain (`chainedCalls`) and what each is handed (`chainedArgs`, lang-plugin.md LP20n26): a chain with `insert`, `update`, `upsert`, `del`, `delete`, `truncate`, `increment` or `decrement` is `db.write`, and any other that opens a table `db.read`. One that opens none is no effect, `db.withSchema("audit")` or `db.debug(true)` alone, whose methods only set a statement up (`with…`, `queryContext`, `transacting`, `connection`, `timeout`, `options`, `comment` and the like), and neither is one that ends in `toSQL`, `toQuery` or `toString`, or a change of the schema that does, which spells the statement for the caller and sends nothing.

| call | effect |
|---|---|
| a chain, `batchInsert(table, rows)` | `db.read` or `db.write` |
| `raw(text)` of an instance or its `schema` | what §8.8 reads off the text |
| `transaction`, `transactionProvider`, `savepoint` | `db.transaction` |
| a method of `schema`, each a statement of its own | `db.migration`; `hasTable` and `hasColumn` `db.read`, `refreshMaterializedView` `db.write` |
| a method of `migrate`; `seed.run` | `db.migration`, and `db.read` for `status`, `list` and `currentVersion`; `db.write` |

An instance is itself a function, so it is read as a receiver and as a callee (`libraryReceiverOf` and `libraryCalleeOf`, §7.1), and what calling one gives is a query, whatever either is named (`results`). `knex` is the package's export only where no scope inside the module declares it (`localHead`): a migration's parameter goes by the same name beside `import { knex } from "knex"`. A type, `knex(config)` in the file or in another module, and what a transaction gives are `high`. A name is `medium`: `db`, `conn`, `trx` and the like where the file reaches Knex, and `knex` as the last word of a name or before a word for an instance (`readKnex`, `knexClient`) wherever it is, since Fastify's `fastify.knex("users")` has no import in sight; `knexLogger.debug(…)` and `knexErrors.first()` are of something else. A member called is an instance only by that word or beside a method of a statement down its chain, since `mongo.db("app")` opens another library's database.

A `const` that holds a statement in progress has its effect where the statement is opened. A call on it afterwards is counted once more only where it makes another statement of it, by a write, a table named or a `clone()`. What a `const` holds of a statement that was awaited is its rows, whose own methods (`rows.with(0, row)`, `row.delete()`) are no part of one. What a module or a class holds is not sent there unless the module waits for it (`inAwait`, `chainInAwait`), so the function that goes on with it has the effect, in the file or in one that imports it, with the table it was opened on. A function that a module's `const` hands to another, `asyncHandler(async (req) => { … })`, sends its statements when it is called (`inFunction`).

The clauses are the methods the statement is built with, each with the columns it names: `where.team`, `select.email`, `update.name`, `leftJoin.orders`, `limit`. A comparison names its operator unless it is equality (`where.age.>=`), `andWhere` is `where`, `del` is `delete`, and a column the source does not spell is `*`. `derivedBy` is `effects-plugin:knex:<read|write|migration>:<table>`, `*` for one the source does not spell, and `effects-plugin:knex:tx`. Raw SQL whose text it cannot read is declined as `effects-plugin:knex:raw-sql` where the instance is declared and the call is sent, and left alone elsewhere, where it may be a part of the statement another call builds.

### 8.20 `effects-sequelize`

`effects-sequelize` classifies calls of Sequelize's, through `sequelize`, `@sequelize/core`, `sequelize-typescript` and `@nestjs/sequelize`. An object is read as §7.1 reads one:

| object | from | effects |
|---|---|---|
| a model | a class that extends `Model`, what `define`, `model` or `getRepository` gives, a member of a connection's `models`, a type `ModelStatic`, `ModelCtor`, `ModelDefined` or `Repository`, and what `scope`, `unscoped`, `schema` or one of `@sequelize/core`'s names for them (`withScope`, `withInitialScope`, `withoutScope`, `withSchema`) gives | `find…`, `count`, `max`, `min`, `sum`, `aggregate` and `describe` `db.read`; `create`, `bulkCreate`, `update`, `upsert`, `destroy`, `restore`, `truncate`, `increment`, `decrement`, `findOrCreate` and `findCreateFind` `db.write`; `sync`, `drop` and `dropSchema` `db.migration` |
| an instance | a value declared with such a class or made by `new`, what `create`, `build`, `findOne` or `findByPk` gives | `reload` `db.read`; `save`, `update`, `destroy`, `restore`, `increment` and `decrement` `db.write` |
| a connection | `new Sequelize(url)`, the `sequelize` of any of the others | `query` and `queryRaw` by their text (§8.8); `transaction` and `startUnmanagedTransaction` `db.transaction`; `truncate` and `destroyAll` `db.write`; `sync`, `drop` and the schemas' methods `db.migration` |
| a query interface | `getQueryInterface()`, a type `QueryInterface` or `AbstractQueryInterface`, the name `queryInterface` in any file, which a migration is handed with no import | every change of a table, a column, an index, a constraint, a function or a trigger `db.migration`; the bulk methods, `truncate` and those of one row `db.write`; those that ask `db.read` |

The scan says which package class a workspace class extends, called on itself as much as on an instance and through `super` in either (`inheritedFrom`, §4.3), and what an imported name holds, whichever module made the connection it was defined on (`ImportEdge.values`, lang-plugin.md §5.1).

An association gives an instance methods of its own, `getOrders`, `countOrders`, `hasOrder`, `setOrders`, `addOrder`, `createOrder` and `removeOrder`, and sequelize-typescript `$get("orders")` and the rest. Each is read by its verb on an instance the source declares, and by the type a class declares it with, `HasManyGetAssociationsMixin`. On one told by its name it is read only where something waits for it, since `user.getFullName()` is as likely the class's own. Where the class of the model the instance goes by declares the method, by the call that gave it or by its name, the call is the class's own at all times (`methodOf`, lang-plugin.md §5.1): `await user.createToken()` beside `class User extends Model { async createToken() {} }`.

A name places a receiver at `medium` where nothing declares it. A class's name is a model's (`User`, `db.User` of the object sequelize-cli writes) beside an import of Sequelize or behind one of a module that imports it, and beside a method no other library is likely to have wherever the file reaches Sequelize. An instance goes by the name of a model the file imports: `req.user.save()` beside `import { User } from "./models"`. A global's name is none (`Object.create()`), and neither is a class or an object of the workspace's that declares or holds the method itself (`workspaceMember`): `UserService.create(id)` beside `exports.create = …` in `./user.service`.

The clauses are the keys of what a call is handed: the options as they are written (`where.team`, `attributes`, `limit`, `include.where.open`, an entry per table included), the columns written under `values`, and a column named under `field`. `derivedBy` is `effects-plugin:sequelize:read`, `:write`, `:tx` or `:migration`, with the table after it for a method of the query interface that is handed one. The text of a statement is that of the first argument, of the `query` of an object there, or what `literal(…)`, `sequelize.literal(…)` or a `` sql`…` `` of the package's is handed in its place. One the plugin cannot read is declined as `effects-plugin:sequelize:raw-sql`.

### 8.21 `effects-messaging`

`effects-messaging` classifies what a program hands a message broker and takes from it, through `kafkajs`, the interface `@confluentinc/kafka-javascript` shares with it, `amqplib`, its callback API included, and `amqp-connection-manager`. An object is read as §7.1 reads one, by the calls that lead to it (`new Kafka(config).producer()`, `await (await amqp.connect(url)).createChannel()`), by its type, or at `medium` by its name in a file that reaches one of the packages: `producer`, `consumer`, `kafka`, `channel`, `ch`, `connection`, `conn`, `amqp` and `rabbitmq`.

| call | effect | `derivedBy` ends in |
|---|---|---|
| `send` of a producer or its transaction | `queue.publish` | the topic |
| `sendBatch` | `queue.publish` | `*` |
| `subscribe` of a consumer | `queue.consume` | the topic, `*` for several |
| `run` of a consumer | `queue.consume` | `*` |
| `sendToQueue` of a channel | `queue.publish` | the queue |
| `publish` of a channel | `queue.publish` | the exchange, `:` and the routing key; the key alone for the exchange with no name, which hands a message to the queue of that name |
| `consume`, `get` of a channel | `queue.consume` | the queue |

A Kafka consumer names what it takes with `subscribe` and says how it takes it with `run` (`autoCommit`, `eachBatch`), so both are effects and an edit to either shows. The clauses are the keys of the options, and of a message a producer sends (`messages.key`); a topic, which `derivedBy` holds, is none. `derivedBy` is `effects-plugin:messaging:publish:<name>` or `:consume:<name>`. Connecting, acknowledging, committing an offset, and declaring a topic, a queue or an exchange are no effect: the core vocabulary has none for them.

## 9. Pattern-Matching Implementation Examples

### 9.1 Prisma effect plugin (pseudocode)

```ts
import {
  assertNonEmptySegments,
  hasLiteralFirstArgument,
  identifierMentions,
  importGate,
  receiverTypeFromMatchingModule,
  typedReceiverConfidence,
} from '@aburi/plugin-registry/plugin-input'
import { argumentClauses } from '@aburi/plugin-registry/clauses'
import { readStatementArgument } from '@aburi/plugin-registry/statements'
// `prismaClientModuleMatcher` over `pluginOptions["effects-prisma"].clientModules`, built once a config.
import { clientModuleMatcherFor } from './options'

const READ_METHODS = /^(findUnique|findFirst|findMany|count|aggregate|groupBy)$/
const WRITE_METHODS = /^(create|createMany|update|updateMany|upsert|delete|deleteMany)$/
const TX_METHOD = '$transaction'
const RAW_QUERY_METHODS =
  /^\$(queryRaw|queryRawUnsafe|queryRawTyped|executeRaw|executeRawUnsafe|runCommandRaw)$/

// Words a Prisma client binding is spelled with. `client` is deliberately absent: it
// matches `apiClient` / `httpClient`, whose `<client>.<resource>.<verb>` shape is a
// delegate call's shape exactly (§5.4).
const PRISMA_CLIENT_WORDS = new Set(['prisma', 'db', 'database', 'orm', 'tx', 'trx'])
// No model is named after a client, Drizzle's included (§5.4 item 2).
const CLIENT_BINDING_WORDS = new Set([...PRISMA_CLIENT_WORDS, 'drizzle', 'conn', 'connection'])

export const plugin: EffectPlugin = {
  manifest: { /* see plugin-effects-prisma.json */ },

  async init(ctx) {},

  classify(call, ctx) {
    const origin = { plugin: 'effects-prisma', filePath: ctx.file.path }

    // decompose the identifier chain: "prisma.invoice.create" → ["prisma", "invoice", "create"]
    // The shared guard rejects an unnormalized callee instead of splitting it silently, and
    // runs before the import gate so an upstream bug is not narrowed to Prisma files.
    const { segments: parts, last: method } = assertNonEmptySegments(call.target, origin)

    // `@prisma/client` and its subpaths, a driver adapter or client extension, a client
    // generated to `generated/prisma`, and the modules `clientModules` names.
    const isPrismaClientModule = clientModuleMatcherFor(ctx.config)

    // Does this file use Prisma at all, itself or through a module it imports from (§4.3)?
    // Necessary, never sufficient (§5.4).
    const gate = importGate(ctx.file.imports, parts[0], origin, isPrismaClientModule)
    if (gate === null) return null
    // A receiver declared with Prisma's own type is its client whatever it is called (§5.4).
    const typed = receiverTypeFromMatchingModule(
      ctx.file.imports, call.receiverType, origin, isPrismaClientModule,
    )
    // Short of an import of Prisma that is the file's own or binds the leading name, the client
    // must be one its type or its name places.
    const placed = (client) =>
      gate === 'direct' || typed || identifierMentions(client ?? '', PRISMA_CLIENT_WORDS)

    // `<client>.$transaction(...)` is 2 segments, and its callback form takes a second
    // options argument — so it is dispatched before the 3-segment delegate shape and
    // carries its own arity.
    if (method === TX_METHOD) {
      if (parts.length < 2) return null
      if (hasLiteralFirstArgument(call)) return null
      if (!placed(parts[parts.length - 2])) return null
      return {
        effectId: 'db.transaction',
        confidence: typed ? typedReceiverConfidence(call, 2) : tier(parts[parts.length - 2], call, 2),
        derivedBy: 'effects-plugin:prisma:tx',
      }
    }

    // Whether a raw query reads or writes is in the query. Where the call site does not spell
    // it, the call is still Prisma's, and the plugin declines to name its effect (§4.5).
    // Ahead of the literal check, since `$executeRawUnsafe("…")` takes its SQL as one.
    if (RAW_QUERY_METHODS.test(method) && parts.length >= 2) {
      const client = parts[parts.length - 2]
      if (!placed(client)) return null
      const statement = readStatementArgument(call, 0, isPrismaSqlBuilder)
      if (statement === null) return { declined: 'effects-plugin:prisma:raw-query' }
      if (statement.effect === 'none') return null   // `commit` ends what a transaction began
      return {
        effectId: statement.effect,
        confidence: typed ? typedReceiverConfidence(call, Infinity) : tier(client, call, Infinity),
        derivedBy: `effects-plugin:prisma:${statement.effect === 'db.read' ? 'read' : 'write'}`,
        clauses: statement.clauses,
      }
    }

    // A delegate call is `<client>.<model>.<verb>`; the client segment is what stops a
    // two-segment `router.create(...)` from matching.
    if (parts.length < 3) return null

    // No delegate takes a bare literal, so `map.delete("id")` is another API.
    if (hasLiteralFirstArgument(call)) return null

    // A model is named after a table: `this.db.delete(table)` is another ORM's client,
    // unless a Prisma client stands in front of it, as in `prisma.tx.create` (§5.4).
    const model = parts[parts.length - 2]
    const client = parts[parts.length - 3]
    if (CLIENT_BINDING_WORDS.has(model) && !identifierMentions(client, PRISMA_CLIENT_WORDS)) {
      return null
    }
    if (!placed(client)) return null

    // The receiver here is the model's delegate, so only one declared as such carries a type.
    const confidence = typed ? typedReceiverConfidence(call, 1) : tier(client, call, 1)

    // What the call asks for, by key path and never by value (§4.4.1).
    const clauses = argumentClauses(call, 0, { switches: new Set(['select', 'include']), exclusions: new Set(['omit']) })

    if (READ_METHODS.test(method)) {
      return { effectId: 'db.read', confidence, derivedBy: 'effects-plugin:prisma:read', clauses }
    }
    if (WRITE_METHODS.test(method)) {
      return { effectId: 'db.write', confidence, derivedBy: 'effects-plugin:prisma:write', clauses }
    }
    return null
  }
}

// The receiver and the argument count set the tier; neither gates the classification (§5.4).
function tier(receiver, call, maxArguments) {
  if (call.dynamicReceiver) return 'medium'
  if (call.argumentCount > maxArguments) return 'medium'
  // Word-wise against the client vocabulary, so `prismaClient` / `readReplicaDb` match and
  // `cache` / `router` do not — see `namesPrismaClient` in @aburi/effects-prisma.
  return identifierMentions(receiver ?? '', PRISMA_CLIENT_WORDS) ? 'high' : 'medium'
}
```

### 9.2 NestJS lifecycle effect plugin (pseudocode)

```ts
const LIFECYCLE_METHODS = {
  onModuleInit: 'x-nest:lifecycle.on-module-init',
  onApplicationBootstrap: 'x-nest:lifecycle.on-application-bootstrap',
  onModuleDestroy: 'x-nest:lifecycle.on-module-destroy',
  onApplicationShutdown: 'x-nest:lifecycle.on-application-shutdown',
}

export const plugin: EffectPlugin = {
  manifest: { /* see plugin-effects-nest.json */ },
  classify(call, ctx) {
    // If we design effect propagation for "calls to other symbols inside a lifecycle hook body", that is a separate consideration
    // currently "the invocation of the lifecycle hook itself" is not treated as an effect (the framework plugin handles that via extKind)
    return null
  },
  dropCallees: []  // NestJS passes loggers via DI rather than a separate module, so nothing is dropped here
}
```

(NestJS lifecycle does not appear as calls; it is determined by method name and framework boundary, so it is the framework plugin's responsibility, not the effect plugin's.)

### 9.3 Stripe effect plugin (pseudocode)

```ts
import { assertNonEmptySegments, hasMatchingImport } from '@aburi/plugin-registry/plugin-input'

const ACTIONS = {
  charges: 'x-stripe:charge',
  customers: 'x-stripe:customer.create',  // when method is create
  webhooks: 'x-stripe:webhook.deliver',
}

export const plugin: EffectPlugin = {
  manifest: { /* see plugin-effects-stripe.json */ },
  classify(call, ctx) {
    const origin = { plugin: 'effects-stripe', filePath: ctx.file.path }
    const { segments: parts, last: method } = assertNonEmptySegments(call.target, origin)
    if (parts.length < 3) return null
    const resource = parts[parts.length - 2]

    if (!hasMatchingImport(ctx.file.imports, origin, source => source === 'stripe')) return null

    if (resource === 'charges' && method === 'create') {
      return { effectId: 'x-stripe:charge', confidence: 'high', derivedBy: 'effects-plugin:stripe:charge' }
    }
    // ... and so on
    return null
  }
}
```

## 10. Verifiable Properties (Test Criteria)

| ID | Input | Expected |
|---|---|---|
| EP1 | returning an effectId not in the manifest | extraction-time error (detected by the registry) |
| EP2 | classify returns the same output for the same input | purity (no side effects, no held state) |
| EP3 | classify throws from its own classification logic: an `Error`, an `Error` carrying a code that is neither a `PluginInputError` code nor a fault in the plugin set, an `Error` whose `code` and `message` throw when read, or a value that is not an `Error`; or answers `undefined`, a number, a string or a list; on one call, on several calls in several files, from two plugins on one call, and in a file withdrawn for another fault: two Symbols under one id, or `walkBody` throwing on a later Symbol | read as that plugin's `null` (EP5, §5.1.2): a later plugin still classifies the call, a call none claims stays in `calls[]`, the file keeps its Symbols, and the Document is the one a `null` gives but for one `stats.effectClassifyFailures` entry each. One warning for each plugin's first, one more for a plugin that failed on more than one call, and every one in `ScanResult.classifyFailures`, two for a call two plugins throw on; the same at any `--concurrency`, and the exit code unchanged. A withdrawn file's are kept in both |
| EP3a | classify throws an input-contract violation (§4.2) | propagates out of classification rather than degrading to an unclassified call; the core's per-file boundary (lang-plugin.md §7.2) then withdraws the file, names it in `skipped` and in `extractionFailures` with the guard's code (`unnormalized-callee` for an empty target segment), and `aburi scan` exits non-zero |
| EP4 | 2 plugins classify the same call | the first in config order wins (first-match-wins) |
| EP5 | classify returns null | the call stays in `Symbol.calls[]` |
| EP6 | classify returns an EffectClassification | the call moves to `Symbol.effects[]` and does not stay in `Symbol.calls[]` |
| EP7 | plugin declaring `dropCallees` | matching callees are excluded from effects/calls, same as drop-list §5.2 |
| EP8 | logger-only plugin with `effects: []` and `dropCallees: ["appLog"]` | classify keeps returning null, but appLog.* is dropped |
| EP9 | returning any id under `effectPrefixes: ["x-stripe"]` | OK (no individual declaration needed) |
| EP10 | classify returns `confidence: 'low'` | Symbol.effects[].confidence = "low" goes into the IR as-is |
| EP11 | a call matching a plugin's shared-vocabulary shape on a receiver the plugin cannot identify (§5.4) | the effect is still recorded, at `confidence: "medium"` — not `high`, and not dropped |
| EP12 | a call whose shape no signature in the plugin's vocabulary takes: a literal first argument, or no argument to a method that requires one (§5.4 item 1) | `null` (EP5), whatever the receiver: the call stays in `Symbol.calls[]` and the file keeps its Symbols. Not EP3a — the candidate is well formed, so this is a classification decision, not an input-contract violation |
| EP11a | `prisma.user.findMany()` after `import { prisma } from "./lib/db"`, where `lib/db` imports `@prisma/client`; `this.prisma.post.delete(…)` beside `constructor(private prisma: PrismaService)`, where `PrismaService` extends `PrismaClient` (§4.3) | `db.read` and `db.write`, each `high`, with no Prisma import in the file. `this.store.entries.delete({ key })` in the second file stays in `calls[]`: only a module it imports from uses Prisma, and no client name places `store` |
| EP11b | `this.usersService.create(dto)` beside `constructor(private usersService: UsersService)`, `UsersService` a workspace class that declares `create` and the module exports by its name, as its default or under the name an export clause gives it, in a file that also imports a Prisma type (§5.4) | no plugin is asked about the call: it stays in `calls[]`, resolved to `UsersService.create`, and the write the method makes reaches the caller as a propagated effect |
| EP11b1 | with `effects-drizzle`: `this.db.insert(users)` beside `private db = new Db()`, where `class Db extends EventEmitter` writes `insert = raw.insert.bind(raw)`, in a file that imports `drizzle-orm` (§5.4) | `db.write`, as where `Db` extends nothing |
| EP11c | `usersRepo.update(id, dto)` after `import { usersRepo } from "./users.repo"`, where that module imports `drizzle-orm` and exports `new UsersRepo()`; `cache.entries.delete({ key })` after `import { cache } from "./lib"`, where `lib` is `export * from "./db"` and `export * from "./cache"` and only `db` imports `@prisma/client` (§4.3) | both stay in `calls[]`: the first name is `bound` and no client name places it, and the second leads to no module that imports Prisma, since `./cache` is the target that exports it |
| EP11d | a client imported from `./db` as `prisma` and as `store`, and `cache` imported from a `./cache` that imports nothing from Prisma, each with and without `import type { User } from "@prisma/client"` beside it (§4.3) | the type import changes nothing: `prisma.user.create(…)` is `db.write`, `high`, both ways, and `store.user.create(…)` and `cache.user.create(…)` stay in `calls[]` both ways |
| EP11e | in a file that imports `@prisma/client`, under a `package.json` that depends on the packages named here: `this.sessions.delete(id)` beside `private sessions = new Map<string, string>()`, `this.tokens.delete(id)` beside `tokens: Set<string>`, `openai.chat.completions.create(…)` beside `const openai = new OpenAI()`, `this.stripe.customers.create(…)` beside `stripe: Stripe`; `orm.$transaction([])` beside `orm: PrismaService` from `nestjs-prisma`, `fastify.prisma.user.findMany()` beside `fastify: FastifyInstance`, `this.store.invoice.create(…)` beside `store: Store` that no import binds; `prisma.$transaction(…)` and `store.$transaction(…)` beside parameters declared as `Database` from `@company/db`; `storage.user.delete(…)` beside `storage: Storage` and the file's own `type Storage = PrismaClient` (§5.4) | the first four stay in `calls[]`; `db.transaction` and `db.read` at `high`, and `db.write` at `medium`; `db.transaction` at `medium`, and in `calls[]`; `db.write` at `medium` |
| EP11f | in a file that imports `drizzle-orm`, under a `package.json` that depends on the packages named here: `dbCache.delete(id)` beside `const dbCache = new Map()`, `cache.delete(id)` beside a parameter `cache: Map<string, string>`, `conn.execute(statement)` beside `conn: PoolConnection` from `mysql2/promise`, and `db.delete(users)`; `shopify.order.delete(id)` beside `shopify: Shopify` from `shopify-api-node`, and `fastify.db.delete(users)` beside `fastify: FastifyInstance` | `db.delete` and `fastify.db.delete` are `db.write` at `high`; the rest stay in `calls[]`, `conn.execute` with no `stats.declinedCalls` entry |
| EP11f2 | in a file that imports `drizzle-orm`: `db.update(users)` and `store.update(users)` beside parameters declared as `DB`, imported from `@company/db`, which the `package.json` depends on, and from `$lib/server/db`, which nothing resolves (§5.4) | from the package, `db.write` at `medium`, and in `calls[]`; from the alias, as with no type at all, `db.write` at `high` and at `medium` |
| EP11g | with `effects-trpc`: `trpc.getUser.queryOptions(…)` beside `const trpc = useTRPC()` and `trpcClient.createUser.mutate(…)` beside `const trpcClient = useTRPCClient()`, both hooks imported from a module that calls `createTRPCContext`; in a file that imports `@trpc/client`, `this.route.params.subscribe(…)`, `this.ticks$.pipe(…).subscribe(…)`, `ctx.db.query(sql)`, and `api.post.list.useQuery()` on a parameter `api`; there too, `this.proxy.post.byId.query(id)` beside `private proxy = createTRPCProxyClient()`, and `event.locals.trpc.post.list.query()` beside `event: RequestEvent` from `@sveltejs/kit`; then `this.service.client.post.list.query()` and `this.service.user.changes.subscribe(…)` beside `service: TrpcService`, a workspace class whose module imports `@trpc/client` (§4.3) | `network.rpc`, the first at `medium` as options are and the second at `high`; the next three stay in `calls[]`; the next is `medium`, and the two after it `high`; the class's client is `high`, and its stream stays in `calls[]` |
| EP11h | two calls that see the same imports | `ctx.file.imports` is one frozen array for both |
| EP12a | `this.db.delete(auditLog)` in a file that imports both `@prisma/client` and `drizzle-orm`, with `effects-prisma` listed first (§5.4 item 2) | `effects-prisma` answers `null`, so `effects-drizzle` records `db.write` at `high`, as it does for `this.conn.delete(auditLog)`. `prisma.txLog.create(…)`, and `prisma.tx.create(…)` on a `Tx` model, are still Prisma's |
| EP12b | `prisma.user.update(…)`, `prisma.user.delete(…)` and `tx.user.update(…)` in a file that imports both `@prisma/client` and `drizzle-orm`, with `effects-drizzle` listed first (§5.4 item 2) | `effects-drizzle` answers `null`, so `effects-prisma` records each at `high`, as it does with the order reversed; `db.insert(users)` beside them is still Drizzle's |
| EP12c | `prisma.manager.update(…)`, `db.insert(audit)`, and `this.usersRepository.update(id, dto)`, `this.dbRepository.delete(id)` and `this.mongoManager.delete(User, id)` on fields no type is declared for, in a file that imports `@prisma/client`, `drizzle-orm` and `typeorm`, with `effects-prisma`, `effects-drizzle` and `effects-typeorm` listed in each of the six orders (§5.4 item 2); then `this.usersRepository.findMany()` in a file that imports only `@prisma/client`, and beside `usersRepository: Prisma.UserDelegate` in one that imports `typeorm` too; then `this.usersRepository.delete(id)` beside `usersRepository = new UsersRepository()`, a class the scan cannot find, in the first file | the first is `effects-prisma`'s, the second `effects-drizzle`'s and the other three `effects-typeorm`'s, each `high`, in every order; the next two are `effects-prisma`'s `db.read`; the last stays in `calls[]` |
| EP13 | classify returns after running past `classifyTimeoutMs` (§5.1.1) | its answer is used as if it had been fast — EP6 for a classification, EP5 for `null`, EP14 for a decline, and EP4 still decides the order — and the overrun is one `stats.effectClassifyTimeouts` entry. `effects[]`, `calls[]` and the fingerprints do not depend on whether this classification overran its budget |
| EP14 | classify returns `{ declined: reason }` (§4.5) and no later plugin classifies the call | the call stays in `Symbol.calls[]` (EP5), and `stats.declinedCalls[]` gains one entry: `plugin`, `symbolId`, `target`, `line`, and the reason. Neither `effects[]`, `calls[]` nor any fingerprint differs from a `null` |
| EP14a | a plugin declines a call and a later plugin classifies it | the later plugin's classification is used (EP6), and no `stats.declinedCalls[]` entry is written for that call |
| EP14b | `declined` is empty, only whitespace, or not a string | the run fails with `scan-plugin-misconfigured`, naming the plugin, whether or not a later plugin classifies the call |
| EP14c | classify returns an object carrying both `effectId` and `declined` | the run fails with `scan-plugin-misconfigured`, naming the plugin, whatever the two values are |
| EP15 | with `effects-fetch` (§8.1): `fetch(u)`, `globalThis.fetch(u)`, `window.fetch(u)`, `self.fetch(u)` and `global.fetch(u)` that nothing around the call declares; the same beside a `fetch` parameter, a `fetch` the module declares, a local `const window`, and a parameter named like an import of undici's `fetch` | `network.http` at `high` for the first five; the rest stay in `calls[]` |
| EP15a | with `effects-fetch` and `framework-sveltekit`: `` fetch(`/api/items/${params.id}`) `` in a `+page.ts`'s `load = async ({ fetch, params }) => …`, `event.fetch("/api/other")` in a `+page.server.ts`'s `load(event)`, `fetch(url)` in the `reroute({ url, fetch })` of `src/hooks.ts`, and `fetch(url)` in a function of a `+server.ts` that takes `fetch` as a parameter and is no handler | `network.http` at `high`, `GET:/api/items/*`, `GET:/api/other` and `*:*`; the last stays in `calls[]` |
| EP15b | with `effects-fetch`, in a package that depends on `nuxt`: `` $fetch(`/api/users/${id}`, { method: "delete" }) ``, `useFetch("/api/users")`, `` useLazyFetch(() => `/api/users/${id}`) ``, `useRequestFetch()("/api/me")`, `$fetch.raw("/api/users")`, `$fetch("/users", { baseURL: "/api" })` and `useFetch` and `$fetch` imported from `#imports`; `api("/users")` beside `const api = $fetch.create({ baseURL: "/api" })`, and imported from a module that writes `export const api = ofetch.create({ baseURL: "/api" })`; `api("/users")` beside `ofetch.create(defaults)` and beside `export const api: $Fetch = ofetch.create({ baseURL: "/api" })`, imported and not; `event.$fetch("/api/users")` in a Nitro handler; `ofetch("/a")` imported from `ofetch` in any package; then `$fetch("/a")` in a package that depends on neither Nuxt nor Nitro, and beside a `$fetch` the file declares | `network.http` at `high`: `DELETE:/api/users/*`, `GET:/api/users`, `GET:/api/users/*`, `GET:/api/me`, `GET:/api/users`, `GET:/api/users`, `GET` for the imports; `GET:/api/users` through both instances; `GET:*/users` through the next ones; `GET:/api/users`; `GET:/a`; the last two stay in `calls[]` |
| EP15c | with `effects-fetch`: beside `const client = hc<AppType>("/api")`, in the file and imported, `client.users.$get()`, `client.users[":id"].$delete({ param: { id } })`, `client.index.$get()`, `client.chat.$ws()`, `client.users.$url()` and `client.users.$path()`; `client.users.$get()` and `client.users.$get(undefined, options)` beside `const client = makeClient()` in a package that depends on `hono`, and in one that does not | `network.http` `GET:/api/users`, `DELETE:/api/users/*`, `GET:/api/`, a `network.ws` `GET:/api/chat`, and `$url` and `$path` in `calls[]`; then `GET:*/users` at `medium` for both, and `calls[]` |
| EP15d | with `effects-fetch`: beside `const client = createClient<paths>({ baseUrl: "/api" })` from `openapi-fetch`, `client.GET("/users/{id}", init)`, `client.request("post", "/users", init)` and `client.GET("/users", { baseUrl: "/v2" })`; `client["/users/{id}"].PUT(init)` beside `createPathBasedClient`; `api.POST("/users")` beside `api: Client<paths>`, and beside an import of `export const api: Client<paths> = createClient<paths>({ baseUrl: "/api" })`; `this.client.GET("/users")` beside a field `private client = createClient<paths>({ baseUrl: "/api" })`; in a client `oazapfts` generates, `` oazapfts.fetchJson(`/users/${encodeURIComponent(id)}`, { ...opts }) `` and `oazapfts.fetchJson("/users", oazapfts.json({ ...opts, method: "POST", body }))` | `GET:/api/users/*`, `POST:/api/users`, `GET:/v2/users`, `PUT:/api/users/*`, `POST:*/users` twice, `GET:/api/users`; `GET` and `POST` under the base the runtime is made with |
| EP15e | with `effects-fetch` and `requestFunctions: [{ function: "request", module: "core/request", url: "1.url", method: "1.method" }]`: `request(OpenAPI, { method: "GET", url: "/users/{id}", path: { id } })` beside `import { request } from "../core/request"`, and a `request` imported from another module; with `{ function: "this.httpRequest.request", url: "0.url", method: "0.method" }`, that call beside `httpRequest: BaseHttpRequest`, a workspace class that declares `request`, and beside it a call of another method of that class; the options written as a list, with an unknown key, or with a `url` that names no argument | `GET:*/users/*`, and `calls[]`, for each pair; each of the others refuses the plugin at startup, exit 3, naming the entry |
| EP16 | with `effects-fetch`: undici's `fetch` and `request` under an alias, through a namespace import and through a default import's member; `const fetch = require("node-fetch")` and `import f = require("cross-fetch")` called whole; a workspace module's `export { fetch } from "undici"`, `export { request as send } from "undici"`, `export { default as nodeFetch } from "node-fetch"` and `export * as client from "undici"`, imported by name; the same module imported whole and called as `http.fetch(u)` | each a `network.http` at `high`, `send` read as undici's `request`; the namespace call stays in `calls[]` |
| EP17 | with `effects-fetch`: `fetch("/a")`, `` fetch(`/a/${x}${y}/b`) ``, `fetch("/a", { method: "post" })`, `fetch("/a", { method: "patch" })`, `fetch(req)`, `fetch(req, { body })`, `fetch("/a", init)`, `fetch("/a", { ...init, method: "DELETE" })`; undici's `request("/a")`, `request("/a", { body })`, `request("/a", { path: "/b" })`, `request({ origin: "https://x", path: "/a", method: "POST" })` and `request(options)` | `derivedBy` `effects-plugin:fetch:` followed by `GET:/a`, `GET:/a/*/b`, `POST:/a`, `patch:/a`, `*:*`, `*:*`, `*:/a`, `DELETE:/a`; then `GET:/a`, `PUT:/a`, `GET:*`, `POST:https://x/a` and `*:*` |
| EP18 | with `effects-fetch`: an edit to a `fetch` statement's URL alone, or its method alone; the same call moved from `fetch` to `globalThis.fetch` | the Symbol is `changed` with `logic` and `syntax` moved, its `fetch` effect `modified` with the new `request`, and no effect added or removed; the second adds a `globalThis.fetch` effect and removes the `fetch` one |
| EP19 | with `effects-axios` (§8.2): `axios.get(u)` after `import axios from "axios"`, a namespace import, `const axios = require("axios")` and a workspace module's `export { default as http } from "axios"`; `api.get(u)` beside `const api = axios.create()`, and imported from a module that writes `export const api = axios.create()`, `export default axios.create()`, `export default api` or `export { inner as admin }`; `this.client.get(u)` on a field declared as `AxiosInstance`, `AxiosStatic`, `Axios` or `@nestjs/axios`'s `HttpService`; a call of each of those instances, `api(config)`; `this.http.axiosRef.get(u)` and `this.http.axiosRef(config)` beside `http: HttpService`; then `cache.get(u)` beside `const cache = makeCache()`, `axios(config)` and `axios.get(u)` through a parameter named `axios`, `this.http(config)`, and `this.http.axiosRef.interceptors.request.use(f)` | `network.http` at `high` for each in the first five groups; the rest stay in `calls[]` |
| EP20 | with `effects-axios`: `axios.delete("/a")`, `` axios.post(`/a/${id}/b`, body) ``, `axios.putForm("/a", form)`, `axios.get("/a", { method: "post" })`, `axios.request({ method: "patch", url: "/a" })`, `axios.request({ url: "/a" })`, `axios.request({ method: "", url: "/a" })`, `` axios({ url: `/a/${id}` }) ``, `axios(config)`, `axios(url, { method: "post" })`; then `axios({ url: "/a" }, x)` and `axios.get("/a", config, x)` | `derivedBy` `effects-plugin:axios:` followed by `DELETE:/a`, `POST:/a/*/b`, `PUT:/a`, `GET:/a`, `PATCH:/a`, `GET:/a`, `GET:/a`, `GET:/a/*`, `*:*` and `POST:*`, each `high`; the last two `medium` |
| EP20a | with `effects-axios`: `axios.get("/v1/charges", { baseURL: "https://api.stripe.com/" })`, `axios.post("/users", body, { baseURL: "/api" })`, `axios.get("https://x.test/a", { baseURL: "/api" })`, `axios.get("/users", { baseURL: base })` and `axios.get("/users", config)`; `api.get("/users")` beside `const api = axios.create({ baseURL: "/api" })`, imported from the module that writes it, and beside `axios.create({ baseURL: process.env.API_URL })`; `api.get("/users", { baseURL: "/v2" })` and `` api.get(`${ADMIN}/list`) `` beside the first; `api.get("/users")` beside `axios.create(config)` and beside `api: AxiosInstance` | `request` URLs `https://api.stripe.com/v1/charges`, `/api/users`, `https://x.test/a`, `*/users` and `/users`; `/api/users` twice and `*/users`; `/v2/users` and `*/list`; `*/users` twice. The core records no request for the first and for the third |
| EP21 | with `effects-axios`: an edit to a request's URL alone; the same request sent through another method (`carrier.get` → `carrier.delete`) | the first is EP18's `logic` change, the `carrier.get` effect `modified`; the second adds a `carrier.delete` effect and removes the `carrier.get` one |
| EP22 | a plugin whose `dropsCall` answers `true` for `log.info(x)` and `false` for `orders.save(x)`, listed after a plugin that classifies both (§7) | `log.info` is in neither `effects[]` nor `calls[]`, and no plugin is asked to classify it; `orders.save` is classified. With `config.keep: ["log.info"]`, no `dropsCall` is asked about `log.info`, which is classified as any call is |
| EP22a | `this.logger.info(x)` beside `logger: AppLogger`, where the workspace's `AppLogger` declares `info`; the same beside `class AppLogger extends PinoLogger {}` | no `dropsCall` is asked about the first, which stays in `calls[]`; the second is asked, its `inheritedFrom` naming `PinoLogger` |
| EP22b | `dropsCall` returns a Promise | the run fails with `scan-plugin-misconfigured`, naming the plugin |
| EP22c | `dropsCall` returns after running past `classifyTimeoutMs` | its answer is used, and the overrun is one `stats.effectClassifyTimeouts` entry |
| EP22d | `dropsCall` throws, or answers `undefined` or `"yes"`, for `log.info(x)`, listed before a plugin whose `dropsCall` answers `true` for it, and listed alone | the next plugin drops it; listed alone, it is classified as any call is and stays in `calls[]`. Either way one `ScanResult.classifyFailures` entry with `method: "dropsCall"`, one warning naming the plugin, and no `stats.effectClassifyFailures` entry |
| EP23 | with `effects-pino` (§8.6): `pino()`, `pino.destination(…)`, `logger.info(…)` and `logger.child({ m }).warn(…)` beside `const logger = pino()`; `logger.error(…)` beside `import { logger } from "./logger"`, where `./logger` writes `export const logger = pino()`; `this.logger.info(…)` beside `logger: PinoLogger` from `nestjs-pino`, and beside `logger: Logger` from `@nestjs/common`; `logger.audit(…)` beside the first under `keep: ["logger.audit"]` | every call is dropped but the `@nestjs/common` one and the kept one, which stay in `calls[]` |
| EP24 | with `effects-winston` (§8.6): `winston.createLogger(…)`, `logger.info(…)` beside `const logger = winston.createLogger(…)`, `winston.loggers.get("audit").warn(…)`, `new winston.transports.Console()`, `format.combine(format.json())`, `timer.done(…)` beside `const timer = logger.startTimer()`; `this.cache.add(key)` in the same file | every call is dropped but `this.cache.add`, which no type, call or name places |
| EP25 | with `effects-otel` (§8.6): `trace.getTracer("a").startSpan("x")`, `span.setAttribute(…)` and `span.end()` in the callback `tracer.startActiveSpan("x", (span) => …)` hands its span, `counter.add(1)` beside `const counter = meter.createCounter("c")`, `context.with(ctx, run)`; `order.save()` beside `const order = tracer.startActiveSpan("x", () => newOrder())`, and `span.add(x)` | every call is dropped but `order.save` and `span.add`, which stay in `calls[]` |
| EP26 | with `effects-mongoose` (§8.7): `this.catModel.find()` and `this.catModel.findByIdAndUpdate(…)` beside `catModel: Model<Cat>`; `this.connection.transaction(cb)` beside `connection: Connection`; `user.save()` beside `const user = new User(input)`, where `./models` writes `export const User = mongoose.model("User", schema)`; `createdCat.save()` beside `const createdCat = new this.catModel(dto)` and an import of `Cat` from a schema module that imports `@nestjs/mongoose`, and `createdSession.save()` beside an import of `SessionSchemaClass`; `this.catModel.find().sort(…).exec()`; `kitty.save()` beside `const kitty = new Cat({ name })` and `const Cat = mongoose.model("Cat", schema)` in the same file; `User.find(filter).countDocuments()` beside `import { User } from "./models"`; `UserModel.findOne(…)` beside an import of `UserModel`, whose module writes `export const UserModel = getModelForClass(User)`; `doc.save()` beside `let doc = new Cat({ name })` in a CommonJS file that requires `mongoose`, where `Cat` is a `var` holding `mongoose.model(…)`, `mongoose.models.Cat \|\| mongoose.model(…)`, a model a connection of the file's makes, or one its own module assigns `module.exports` or `exports.Cat` | `db.read`, `db.write`, `db.transaction` and `db.write` at `high`; the two `save`s `db.write` at `medium`; the chain one `db.read` at `find`, its `sort` and `exec` left in `calls[]`; `kitty.save()` `db.write` at `high`; the count one `db.read`, at `countDocuments`, `medium` through the call it is read off, its `find` left in `calls[]`; the Typegoose model's `db.read` at `high`; each `doc.save()` `db.write` at `medium` |
| EP27 | with `effects-mongoose`: `this.cache.delete(k)` beside `cache: Map<…>`; `query.exists("field")` beside `query: Query`; `this.catModel.where(…)`; `session.commitTransaction()`; `this.catModel.find(…)` in a file that reaches no Mongoose module; `cats.find(…)` beside an import of `Cat`; `catsService.remove(id)` beside an import of `CatsService` from a module that imports Mongoose; `session.startTransaction()` beside an import of `session` from another package; `new this.catModel(dto)`; in a file that imports `pdf-lib` and a schema module of Mongoose's, `doc.save()` beside `const doc = await PDFDocument.create()` and `vm.update(…)` beside `vm: ViewModel` and an interface `ViewModel` of the file's own; `doc.save()` beside `let doc = new Cat({ name })`, where `Cat` is a class of the file's or another module's, or `pdf-lib`'s `PDFDocument` under that name | every one stays in `calls[]` |
| EP28 | with `effects-kysely` (§8.8): `db.selectFrom("person")…executeTakeFirst()`, `db.insertInto("person as p")`, `db.updateTable("person")`, `db.deleteFrom("pet")`, `db.mergeInto("pet as target")` and `db.replaceInto("person")` beside `import { db } from "./db"`, where `./db` writes `export const db = new Kysely<Database>(…)`; `reporting.selectFrom(table)` beside an import of `reporting`, which that module declares as `Kysely<Database>`; `db.transaction().execute(async (trx) => …)` around `trx.updateTable("pet")` and `trx.insertInto("adoption")`; `db.with("recent", (qb) => qb.selectFrom("person")).selectFrom("recent")`; `this.store.selectFrom("person")` beside `store: Kysely<Database>`; `this.store.startTransaction().execute()`; `gateway.selectFrom("person")` and `eb.selectFrom("pet")` in a file that imports Kysely; `db.schema.createTable("person")` and `db.schema.withSchema("audit").createIndex("person_name")`; `migrator.migrateToLatest()` and `migrator.migrateTo("001-person", { allowUnorderedMigrations: true })` beside `const migrator = new Migrator(…)` imported from `kysely/migration`; `db.with("gone", (qb) => qb.deleteFrom("person").returningAll()).selectFrom("gone")`; `scoped.insertInto("log")` beside `const scoped = reporting.withSchema("audit")`; `archive.deleteFrom("person")` beside an import of a client its module makes with a `Kysely` a workspace barrel re-exports; `db.selectFrom("person")` beside a parameter `db: Kysely<Database>` and an import of a Prisma `db`, and beside `for (const db of tenants)` there; `readonlyReplica.selectFrom("person")` beside an import of one declared `ReadonlyKysely<Database>`; `schema.createSchema("audit")` after `const { schema } = db`, `db.withSchema("audit").schema.createTable("log")`, and `schema.dropSchema("audit")` beside `schema: SchemaModule`; `this.store.withSchema("audit").deleteFrom("log")` beside `store: Kysely<Database>` in a file that imports that type from a workspace barrel | one effect per statement, at the call that opens it: `db.read` and `db.write` at `high` with `derivedBy` `effects-plugin:kysely:read:person`, `write:person` (the alias dropped), `write:pet`; `read:*` for the table a parameter names; `db.transaction` (`effects-plugin:kysely:tx`) beside the two writes; one read of `recent` at `db.with.selectFrom`, `high`, and the CTE's `qb.selectFrom` a read of `person` at `medium` where the file only reaches Kysely; a read of `gone` at `high` and the CTE's `qb.deleteFrom` a write of `person` at `medium`; `gateway.selectFrom` and `eb.selectFrom` at `medium`; `db.migration` `migration:person` and `migration:person_name`; `migration:*` for each run of the migrator, `high`; `scoped.insertInto`, `archive.deleteFrom`, both `db.selectFrom` and `readonlyReplica.selectFrom` at `high`; `schema.createSchema` at `medium`, the other two schema changes at `high`; `this.store.withSchema.deleteFrom` at `medium` |
| EP29 | with `effects-kysely`: `` sql<Row>`select count(*) from person where created = ${day}`.execute(db) ``, `` sql`delete from person where archived`.execute(db) ``, `sql.raw("truncate pet").execute(db)`, `CompiledQuery.raw("insert into audit default values")` and `` sql`commit`.execute(db) ``; and `` sql`create function touch() returns trigger as $$ begin …; return new; end; $$ language plpgsql`.execute(db) ``; then `sql.raw(statement).execute(db)`, `.execute(db)` on a `const` holding `` sql`select 1` ``, `` sql`${sql.raw(verb)} from person`.execute(db) ``, `` sql`select 1; delete from person`.execute(db) ``, `db.executeQuery(compiled.compile(db))` beside `` const compiled = sql`delete from person` ``, `.execute(db)` on a `const` holding `` sql`delete from person`.$castTo<Row>() `` and on one declared `RawBuilder<unknown>` | `db.read` at `sql`, `db.write` at `sql`, `sql.raw` and `CompiledQuery.raw`, `db.migration` at the `create function`'s `sql`, each `high` with `*` for its table, and the `commit` left in `calls[]`; each of the last seven one `stats.declinedCalls` entry `effects-plugin:kysely:raw-sql` (EP14), the `sql` its `const` holds left in `calls[]` |
| EP30 | with `effects-kysely`: `db.selectFrom()`, `db.transaction(async (tx) => …)`, `` sql`lower(name)` `` handed to a query, `db.executeQuery(query)`; `` sql`delete from person`.execute() `` beside `const sql = postgres()` in a file that imports Kysely, and beside a parameter `sql`; `db.selectFrom("person")` in a file that reaches no Kysely module, and `store.selectFrom("person")` beside an import of `store` from a module that imports Kysely and exports a `Map`; in a file that imports Kysely, `runner.startTransaction()` beside `runner: QueryRunner`, `queryRunner.startTransaction()` beside `const queryRunner = source.createQueryRunner()`, `session.startTransaction()` beside `session: ClientSession`, `db.transaction()` beside `db: Knex`, `sequelize.transaction()` and `dynamo.createTable("person")` beside parameters typed with names of their own | every one stays in `calls[]`, with no `stats.declinedCalls` entry. With `effects-drizzle` and `effects-kysely` in either order, `orm.transaction(async (tx) => …)` beside a Drizzle client is Drizzle's and `db.transaction().execute(…)` beside a `Kysely` is Kysely's, each `high`. An edit to `db.deleteFrom("person")`'s table alone is EP18's `syntax` change with no effect added or removed |
| EP31 | with `effects-fetch`, `effects-axios` and `effects-trpc`: `fetch("/a", { method: "post" })`, `` axios.get(`${base}/a/${id}`) ``, `api.post.byId.useQuery()`, `client.post.create.mutate(x)` and `api[name].list.query()` | `request` `{ http, POST, /a }` beside the effect, `{ http, GET, */a/* }`, `{ trpc, query, post.byId }`, `{ trpc, mutation, post.create }`, and none for the computed key; each Effect's `request` in the IR as ir-schema.md §9.5 records it |
| EP32 | with `effects-nest` (§8.9): `this.eventBus.emit("order.created")`, `` bus.emitAsync(`order.${kind}`) `` beside `bus: EventEmitter2`, `this.emit(name)` in `class Bus extends EventEmitter2`, `this.bus.emit("order.shipped")` beside `bus: Bus` in a file that imports only that class, `this.eventBus.publish(new OrderCreated(id))` and `this.events.publishAll([new OrderCreated(id)])` beside `events: EventBus`; then `this.emit(name)` in a class that extends Node's `EventEmitter` or declares `emit` itself | `event.publish` at `high`, `derivedBy` under `effects-plugin:nest:` `eventBus.emit:order.created`, `EventEmitter2.emitAsync:order.*`, `EventEmitter2.emit:*`, `EventEmitter2.emit:order.shipped`, `eventBus.publish:OrderCreated` and `EventBus.publishAll:*`; the rest are not classified |
| EP33 | with `effects-prisma` (§8.10): `prisma.order.deleteMany({ where: { id, userId } })` losing `userId`, or every key; `prisma.order.updateMany({ where: { id }, data })` losing its `where`; `prisma.user.findMany({ select: { id: true, hash: false } })` turning `hash` on; `prisma.user.findMany({ omit: { hash: true } })` turned to `false`; `prisma.order.deleteMany({ where: { ...scopeOf(user), ...filterOf(id) } })` and `{ where: { AND: [scopeOf(user), filterOf(id)] } }` each losing `scopeOf(user)`; `prisma.order.findMany({ where: { id } })` handed `filterFor(id)` in its options' place; then `take: 10` → `20` and the same keys in another order | the first are each a `logic` change with the effect `modified`, no effect added or removed, its `clauses` `["where.id"]`, none, those of `data`, `["select.hash", "select.id"]`, `["omit.!hash"]`, `["where.*"]` once where it was twice, `["where.AND.*"]` likewise, and `["*"]`; the last two move `syntax` alone. The Document holds no value the call is handed |
| EP34 | with `effects-drizzle`: `db.delete(users)` and `db.delete(users).where(eq(users.id, id))`; `db.select({ id: users.id }).from(users).leftJoin(a, on).leftJoin(b, on).limit(1)`; `db.query.users.findMany({ columns: { hash: false }, with: { posts: true, tags: false } })`; `db.query.users.findMany({ columns: {} })`; with `effects-kysely`, `db.deleteFrom("person").where(…).where(…)` losing one `where`, and `db.mergeInto("person").using(…).whenMatched().thenDoNothing()` turned to `thenDelete()` | none and `["where"]`; `["id", "leftJoin", "leftJoin", "limit"]`; `["columns.!hash", "with.posts"]`; `["columns"]`; a `logic` change with the effect `modified` |
| EP35 | with `effects-fetch` and `effects-axios`: `fetch("/a", { headers: { Authorization: t }, body })`, `axios.post("/a", body, { headers: { Authorization: t }, params: { userId } })`, `fetch("/a", options)`, and undici's `request({ ...base, headers: { authorization: t } })` | `clauses` `["headers.authorization"]`, `["headers.authorization", "params.userId"]`, `["*"]` and `["*", "headers.authorization"]` |
| EP36 | raw SQL the call spells (§8.10, §8.3): `` prisma.$queryRaw`SELECT … WHERE id = ${id}` ``, `prisma.$executeRawUnsafe("DELETE FROM session")`, `` prisma.$executeRaw(Prisma.sql`UPDATE …`) ``, ``db.execute(sql<Row>`SELECT …`)``, `tx.execute(sql.raw("DELETE …"))`, `this.users.query("DELETE FROM users WHERE id = $1", [id])`; `` db.execute(sql`delete from users ${scopeOf(user)}`) ``; then `prisma.$executeRawUnsafe(text)`, `db.get("update:42")`, `db.execute(statement)` beside a `const` holding the tag's, the same tag of another package, and `prisma.$queryRawTyped(topUsers())` | `db.read` or `db.write` by the first keyword, `clauses` its keywords (`["select", "where"]`, `["delete"]`, …), the built condition `["*", "delete"]`; the rest one `stats.declinedCalls` entry each (EP14) |
| EP37 | a plugin answering `clauses: ["where", "limit", "where"]`, `[]`, `"where"` and `["where", ""]` | `["limit", "where", "where"]` on the Effect; no key; no key and one warning naming the plugin, the call and the reason for each of the last two, the effect kept |

| EP38 | a language plugin listing the accesses `env.PORT.length` (read) on line 2 beside a call and `env.HOST` (write) on line 1 (§4.6), with a plugin whose `classifyAccess` answers `env.read` or `state.mutate` under the `target` `env.<name>`; the same with `suppress: ["env.PORT"]`, and with `keep` naming it too; and with no plugin that has a `classifyAccess`, or one that answers `null` | the write on line 1, then the call's effect and the read of `env.PORT`; no read of it, and the read again; the IR of a body with no access |
| EP39 | `classifyAccess` throws, or answers `undefined`, for one access, listed before a plugin that classifies it | the later plugin's effect; one `ScanResult.classifyFailures` entry with `method: "classifyAccess"`, one warning naming the plugin, and one `stats.effectClassifyFailures` entry |
| EP40 | with `effects-node` (§8.11): `writeFile(p, "x")` and `readFile(p)` of `node:fs/promises`; `process.env.STOPPED = "1"` and `process.exit(1)`; `setTimeout(() => save("a"), Math.random() * (Date.now() % 10))`; `new WebSocket("wss://example.com")` of `ws` and `ws.send("a")`; `fs.rename("a", "b")`, `fs.openSync("a", "r+")`; `cp.exec("git log")`, `` $`npm ci` `` of `zx`, `run("ls")` beside `const run = promisify(exec)`; `process.on("SIGTERM", stop)`, `child.kill()` beside `const child = cp.spawn("ls")`; `fs.openSync("a", "r")` turned into `fs.openSync("a", "w")`, and a read of `process.env.DEBUG` into a write; `` https.request({ hostname: "a.test", path: `/users/${id}`, method: "post" }) `` | `fs.write` and `fs.read`; `env.write` and `process.exit`; `time.timer`, `random` and `time.now`; `network.ws` twice; `fs.write` `fs.rename:b` and `fs.openSync:a`; three `process.spawn`, `child_process.exec:git log`, `zx.$:npm ci` and `child_process.exec:ls`; two `process.signal`; a logic change for each; `network.http` with `request` `{ http, POST, https://a.test/users/* }`; each `high` |
| EP41 | with `effects-node`: `run("ls")` beside `import { run } from "./shell"`, where `./shell` writes `export const run = promisify(exec)`; `fs.open(p, fs.constants.O_RDWR)` and `process.on(signal, stop)` | `process.spawn` at `medium`; each of the other two one `stats.declinedCalls` entry (EP14) |
| EP42 | with `effects-node`: `process.exit()` and `process.env.PORT` beside a parameter `process`; `setInterval(f, 1)` beside `const setInterval = every`; `exec("select 1")` beside `import { exec } from "./sql"`; `new Date(value)`; `fs.close(fd)`; `process.on("exit", f)`; `process.argv`; `ws.close()` | no effect: each call stays in `calls[]`, and the reads are in no part of the IR |
| EP43 | with `effects-sql` (§8.12): `client.query("BEGIN")`, `` client.query(`UPDATE a SET b = 1 WHERE id = ${id}`) `` and `client.query("COMMIT")` beside `const client = await pool.connect()` and `const pool = new Pool()` of `pg`; `pool.query({ text: "DELETE FROM a" })`; `pool.query(FIND)` beside `const FIND = "SELECT * FROM a"`; `` q`DELETE FROM a ${id ? q`WHERE id = ${id}` : q``}` `` beside `const q = postgres(url)`; `find.get(id)` beside an import of `find`, whose module writes `store.prepare("SELECT 1 FROM a WHERE id = ?")` on a `DatabaseSync`; `client.query("SELECT 1")` in the callback of `pool.connect`; `query("DELETE FROM a")` beside `import { query } from "./db"`, whose module imports `pg`, and beside one whose module writes `export const query = pool.query.bind(pool)`; `getPool().query("DELETE FROM a")` beside a function `getPool` of the workspace's; `` lease`DELETE FROM a` `` beside `const lease = await q.reserve()`; `lent.query("DELETE FROM a")` beside `const lent = await pool.connect().catch(giveUp)` | `db.transaction`, `db.write` with the clauses `update` and `where`, and nothing for the `COMMIT`; `db.write`; `db.read`; one `db.write` with `delete` and `*`; `db.read`, each `high`; `db.read` and `db.write` at `medium`; `db.write` at `medium` for the next two and at `high` for the last two |
| EP44 | with `effects-sql`: `pool.query(text)` beside a parameter `text`, `pool.query("DELETE FROM a; DELETE FROM b")`, `statement.run()` of a parameter declared `StatementSync`, `await q.unsafe(text).simple()`, `await Promise.all([q.unsafe(text)])`, `` pool.query(SQL`INSERT INTO a (x) `.append("VALUES (1)")) ``; `return q.unsafe(text)`; `await q.reserve()`; `buildQuery("DELETE FROM a")`; `` sql`DELETE FROM a` `` beside `const sql = createSqlTag()` of another package; `other.pool.query(text)`; `pool.get("select 1")` beside `const pool = new Map()`; `client.query("select 1")` beside `const client = drizzle(new Pool())`; `db.query("DELETE FROM a")` in a file that reaches no driver | a `stats.declinedCalls` entry for each of the first six (EP14); no effect and no entry for the rest |
| EP45 | with `effects-mongodb` (§8.13): `people.find({ team: id, $or: [{ a: 1 }, { b: 1 }] }).sort({ a: 1 }).limit(3)`, `people.updateOne({ _id: id }, { $set: { name: 1 } }, { upsert: true })` and `people.createIndex({ email: 1 })` beside `const people = new MongoClient(url).db("app").collection("users")`, and `people.deleteMany({ team: 1 })` beside an import of `people` from the module that opens it; `db.collection("users").insertOne(input)` beside `const db = getDb()`; `store.command({ ping: 1 })` on a declared `Db`; `db.collection("users").count()` beside `db: Firestore` of another package; `[1, 2].find(f)`; `db.collection(id).find({})` in a file that does not reach the driver | `db.read` with `filter.$or.a`, `filter.$or.b`, `filter.team`, `limit` and `sort`; `db.write` with `filter._id`, `options.upsert` and `update.$set.name`; `db.migration`; `db.write`, each `high` with a `derivedBy` ending in `:users`; `db.write` at `medium`; one `stats.declinedCalls` entry; no effect for the last three |
| EP46 | with `effects-supabase` (§8.15): beside `const sb = createClient(url, key)`, `sb.from("users").select("id, email").eq("team", id).limit(5)`, `sb.from("users").delete()`, `sb.storage.from("avatars").upload(path, file, { upsert: true })`, `sb.auth.getUser()` and `sb.channel("room").on("broadcast", filter, f).subscribe()`; `sb.rpc("archive", { id })` and `sb.rpc("totals", { id }, { get: true })`; `supabase.from("users").delete().eq("id", id)` beside `const supabase = await createClient()` of a workspace module, and on `locals.supabase` in a file with no import; `client.from("users").select("id")` beside `const client = connect()` of `redis`, in a file that imports `@supabase/supabase-js` | `db.read` with `eq`, `limit`, `select.email` and `select.id`, `db.write` with no clause, `storage.write`, `network.http` and `network.ws`, each `high` with a `derivedBy` that names the table, the bucket or the room; a `stats.declinedCalls` entry and a `db.read`; `db.write` at `medium` for each; no effect |
| EP47 | with `effects-aws` (§8.14): `client.send(new GetObjectCommand({ Bucket: "a", Key: id }))`, `client.send(command)` beside `const command = new sdk.PutObjectCommand({ Bucket: "a" })`, one command each of DynamoDB, SQS, SNS, EventBridge, SES, Lambda, Kinesis and Secrets Manager, with `client` a name nothing declares; `new S3({}).putObject(…)`, `paginateScan(config, input)`, `s3.paginateListObjectsV2(input)` beside `s3.waitUntilObjectExists(input, 10)`, `new Upload(options).done()`, and version 2's `s3.upload(…)`, `new AWS.S3.ManagedUpload(options).promise()` and `new AWS.SQS().sendMessage(…)`; `s3.send(input)` beside `const s3 = new S3Client({})`, and `ExecuteStatementCommand({ Statement: id })`; `getSignedUrl(client, command)`, `socket.send(input)` | the effect §8.14 gives the operation, `high`, its `derivedBy` ending in the bucket, the table or the queue, with the operation and the input's keys as clauses; a `stats.declinedCalls` entry for each of the next two; no effect and no entry for the last two |
| EP48 | with `effects-stripe` (§8.16): `client.charges.create({ amount: 1 }, { idempotencyKey: id })`, `client.checkout.sessions.create(…)`, `client.v1.customers.retrieve(id)` and `client.customers.list({ limit: 9 }).autoPagingToArray(…)` beside `const client = new Stripe(key)`; `session.metadata.order.split(",")` on what a call gave; `client.webhooks.constructEvent(…)`; `stripe.refunds.create(…)` in a file with no import; `stripe.classList.add("wide")` | one `network.http` for each of the first four, `charges.create` with `amount` and `idempotencyKey`, `customers.retrieve` with no version; none for the next two; `medium`; none |
| EP49 | with `effects-socketio` (§8.17): `io.to(id).except("muted").emit("saved")`, `io.emit("saved", { id })` and `io.in(id).disconnectSockets(true)` beside `const io = new Server(3000)`; `connect("https://example.com")` beside `import { io as connect } from "socket.io-client"`; `socket.broadcast.emit("joined")` in the listener of a connection; `io.on(…)`, `socket.join(…)`; `input.io.emit("changed")` and `input.bus.emit("changed")` in a file with no import | `network.ws` with `except` and `to`, with `id`, and with `in`; `connect:https://example.com`; `medium` with `broadcast`; none; `medium` for the first and none for the second |
| EP50 | with `effects-mail` (§8.18): a message handed to each library of the table; `transporter.sendMail({ to })` beside `const transporter = connect()` of a workspace module that imports `nodemailer`; `post.verify()` and `sgMail.setApiKey(id)` | `email.send` with the message's keys, `high`; `medium`; none |
| EP51 | with `effects-fetch`: `got.post(url, { json, headers: { "X-A": id }, searchParams: { q } })`, `got({ url, method: "PUT" })`, `got.stream.put(url)`, `got.paginate.all(url)`; `saving("users")` beside `const api = got.extend({ prefixUrl: "https://a.com/v1" })` and `const saving = api.extend({ method: "PUT" })`; `users.get("c")` beside an import of `users` from a module that writes `api.extend({ timeout: 1 })`; `api.get("/users")` of ky beside `ky.create({ prefix: "/api" })` and beside `ky.create({ baseUrl: "https://a.com/v1/" })`; `ky(id)` | a `POST` with `headers.x-a` and `searchParams.q`; the method and the URL each states; `PUT https://a.com/v1/users`; `GET */c`; `GET /api/users` and `GET https://a.com/users`; `*` for both |
| EP52 | with `effects-knex` (§8.19): beside `const it = knex(config)`, `it("users").where({ team: id }).whereNull("deleted_at").first()`, `it.select("id").from({ u: "users" }).limit(3)`, `it("users").where({ id }).update({ name: 1 })`, `it.raw("select 1")`, `it.raw(input.text)` awaited and not, `it.schema.createTable("a", f)`; `const q = it("users")`, then `q.where({ id })` and `q.update({ name })`; `fastify.knex("users")` in a file with no import; `mongo.db("app")` in one that imports Knex | one `db.read` on `it` with `read:users`, `first`, `where.team` and `whereNull.deleted_at`; one on `it.select`; one `db.write` with `update.name` and `where.id`; `db.read` with the statement's clauses; declined, and none; `db.migration` with `migration:a`; `db.read` where `q` is opened, none for `q.where` and `db.write` for `q.update`; `medium`; none |
| EP52a | with `effects-knex`: `it("users").where({ id }).del().toQuery()`; `const rows = await it("users")`, then `rows.with(0, id)`; `const q = store("users")`, then `await q.update({ name })`, where `store` is made by `knex(config)`, declared `Knex`, or imported from the module that makes it; `users.where({ id }).first()` beside an import of `users`, which its module holds in `store("users")`; `export const run = asyncHandler(async (req) => { await it("users").where({ id: req.id }).del() })`; `export const run = await it("users").where({ role })`; `await knex("users").del()` of a parameter `knex: Knex` beside `import { knex, Knex } from "knex"` | none; one `db.read` on `it`; `db.write` with `write:users` at `high` for all three; `db.read` with `read:users` on `users.where`; `db.write` on `it`; `db.read` on `it`; `db.write` at `high` |
| EP52b | with `effects-knex`, in a method of a class with a field `db: Knex`, handed `trx?: Knex.Transaction`: `(trx ?? this.db)("users").where({ id }).del()`, the same by `\|\|` and by `? :`, `(trx ?? this.db).raw("delete from a")`, `conn("users").del()` beside `const conn = trx ?? this.db`; `(given \|\| store)("users").del()` of an untyped `given` beside an import of `store`, which its module makes by `knex(config)`; `knex(config).migrate.latest()` beside the package's import; `it.debug(true)` and `it.on("query", f).timeout(10)`; `knexLogger.debug("a")`, `knexTables.join(",")` and `knexErrors.first()` | `db.write` at `high`, on `<computed>`, `<computed>.raw` and `conn`; `db.write` at `high`; `db.migration`; none; none || EP53 | with `effects-sequelize` (§8.20): `User.findAll({ where: { team } })`, `User.update({ name }, { where: { id } })` and `this.findAll()` in a static method, beside `class User extends Model` in the file and behind an import; `Order.findAll()` and `new Order().save()` beside `sequelize.define("Order", …)` in the file, and in a module that imports `sequelize` from another; `user.getOrders()` beside `user: User`, and `this.getOrders()` of a class that declares it `HasManyGetAssociationsMixin`; `sequelize.query("delete from users where id = ?")` and `sequelize.query(input.sql)`; `db.User.findAll()` beside `const db = require("./models")`; `queryInterface.createTable("users", {})` with no import; `Object.create(x)`, `UserService.create(id)` of a workspace class that declares it, and `User.findAll()` beside another package's `User`, in files that import Sequelize | `db.read` and `db.write` at `high`, with `where.team`, and `values.name` and `where.id`; the same for what `define` gives; `db.read` at `high` for both; `db.write` with `delete` and `where`, and declined; `medium`; `db.migration` with `migration:users`, `medium`; none for the last three |
| EP53a | with `effects-sequelize`: `super.findAll(options)` in a static `findAll` of `class User extends Model`; `User.destroy({ where: { id } })` where the class declares a `destroy` for its instances; `await user.createToken()` and `await user.setTeam(id)` beside an import of a `User` that declares `createToken`; `sequelize.query({ query: "update users set a = ?" })`, `` sequelize.query(sql`delete from users where id = ${id}`) `` and `sequelize.query(sequelize.literal("select id from users"))`; `sequelize.startUnmanagedTransaction()` | `db.read` at `high`; `db.write` with `where.id`; none, and `db.write` at `medium`; `db.write` with `update`, `db.write` with `delete` and `where`, `db.read` with `select`; `db.transaction` |
| EP53b | with `effects-sequelize`, `UserService.create(id)` beside an import of `./service`, which imports Sequelize and writes `exports.create = …`, `module.exports = { create: add }`, `export const UserService = { create }`, or `class UserService extends Model { static override create = create }`; `cats.count()` beside `const cats: ModelStatic = …` of `sequelize/types` | none; `db.read` at `high` || EP54 | with `effects-messaging` (§8.21): beside `new Kafka(config).producer()` in the file or in another module, `events.send({ topic: "orders", acks: -1, messages: [{ key: id }] })`, and `send` of its `transaction()`; `orders.subscribe({ topic: "orders" })` and `orders.run({ eachMessage })` of a consumer; `channel.sendToQueue("jobs", body, { persistent: true })`, `publish("events", "user.created", body)`, `publish("", "jobs", body)`, `consume("jobs", f, { noAck: false })` and `assertQueue("jobs")`; `channel` in a callback of `amqplib/callback_api`; `channel.publish(…)` in a file that reaches no broker | `queue.publish` with `publish:orders`, `acks` and `messages.key`; `queue.consume` with `consume:orders` and with `consume:*` and `eachMessage`; `publish:jobs` with `persistent`, `publish:events:user.created`, `publish:jobs`, `consume:jobs` with `noAck`, and none; `medium`; none |
| EP55 | with a `LibraryModel` that sets `instances` (§7.1): a call on a workspace class that extends the instances' class, on an instance of it, on `new Held()` where `Held` holds what plays the class's role, in the file or behind an import, and on one whose name alone says so; the same without `instances` | the class's role, the instances' for the next two, `medium` for the last; none |
| EP55a | with a `LibraryModel` that sets `results` (§7.1): a call on what calling one of its objects gave, `rows.run()` beside `const rows = held("a")`, where `held` is placed by its type, by the call that made it, by the one it waited for and by an import, and where an import holds `rows` itself; the same without `results`, and where another package's object is called | the role `results` gives; none |

## 11. Design Decisions

### 11.1 Why effect plugins center on pure functions

The `classify(call, ctx) → result` shape:

- Makes unit testing easy (no stateful test harness needed)
- Is parallelizable (future performance improvements)
- Never touches the AST directly, so it is unaffected by internal implementation changes in language plugins

To preserve the responsibility split of the whole extraction pipeline, effects stick strictly to "classification".

A decline (§4.5) is a return value, not a log line. A plugin could also report why it skipped a call through a `Logger` added to `ClassifyContext`, but three things count against it. Logging is a side effect that EP2 would have to allow. The line goes to a terminal, not to the IR that a reviewer, `aburi diff` and a CI job read. And the logger would be called inside the scan's innermost loop, once per call, within a 50ms budget. A returned reason keeps `classify()` pure, is stored in the IR next to the call it is about, and costs one small record, kept only when the call stays in `calls[]`.

### 11.2 Choosing first-match-wins

Config order is a deterministic priority control: behavior is controlled with a single setting. Neither "complex consensus schemes" nor "weighted voting" needs to be introduced today.

If a user wants Prisma's `db.write` emitted as `x-prisma:create`, they place the Prisma plugin first.

### 11.3 Why effect plugins cannot write Symbol.derivedBy directly

`Symbol.derivedBy[]` is the evidence set for "why this Symbol appears in the IR in this form". An effect determination is evidence for a specific call, not for the Symbol as a whole, so the per-effect `Effect.derivedBy` (a single value) suffices.

For the use case of searching "Symbols that use Prisma" at the Symbol level, looking at `Symbol.effects[]` is enough.

### 11.4 Cross-language reuse

Prisma is used from TS and from Python alike (`prisma-client-py`). Because effect plugins are language-independent by design, a single plugin could recognize Prisma calls in both languages, and `ClassifyContext.language` is there for the per-language behavior it would need.

No first-party plugin is written to do so yet. Each one's import gate and method names are its JavaScript library's, so `effects-prisma` leaves `db.user.find_many()` beside `from prisma import Prisma` in `calls[]`. None checks `ClassifyContext.language` either, so a call of another language gets an effect where its package and method happen to be spelled as the JavaScript ones are: `queue.add(…)` beside Python's `from bullmq import Queue` is `queue.publish`, and `self.redis.set(…)` beside `import redis` is `x-redis:write`.

### 11.5 Why using owner.extKind is allowed

It enables context-dependent determinations such as "treat `this.bus.send(...)` as `event.publish` only inside `framework:nestjs:provider`". owner.extKind has already been determined by the framework plugin (extraction order per lang-plugin §5.3).

### 11.6 Why literal analysis of SQL strings is included from the start

String-based ORMs like `db.query("SELECT * FROM users WHERE id = ?")` are common in real projects. Including `literalArgs` in CallCandidate makes analysis of string contents possible in a plugin, combined with an SQL parser library. The constraint of never accessing the AST stays intact; only the necessary information is added.
