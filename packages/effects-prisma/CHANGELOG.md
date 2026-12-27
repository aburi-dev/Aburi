# @aburi/effects-prisma

## 0.9.0

### Minor Changes

- a1e7a4d: `@aburi/effects-sql` reads the SQL a program hands to a database driver with no ORM between, by its first keyword: `pg`, Neon's driver, `mysql2` and `mysql`, `postgres`, `better-sqlite3`, `sqlite3`, `sqlite` and `node:sqlite`. `@aburi/effects-mongodb` reads the MongoDB driver's own calls. Both give `db.read`, `db.write`, `db.transaction` and `db.migration` with the conditions a query names, so a `DELETE` that loses its `WHERE` is a logic change. `aburi init` lists each for a workspace that depends on one of those packages.
  
  Raw SQL a `const` of the same file holds is read as the SQL it holds, so `prisma.$queryRawUnsafe(text)`, `db.execute(text)`, `CompiledQuery.raw(text)` and `repository.query(text)` beside `const text = "SELECT …"` name their effect where they were declined.
  
  An effects plugin is told what the call that made a receiver was itself made on, and the call a receiver is the awaited result of (`receiverAwaitedCall`): `const client = await pool.connect()`. `@aburi/plugin-registry/library-calls` reads both, through the new `libraryReceiverOf`, `libraryCalleeOf` and `receiverMaker`. With them `@aburi/effects-node` reads a file handle beside `const file = await open(path)`. A callee that is an awaited result has its call too (`calleeAwaitedCall`), and `inAwait` is set on an element of the array an awaited `Promise.all` is handed.
  
  What a module exports is followed through a class it constructs in place, `export const store = new MongoClient(url).db("app")`, and through a method that gives back what it is called on: `new Pool().on("error", log)`, `ds.setOptions(options)` of TypeORM, `conn.asPromise()` of Mongoose.
- 54e607d: A query that loses a condition is a logic change. `prisma.order.deleteMany({ where: { id, userId } })` turned into `deleteMany({ where: { id } })`, a dropped `.where(…)` of Drizzle or Kysely, a secret column a `select` now reads and a request that lost its `Authorization` header were each reported as Syntax-only, which `--fail-on logic-changed` passes. An effect now carries what its call asks for in `clauses`, by name and never by value: the key paths of its options (`where.userId`), the methods chained on it, the keywords of a raw statement, `*` for each spread, built condition or fragment the call does not spell. The `logic` fingerprint reads them, and the report writes the ones that went and came: `- effect db.write prisma.order.deleteMany (…, where.userId)`.
  
  A raw query whose SQL the call spells is classified by its first keyword, for **effects-prisma** (`` prisma.$queryRaw`…` ``, `$executeRawUnsafe("…")`, `Prisma.sql`), **effects-drizzle** (`` db.execute(sql`…`) ``) and **effects-typeorm** (`repository.query("…")`), as **effects-kysely** did. One the call does not spell is still declined, and `diff.json` lists the new ones in `declinedCalls`, the report under `Calls left unclassified`.
  
  Compared with a stored IR, each such call reports its effect modified, or a raw query's added, once. `CallCandidate` gains `outlineArgs` and `textCallArgs`, optional and set by lang-typescript. **effects-kysely** no longer exports `statementEffectOf` and `StatementEffect`: `readStatement` of `@aburi/plugin-registry/statements` reads a statement, with its clauses.
- 95b4537: A call through what a ref holds is no longer taken for a database write. `seenRef.current.delete(id)` beside `const seenRef = useRef(new Set())` has the shape of a call on a Prisma model named `current`, and `stateRef.current.update(next)` that of a Drizzle builder, so a component in a file that imports either was reported as writing to the database. Both plugins now leave such a call alone, unless the ref's type is the library's own.
  
  The language plugin reads what a ref is declared or made to hold, React's and Preact's `current` and Vue's `value`: `useRef(new Map())`, `useRef<Editor>(null)`, `RefObject<Set<string>>`, `ref<Basket>()`. A call on a ref that holds an instance of a workspace class resolves to that class's method.

### Patch Changes

- Updated dependencies: `@aburi/plugin-registry@0.12.0`, `@aburi/types@0.13.0`

## 0.8.0

### Minor Changes

- 5eb6359: Effect plugins are told more of what a call's receiver is, and four of them read it. A stored IR reports the effects below as added or removed once, on the Symbols that make the calls and on their callers.
  
  **effects-trpc** follows a client through a local or a field: `trpc.getUser.queryOptions()` beside `const trpc = useTRPC()` and `client.createUser.mutate()` beside `const client = useTRPCClient()` are `network.rpc`, where the hooks come from a module that builds them with `createTRPCContext`, the layout tRPC documents for TanStack React Query. In a file that imports a client package, a receiver that nothing ties to the client is no longer one for `query` and `subscribe`, so an RxJS `this.route.params.subscribe()` or a resolver's `ctx.db.query()` stays in `calls[]`; tRPC's own verbs on such a receiver are `medium`. A name with the word `trpc` or `client` on the way to the procedure still makes the receiver a client (`this.trpcClient`, `event.locals.trpc`), unless `client` is the word and the name is declared with another package's type. A call on another call's result is never tRPC's, and neither is one on a `Map` or another of the platform's collections.
  
  **effects-prisma** and **effects-drizzle** leave alone a receiver declared as another API's: `sessions.delete(id)` beside `const sessions = new Map()`, `conn.execute()` beside a `PoolConnection` from `mysql2`, and an SDK's resources (`stripe.customers.create()`, `openai.chat.completions.create()`). Where a client's name has a type of another package's (`db.update(users)` beside `db: DB` from a private `@company/db`), the effect is kept at `medium`; for Prisma, listing the package in the plugin's `clientModules` makes it `high`. A type is another package's only where a `package.json` at or above the file that imports it depends on the package. A workspace type (`type Db = typeof db`), a type from a path alias the scan cannot resolve, and another package's type that is named for the library (`PrismaService` from `nestjs-prisma`) are read as before.
  
  **effects-fetch** records the requests a SvelteKit `load`, endpoint, action, `handle`, `handleFetch`, `handleError` or `reroute` makes with the `fetch` it is handed (`load({ fetch })`, `event.fetch()`), when `@aburi/framework-sveltekit` is loaded.
  
  `ClassifyContext.file.imports` is one frozen array for all the calls that see the same imports, a Symbol's own calls always among them, where `@aburi/core` copied it for each call. It is typed `readonly ImportEdge[]`, and a plugin that changed the array now throws. A plugin that keeps what it reads off the imports by that array, as `@aburi/effects-mongoose` does, now finds it again: a file with 3,600 calls and 120 imports of schema modules ran past `parseTimeoutMs` and was skipped, and now takes under a second. `ClassifyContext.file.declared` holds the names the file declares at its top level.
  
  `CallCandidate` gains `receiverRootType` and `receiverRootCall`, what the receiver is a member of, and `headParameter` (a `ParameterRead`), the parameter the callee's leading name reads, all optional and set by lang-typescript. `ImportEdge` and `PackageReference` gain `external`, set by the scan: the names an edge binds that a package outside the workspace is known to export. `@aburi/plugin-registry/plugin-input` exports `nameImportGate`, `otherApiOfType` and `otherApiOfReceiver`, with the types `LibraryNaming` and `OtherApi`.

### Patch Changes

- 353b1ff: Every first-party plugin's manifest now carries the version of the package it ships in, where each said `0.0.0`. The IR's `generator.plugins[]`, `aburi vocab` and `aburi doctor` name the release that ran, and `aburi diff --base <ir> --head <ir>` warns when the two sides loaded different releases of a plugin, whose changed classification otherwise read as edits. A stored extraction cache is filled again once, since its entries are checked against the manifests.
  
  `defineEffectsManifest` of `@aburi/plugin-registry/plugin-input` takes the plugin's version as a required third argument, and `EffectsPluginManifest["version"]` is a `string`. A call without it is refused when the plugin loads.
- 2cc983e: In a file that reaches TypeORM, `effects-prisma` and `effects-drizzle` leave a receiver named as TypeORM names its own to `effects-typeorm` whatever type is declared for it, but for their own: `this.usersRepository.delete(id)` beside `private usersRepository = new UsersRepository()`, a class the scan cannot find, is no longer reported as Prisma's `db.write`. `namedForTypeorm(imports, segments, origin)` of `@aburi/plugin-registry` takes no call any more, and answers for the name alone.
- 2cc983e: A field or a variable with no annotation is read as an instance of the class it is constructed from whether or not it can be assigned again, since TypeScript takes its type from the initializer: `private repo = new UserRepository()`, `static cache = new Map()`, `constructor(private repo = new UserRepository())`, `let repo = new UserRepository()` and `var` too, where only a `readonly` field and a `const` were read. A `new Proxy(new Redis(), handler)` is read as the `Redis` it stands before. In a JavaScript file, where nothing checks an assignment, a `let` or a `var` is read so only when the file assigns no variable of its name, and a field only when it assigns no member of its name, copies nothing onto `this` (`Object.assign(this, options)`, `this[key] = options[key]`) and gives no other field of its name another value. A component's top-level `let`, a Svelte prop among them, is not read, since its markup or its parent can set it.
  
  So `this.repo.find()` beside such a field resolves to `UserRepository.find` and takes its effects, and so does a call in another module through an exported `let`. An effect plugin places the call by the class and not by the name: `this.sessions.delete(id)` beside `private sessions = new Map()` in a file that imports Prisma is no longer a `db.write`, `this.local.emit("order.cached")` beside `private local = new EventEmitter2()` is an `event.publish`, and `this.hitCounter.add(1)` beside `private hitCounter = new HitCounter()`, a class of your own, is no longer dropped as an OpenTelemetry counter's. A stored IR reports these once, on the Symbols that make the calls and on their callers.
- Updated dependencies: `@aburi/plugin-registry@0.11.0`, `@aburi/types@0.12.0`

## 0.7.1

### Patch Changes

- 26f1db3: New package `@aburi/effects-typeorm` classifies what TypeORM 0.2, 0.3 and 1.0 send to the database: a repository's and an entity manager's reads (`find*`, `count*`, `exists*`, `sum`, …) as `db.read` and writes (`save`, `insert`, `update`, `upsert`, `delete`, `remove`, `softDelete`, `restore`, `increment`, …) as `db.write`, `transaction` on a data source or a manager and a query runner's `startTransaction` as `db.transaction`, a query builder's `getMany` / `getOne` / `getCount` / … as `db.read` and the `execute` of an `insert()` / `update()` / `delete()` chain as `db.write`, a migration's schema changes through a query runner (`createTable`, `addColumn`, …) and a data source's `runMigrations` / `synchronize` as `db.migration`, and an Active Record entity's `save` / `remove`. A receiver is placed by its declared type (`@InjectRepository(User) private users: Repository<User>`), by a repository class of the workspace's own that extends one, by the call it is the result of (`dataSource.getRepository(User)`, `createQueryRunner()`, a `createQueryBuilder(…)` chain, and 0.2's `getConnection()`, `getRepository(User)` and `getManager()` with the chains written on them), by what an imported name holds, and otherwise by the names TypeORM's documentation gives it (`usersRepository`, `manager`, `em`, `dataSource`, `queryRunner`, `qb`) where the file reaches TypeORM, a builder so named read through its own calls (`qb.update().set(…).execute()`). Raw `query(sql)` is declined. `aburi init` now writes `effects-typeorm` for a workspace that depends on `typeorm` or `@nestjs/typeorm`.
  
  The calls an effect plugin is handed now carry `inheritedFrom` where the receiver is declared with a workspace class that inherits the member called from a package's class: the package class, as a `PackageReference`, read off the `extends` chain the scan already follows to tell a class's own methods from the library's.
  
  `@aburi/effects-prisma` and `@aburi/effects-drizzle` leave alone a receiver declared with a TypeORM class, or a workspace class inheriting the member from one, and, in a file that reaches TypeORM, a receiver no type is declared for that is named as TypeORM names its own (`this.usersRepository.update(…)`, `this.dataSource.manager.delete(…)`), so which plugin claims such a call no longer depends on the order `effects` lists them in. A receiver declared with their own type, and every name in a file that reaches no TypeORM, stay theirs. The three plugins read these rules from `@aburi/plugin-registry/plugin-input`, which adds `declaredByTypeorm`, `namedForTypeorm`, `typeormReceiverNamed`, `typeormRoleNamed`, `isTypeormModule` and `TYPEORM_MODULES_LIST`, and takes over `namesPrismaClient` and `PRISMA_CLIENT_WORDS` from `@aburi/effects-prisma`, which still exports them.
- Updated dependencies: `@aburi/plugin-registry@0.10.0`, `@aburi/types@0.11.0`

## 0.7.0

### Minor Changes

- 799daab: Each effects plugin exports the packages its import gate opens on: `PRISMA_CLIENT_MODULES_LIST`, `DRIZZLE_MODULES_LIST`, `NEST_EMITTER_MODULES_LIST` (beside `NEST_CQRS_MODULE`) and `TRPC_CLIENT_MODULES_LIST`. `aburi init` writes the plugin for a dependency on any of them.
- afa9fa9: Classify the calls on a client another module of the workspace builds. `prisma.user.findMany()` after `import { prisma } from "./lib/db"`, `this.prisma.post.delete(…)` beside `constructor(private prisma: PrismaService)`, `db.insert(users)` after `import { db } from "./db"`, and `api.post.list.useQuery()` after `import { api } from "~/utils/trpc"` now get their effects, through barrels and the `export *` target that exports the name, where the file imports nothing from the library itself. Before, each needed an import of the library in the calling file, so an `import type { User } from "@prisma/client"` added or removed beside the call made its `db.write` appear or vanish. Now the import that binds the call's leading name decides first, so such a type import changes nothing for a name the file imports from the workspace; a receiver no import binds, such as `this.store`, still reads the file's imports as a whole. Where the leading name is declared in a workspace module that uses the library, or only some other module the file imports from does, Prisma and Drizzle classify the call only on a receiver their client vocabulary names or the library's type declares, and tRPC classifies the first and not the second.
  
  `effects-prisma` recognises a client generated to `generated/prisma` (`prisma init`'s default from Prisma 6.6, and Prisma 7's), with or without `/client`, `/edge` or `/browser`, every subpath of `@prisma/client`, and the `@prisma/adapter-*` and `@prisma/extension-*` packages. A client generated elsewhere is named in `pluginOptions["effects-prisma"].clientModules`, matched by its last path segments; an options value of any other shape, or an entry that names no path, fails the plugin's `init`.
  
  A call whose receiver is declared with a class the workspace declares the called member on, such as `this.usersService.create(dto)`, is no longer handed to any effect plugin, whether the module exports the class by its name, as its default or under an export clause's name: it stays in `calls[]`, resolves to `UsersService.create`, and the write that method makes reaches the caller as a propagated effect. Before, a Prisma type imported in the controller made it a `medium` `db.write` and cut the edge to the service. A member inherited from a package class (`PrismaService extends PrismaClient`) is still the library's. A receiver declared with the library's own type is the client whatever it is called, and `high`: Drizzle's `db: NodePgDatabase`, and for Prisma `store: PrismaClient` on `this.store.$transaction(…)` and the raw queries, or a delegate declared as `Prisma.UserDelegate`. `this.store.user.findMany()` calls a delegate no declaration types, and is graded by the name `store` as before.
  
  `ImportEdge` gains `upstream`, which the scan sets on the edges effect plugins are handed: for each name an edge into the workspace binds, the specifiers the module declaring it imports. `ParseResult.imports` is typed `WrittenImportEdge[]`, the edge without the fields the scan sets. `@aburi/plugin-registry/plugin-input` gains `importGate` (`direct`, `bound`, `reached` or `null`), `importBindingOf`, `receiverTypeFromMatchingModule` and `typedReceiverConfidence`.
  
  On the pinned `cal-com` checkout, Prisma effects go from 0 to 2,247 and tRPC effects from 24 to 219, with no call resolution changed. A file whose bodies make calls now has each workspace module it imports from parsed once per extraction thread for its imports, and in that parse for its declarations where it is a barrel, an `export *` target or the module a receiver's class comes from, so a scan with an effect plugin loaded takes longer: `cal-com` from 17.9 s to 22.0 s on four threads, the median of three runs each. A Symbol that gains an effect moves its `logic` fingerprint with no change to its source, so an `aburi diff` against an IR an earlier version wrote reports it as changed; one that scans both sides with this version does not.
- 3650014: `effects-prisma` reads MongoDB's `<client>.<model>.findRaw` as `db.read`, and declines its
  `aggregateRaw`, whose pipeline can end in `$out` or `$merge`, under
  `effects-plugin:prisma:raw-query`.
  
  `effects-drizzle` declines the SQLite drivers' `db.run` / `all` / `get` / `values` under
  `effects-plugin:drizzle:raw-sql`, with the receiver check `execute` has. A root built on a CTE
  (`db.with(sq).select()`) reads its client past the `with`, so it is `high` as `db.select()` is.
  A client segment no Drizzle client word names, behind one that names an ORM's client
  (`prisma.user.delete`, `tx.user.update`, `this.prismaService.user.delete`), is another ORM's
  delegate and is no longer claimed, so `effects-prisma` records those calls at `high` whichever
  plugin the config lists first.
  
  `effects-trpc` records `queryOptions`, `infiniteQueryOptions`, `mutationOptions` and
  `subscriptionOptions` of the TanStack React Query integration as `network.rpc` at `medium`, tagged
  by family and path as the hooks are, and its import gate opens on `@trpc/tanstack-react-query`,
  which `aburi init` now suggests the plugin for.

### Patch Changes

- Updated dependencies: `@aburi/plugin-registry@0.9.0`, `@aburi/types@0.10.0`

## 0.6.1

### Patch Changes

- 6e1e180: Declare `engines.node` as `>=24`, the Node.js version the documentation already requires, so a package manager can say so on an older Node instead of the package failing at run time.
- 6e9b78e: Leave a delegate-shaped call whose model segment is a client word unclassified, unless a Prisma client stands in front of it. The words are Prisma's own (`prisma`, `db`, `database`, `orm`, `tx`, `trx`) and Drizzle's `drizzle`, `conn` and `connection`. In a file that imports both Prisma and Drizzle, `this.db.delete(auditLog)` read as `<client>.<model>.<verb>` with `db` as the model and was claimed as Prisma's `db.write` at `medium`, ahead of Drizzle's `high` claim whenever `effects-prisma` was listed first. It now reaches `effects-drizzle`, which records it with its own plugin, confidence and `derivedBy`. The model is matched exactly, so a model such as `txLog` is still Prisma's, and a client in front keeps a model named after a client word Prisma's: `prisma.tx.create(…)` writes to a `Tx` model.
- Updated dependencies: `@aburi/plugin-registry@0.8.0`, `@aburi/types@0.9.0`

## 0.6.0

### Minor Changes

- f74ae9d: An effect plugin can now decline a call it recognises but cannot classify: `classify()` may return `{ declined: reason }` (`EffectDecline`) instead of `null`. A declined call that no later plugin classifies stays in `calls[]`, and the IR names it in the new `stats.declinedCalls` — plugin, owning Symbol, target, line and reason — so a call left unclassified on purpose can be told from one no plugin recognised. An empty or non-string reason, or an answer carrying both `effectId` and `declined`, fails the run with `scan-plugin-misconfigured`, and the integrity check refuses a `stats.declinedCalls` entry whose call its Symbol does not carry.
  
  `@aburi/effects-trpc` declines the `query` terminal in a file that imports `@trpc/server` (`effects-plugin:trpc:server-file-query`), `@aburi/effects-prisma` declines `$queryRaw`, `$executeRaw` and the other raw-query methods (`effects-plugin:prisma:raw-query`), and `@aburi/effects-drizzle` declines `.execute(statement)` on a Drizzle client (`effects-plugin:drizzle:raw-sql`). `aburi explain` lists a Symbol's declines under `## Declined effects`.

### Patch Changes

- Updated dependencies: `@aburi/plugin-registry@0.7.0`, `@aburi/types@0.8.0`

## 0.5.0

### Minor Changes

- 3b3d306: Move the documentation site and the JSON Schemas to `aburi.dev`
  
  The four schemas now identify themselves as `https://aburi.dev/schema/...`, and that is the `$schema` an IR, a diff, an `aburi init` config and every bundled plugin manifest carries. The site, including the schemas under `/schema/`, is served from `https://aburi.dev`.
  
  Nothing written before has to change. Each schema's `$schema` now accepts the `aburi.kage1020.com` URL it carried until now beside the `aburi.dev` one, so an existing `aburi.json`, a plugin manifest naming the former host, and a committed IR all stay valid v1: `aburi diff` and `aburi explain` read such an IR, and a base and head that differ only in which host they name are diffed as one schema version. The former host keeps answering, so an editor resolving an old `$schema` line still finds the schema.
  
  `@aburi/types` exports the URLs Aburi writes — `IR_SCHEMA_URL`, `DIFF_SCHEMA_URL`, `CONFIG_SCHEMA_URL`, `PLUGIN_SCHEMA_URL` — and `isIRSchemaURL`, which accepts every `$schema` the IR schema does. The generated `$schema` types widen to the two values each schema accepts.
  
  An earlier `@aburi/cli` accepts only the former host, so it refuses everything this release writes: the `aburi.json` that `aburi init` writes (or one whose `$schema` line follows the docs) fails with `config-invalid` at exit 2, an IR from `aburi scan` is refused by `aburi diff <files>` and `aburi explain`, and a plugin from this release fails to load. Upgrade the CLI first — including a GitHub Action `version:` pinned to an earlier one — and then the configs and plugins.

### Patch Changes

- Updated dependencies: `@aburi/plugin-registry@0.6.0`, `@aburi/types@0.7.0`

## 0.4.2

### Patch Changes

- b7a7148: The declaration files carry less JSDoc: comments that restated the code, and citations of design documents in the IR, diff, config and plugin schemas' descriptions, are gone. No behaviour changes.
- Updated dependencies [af4b970]
- Updated dependencies [c6ce311]
- Updated dependencies [b7a7148]
- Updated dependencies [dde9172]
- Updated dependencies [7d4dbf9]
- Updated dependencies [3b52db9]
- Updated dependencies [dfffac9]
- Updated dependencies [107c1c6]
- Updated dependencies [b2155c1]
- Updated dependencies [b7a7148]
- Updated dependencies [f9d300c]
- Updated dependencies [1a41bef]
- Updated dependencies [ad21560]
- Updated dependencies [517eb21]
- Updated dependencies [36fd72f]
- Updated dependencies [635be83]
- Updated dependencies [659f00c]
- Updated dependencies [7830c96]
- Updated dependencies [7830c96]
- Updated dependencies [47f8ef9]
  - @aburi/types@0.6.0
  - @aburi/plugin-registry@0.5.1

## 0.4.1

### Patch Changes

- 09fc3b3: Internal refactor: trim narrative comments, share duplicated helpers, collapse redundant tests, and rename unclear identifiers across the workspace. Public exports are unchanged apart from additions.

  - `@aburi/core` now exports the ordering helpers (`compareCodeUnit`, `compareBy`, `stringArraysEqual`), the collection helpers (`groupBy`, `countBy`) and the tree-sitter shim (`SyntaxNode`, `asSyntaxNode`, `findNamedChildOfType`, `findFirstDescendantOfType`, `calleeText`, `calleeLeaf`, `anyCallCalleeMatches`) that the framework plugins previously each carried a copy of.
  - `@aburi/plugin-registry/plugin-input` gains `receiverConfidence`, `defineEffectsManifest` and `matchesModuleOrSubpath`, which the four effects plugins now share.
  - `@aburi/lang-typescript` reads string-literal call arguments through the same decoder as member
    names, so an escape sequence inside a route path or `literalArgs` entry is now decoded instead of
    dropped. **This moves Symbol ids and `fingerprints.api`** for any call whose literal carries an
    escape: `app.get("/us\u0065rs")` was `$usrs` and is now `$users`, and `db.query("SELECT\t1")`
    reports `literalArgs` as `["SELECT<TAB>1"]` rather than `["SELECT\\t1"]`. The first `aburi diff`
    after updating reports those Symbols as changed. Hence the minor bump.
  - `@aburi/core` `detectWorkspaceRoot` no longer aborts on a `package.json` / `Cargo.toml` /
    `pyproject.toml` it could not read in a directory **above** the root it settles on. The walk asks
    every ancestor whether it declares workspaces, so a malformed or unreadable manifest outside the
    project — `$HOME/package.json` at mode 600 on a shared machine — used to fail the whole command
    with a path the reader has no business fixing. A failure at or below the settled root is still
    raised, unchanged: that one is the workspace's own, and absorbing it would root every Symbol id at
    the package the command was run from. `aburi scan` is where this is observable.
  - `@aburi/cli` `init` resolves the workspace root through the same code path as `scan`. With the
    above in place this is a refactor and not a behaviour change: a malformed root manifest still
    exits 1 out of `detectManagers`, and a manifest above the root still does not fail the command.
  - `@aburi/framework-react` `calleeText` returns `null` rather than `""` for an empty callee, matching `@aburi/framework-express`.

- Updated dependencies [aedc9fd]
- Updated dependencies [5a9ebda]
- Updated dependencies [0f168b1]
- Updated dependencies [d99dda0]
- Updated dependencies [c7c54eb]
- Updated dependencies [c28f20c]
- Updated dependencies [664e993]
- Updated dependencies [41a75a0]
- Updated dependencies [09fc3b3]
- Updated dependencies [6b2b2f9]
- Updated dependencies [16429c8]
- Updated dependencies [3dd0dd0]
  - @aburi/types@0.5.0
  - @aburi/plugin-registry@0.5.0

## 0.4.0

### Minor Changes

- 1abc31a: Read a bracket access in a callee as the property it addresses

  `prisma["user"].create({ data })` was reported as a call to `prisma.create`. The walk read the
  object of a `subscript_expression` and dropped the index, so the target named a call that is
  nowhere in the program — spelled exactly like an ordinary two-segment method call, and one
  segment short of the `<client>.<model>.<verb>` shape `@aburi/effects-prisma` matches. The
  `db.write` was lost with it, and nothing in the report said a write had gone missing.

  **A string-literal index is the segment it spells.** `prisma["user"].create(…)` and
  `prisma.user.create(…)` address one property and now produce one target, `prisma.user.create`,
  with no `dynamicReceiver` — the receiver is a name, written with brackets. The literal is
  decoded rather than unquoted, a template that substitutes nothing counts as one, and an index
  the parser guessed at is refused whether the ERROR stands inside the literal (`obj["a\u12b"]`)
  or beside it (`prisma["user" "audit"]`, a missing operator). Where the brackets sit does not
  matter: `prisma.user["create"]()` folds the same way.

  **An index that names no segment is reported as one that names none.** An identifier
  (`prisma[model]`), a number (`items[0]`), a substituting template, a string the qualified-name
  grammar has no segment for (`obj["a-b"]`, `obj["a.b"]`, `""`): the bracket contributes the
  reserved segment `<computed>` — `prisma.<computed>.create` — and the call carries
  `dynamicReceiver`. `<` is outside that grammar, so a target carrying the segment matches no
  Symbol id and no Symbol name; it resolves against nothing rather than against whatever the
  shortened name happened to find.

  **The sentinel is a name to no consumer.** A plugin that reads a fixed position of a target now
  meets a segment that names nothing where it expected a name, and segment _count_ is what several
  of them match on:

  - `@aburi/effects-prisma` credits a computed model only where the receiver names a client
    binding. `prisma[model].create(…)` is a `db.write` at `medium`, as the issue asks; `queues[id].upsert(job)`
    and `sets[key].delete(item)` stay unclassified, which is the answer `queue.upsert(job)` already got.
  - `@aburi/effects-trpc` now reads `dynamicReceiver` at all, and records such a call at `medium`
    rather than `high`. `handlers[key].query()` reaches a proxy call's segment count with none of
    its evidence, and the plugin asserted certainty on every shape it matched.
  - `@aburi/types` exports `COMPUTED_TARGET_SEGMENT`, so a producer and a consumer spell the
    segment from one place rather than by hand. The IR schema records it in `Call.target` and
    `Effect.target` descriptions.

  **What a reader will meet after upgrading.**

  - A call target may carry a segment the source writes in brackets, and `items[0].save()` reads
    as `items.<computed>.save` where it read as `items.save`.
  - The logic fingerprint reads `effects[].target`, so the first diff across the upgrade reports
    logic changes on symbols whose source did not change.
  - A call an effect plugin claims is in no call-resolution bucket — a classified call never
    reaches `calls[]` — so for `prisma[model].create()` the record of the computed model is
    `effects[].target` plus the `medium` tier, not `stats.callResolution.unresolved.dynamic`.
  - `@aburi/effects-nest` matches an emitter name at a fixed position, so `this.emitter[i].emit(e)`
    stops being an `event.publish` where it was one. The name is still spelled in the target, one
    segment further back; reading through the sentinel is a change to that plugin's own rule and
    is left to it.
  - A configured `suppress` / `keep` prefix matches on exact-or-dot-prefix, so
    `suppress: ["metrics.increment"]` stops matching `metrics["http"].increment(n)`, which is now
    `metrics.http.increment`. Nothing warns about a prefix that matches nothing.
  - `process["exit"]()` is recognized as an early exit, so an `if` that ends in one is a guard.

- 9c17405: Weigh the receiver before attributing a database effect to a call

  `delete`, `create`, `update` and `select` are shared vocabulary — `Map`, `Set`, the DOM,
  RxJS stores and every HTTP router spell their verbs the same way an ORM does. Both
  classifiers matched on that vocabulary plus a file-level import gate, and the gate answers
  "does this file use the library", which a file is free to answer yes to while most of its
  calls belong to something else. So a repository holding a `Map` cache beside its Prisma
  client recorded `this.cache.items.delete(key)` as a `db.write` at `high` — the tier a
  hand-annotated effect gets — and an Express router beside its Drizzle queries did the same
  for `router.delete("/users/:id", handler)`.

  Three checks now stand between the shape and the record. A first argument the library could
  never take rules the call out entirely: no Prisma method and no Drizzle root takes a bare
  literal, so a route registration is not classified at all. Then the receiver sets the tier
  rather than being assumed — the segment holding the client is matched word-wise against
  each plugin's vocabulary of client binding names, so `prismaClient`, `readReplicaDb` and
  `_db` land at `high` while `cache`, `router`, `store` and `apiClient` do not. And the
  argument count is weighed against what the method actually takes, which is one for most of
  them and two for `$transaction`, Postgres' `selectDistinctOn(columns, projection)` and
  Drizzle's `transaction(callback, config)`.

  Anything short of all three downgrades to `medium`, it does not drop the effect. Effect
  plugins never see the AST, so a client bound under a house naming convention and an
  unrelated object of the same shape are not separable from the callee string — dropping the
  first would be as wrong as claiming the second at `high`. The same reasoning governs the
  argument count: it is a syntactic count, and a classifier is the first thing to read it as
  a signature, so a miscount costs the tier rather than erasing a write and logging nothing.

  `@aburi/lang-typescript` stops counting comments as arguments. They are grammar `extras`,
  so tree-sitter hangs them inside the argument list: `db.delete(\n  users, // soft delete
is not used\n)` reported two arguments, and a leading comment took `literalArgs[0]` from
  the argument it belongs to. Both fields now match the source's arguments in count and in
  order.

  `@aburi/plugin-registry/plugin-input` gains the readers both plugins share:
  `identifierWords` / `identifierMentions` (a word split, so `feedback` does not read as
  `db`) and `hasLiteralFirstArgument`. `effect-plugin.md` §5.4 carries the rule for the next
  effect plugin whose verbs are someone else's too.

  **What the first scan after this shows.** `confidence` is part of effect identity in the
  diff (`effectsEqual`) and propagates along call-graph edges as a floor, so every effect
  that moves from `high` to `medium` reports as `modified` — plus the ancestors that inherit
  it — against source that did not change. That is the reclassification landing, not a
  regression.

### Patch Changes

- 155bed3: Ship the packages, not the workshop

  Installing `@aburi/cli` and its dependency closure put 22.08 MB of prebuilt parser binaries
  on disk to read 2.86 MB of them. Nothing in that was deliberate — each piece was a default
  nobody had reason to look at until the sizes were measured side by side. Every number
  below is decimal MB, measured on this branch against its base.

  `@vscode/tree-sitter-wasm` was the bulk of it. It ships sixteen prebuilt grammars totalling
  21.66 MB — bash, C#, C++, Ruby, Rust, PHP, PowerShell and the rest — and
  `@aburi/lang-typescript` loads exactly two of them, `tree-sitter-typescript` and
  `tree-sitter-tsx`, together 2.86 MB. npm cannot install part of a tarball, so every
  consumer paid for the other fourteen, 18.80 MB, to sit on disk unread.

  `scripts/copy-grammars.mjs` now vendors the two we parse with into the package's own
  `wasm/` at build time and the dependency drops to a devDependency, which takes that
  directory from 22.08 MB to 2.86 MB. The copies are byte-identical to the upstream files.
  `wasm/NOTICE` records their provenance and reproduces both the licence text upstream
  distributes and the component registration from its `cgmanifest.json`, and bumping the
  grammars stays an ordinary devDependency bump.

  The rest was the published tarballs. `files` listed `src` beside `dist`, so the TypeScript
  sources shipped a second time next to the bundle built from them — and the sourcemaps
  already embedded `sourcesContent`, so that copy was not even what a debugger reads.

  Maps are no longer emitted at all: 1.67 MB across the workspace, most of it the same
  source text a third time. `declarationMap` alone drove it — `sourceMap` never had any
  effect on this build, because it is `rolldown-plugin-dts` that turns on rolldown's shared
  `output.sourcemap` whenever `declarationMap` is set, and that is what overrode
  `sourcemap: false` in all seventeen `tsdown.config.ts` files. `declarationMap` is now off
  in `tsconfig.base.json` with a note naming `dts: { sourcemap }` as the direct lever, since
  setting it back silently restores every byte.

  With the sources gone there is no longer a reason to ship the bundle unminified, so
  `minify` is on: summed across the seventeen published packages, every `.mjs` under `dist/`
  goes from 916,821 to 279,839 bytes.

  Published output is now `dist/*.mjs` and `dist/*.d.mts`, plus `wasm/` for the language
  plugin. The trade is that a stack trace from an installed copy no longer resolves to
  original source; the sources remain a `git clone` away, and no API, behaviour or emitted
  IR changed anywhere.

- Updated dependencies [be8e2b9]
- Updated dependencies [3774de6]
- Updated dependencies [203ea78]
- Updated dependencies [1abc31a]
- Updated dependencies [9c17405]
- Updated dependencies [155bed3]
- Updated dependencies [ba9e505]
  - @aburi/types@0.4.0
  - @aburi/plugin-registry@0.4.0

## 0.3.0

### Minor Changes

- 5c36d16: Relicense from MIT to the Apache License 2.0.

  The terms are still permissive, and nothing about how you may use, modify, or
  redistribute Aburi narrows. Apache 2.0 adds two things MIT leaves unsaid: an
  express patent grant from every contributor, and a termination clause that
  withdraws it from anyone who brings a patent claim over the work. Redistributors
  now also carry two obligations MIT did not impose. State the changes you made to
  any file you modified, and pass along the `NOTICE` file.

  Each package now ships a copy of the licence in its own tarball, which Apache
  2.0 section 4(a) asks for and the SPDX field alone did not satisfy.

  Versions published before this change stay under MIT. A licence already granted
  cannot be withdrawn, so anyone depending on an earlier release keeps the terms
  they got.

- 4c16cad: Point every schema id at the documentation domain

  The four JSON Schemas identified themselves as `https://aburi.dev/schema/...`, a host this
  project does not own and never served them from. The docs site is `aburi.kage1020.com`, so
  that is the name the `$id`s, the `$schema` `const`s, the `$schema` an `aburi init` writes,
  and the plugin manifests now carry.

  The documentation site now serves the four schemas under `/schema/`, so each `$id` resolves
  to the document it names and an editor reading a `$schema` line gets completion and
  validation from it. A build-time check refuses to publish a schema whose `$id` disagrees with
  the URL it is served at.

  `$schema` is validated with a `const`, so an `aburi.json` or a plugin manifest still naming
  the old host is rejected until the string is updated — a find-and-replace of
  `aburi.dev/schema` with `aburi.kage1020.com/schema`, or a re-run of `aburi init --force`.

### Patch Changes

- Updated dependencies [5c36d16]
- Updated dependencies [f73eb46]
- Updated dependencies [4c2d5aa]
- Updated dependencies [8ce6ed4]
- Updated dependencies [4c16cad]
- Updated dependencies [6d3d390]
- Updated dependencies [cafd4b8]
- Updated dependencies [54881d5]
- Updated dependencies [37715cd]
- Updated dependencies [14bdb6b]
  - @aburi/plugin-registry@0.3.0
  - @aburi/types@0.3.0

## 0.2.0

### Minor Changes

- be40074: Hoist the language-plugin input guards into a shared
  `@aburi/plugin-registry/plugin-input` surface and migrate every effect plugin onto
  it.

  ### What moved

  Two fail-fasts had been copied into all four effect plugins, and the copies had
  drifted:

  - `assertNonEmptySegments` — rejects a `CallCandidate.target` that is empty or has
    an empty `.`-separated segment. `effects-drizzle` / `effects-trpc` threaded the
    file path into the message; `effects-prisma` / `effects-nest` did not, and both
    returned their tuple through an `as unknown as` double cast.
  - The `ImportEdge.source` check inside each `has*Import` — same split, with
    `effects-prisma` / `effects-nest` again omitting the file path and line.

  Both now live in one implementation, parameterized by a `{ plugin, filePath }`
  record so the message names the plugin that rejected the value and the file that
  produced it.

  ### New public surface

  `@aburi/plugin-registry/plugin-input` exports:

  - `assertNonEmptySegments(target, origin)` → `{ segments, last }`. `segments` is a
    `readonly [string, ...string[]]` tuple built without a cast, and `last` hands
    classifiers the terminal segment so `parts.at(-1) as string` disappears from
    every call site.
  - `hasMatchingImport(imports, origin, matches)` — validates every `ImportEdge`
    before matching, so throw behaviour never depends on import order. Folding the
    validation and the match into one function is what makes that ordering
    unforgeable: there is no way to ask "does this file import X?" while skipping
    the check. The predicate receives the module specifier alone — the smallest
    argument every caller needs, and one that can be widened compatibly later.
  - Types `NonEmptySegments`, `PluginInputOrigin`, `CallTargetSegments`.

  It is a dedicated subpath rather than a barrel export because
  `@aburi/plugin-registry`'s root compiles the plugin JSON Schema with ajv at module
  scope — importing it from a classifier would put a full schema compilation on the
  startup path of every effect plugin. The subpath's only import is a type, so
  evaluating it runs none of that. It bounds evaluation, not installation: taking
  this dependency still puts `ajv` and `jsonc-parser` in an effect plugin's
  dependency tree, which was the accepted trade for not publishing a separate
  package for two functions.

  ### Behaviour changes
  - **`@aburi/effects-prisma` / `@aburi/effects-nest`**: throw messages now carry the
    source file (and, for import-edge violations, the line):
    `effects-prisma: CallCandidate.target is empty — …` becomes
    `effects-prisma (src/services/x.ts): CallCandidate.target is empty — …`.
    A contract violation propagates rather than degrading to an unclassified call
    (effect-plugin.md §10, EP3a), so these reach the user; anything matching on the
    exact string needs updating.
  - **`hasPrismaImport` / `hasNestEmitterImport` now require a second `filePath`
    argument**, matching `hasDrizzleImport` / `hasTrpcClientImport`. The path is
    what makes the thrown message actionable, so it is required rather than
    optional.
  - **`@aburi/effects-drizzle` / `@aburi/effects-trpc`**: no behaviour change —
    every thrown message and existing signature is byte-identical to before. They
    are minor rather than patch only because of the added `EFFECTS_*_PLUGIN_NAME`
    export below.

  Each plugin also gained a leaf `constants.ts` holding its name and `derivedBy`
  prefix, which removes the `manifest.ts → classify.ts` import edge and keeps the
  name the manifest declares identical to the one the guards print. The plugin-name
  constants (`EFFECTS_PRISMA_PLUGIN_NAME` and siblings) are exported alongside the
  existing `EFFECTS_*_DERIVED_BY_PREFIX` values.

  The normalized-callee contract these guards enforce — non-empty `target`, no empty
  segments, non-empty `ImportEdge.source` — is now written down in
  `docs/design/lang-plugin.md` §4.4 instead of living only in four copies of a
  comment.

### Patch Changes

- b2f4382: Give `SymbolId`, `ComponentId`, and `SliceId` separate identities instead of three names for `string`.

  Aburi mints three kinds of identifier and each owns a namespace, but all three were the
  same type. `SymbolId` and `ComponentId` were bare aliases of `string`
  (`aburi.ir.v1.json#/$defs/*` are `{"type": "string"}`, and json-schema-to-typescript
  faithfully generates what the schema says); `SliceId` did not exist at all, so
  `SliceRecord.id` was `string` and `SliceRecord.members` was `string[]`. Nothing stopped a
  Component id being passed where a Symbol id was wanted, and `"slice:" + members[0]` — the
  Slice-id derivation — was an expression any file could open-code, because its result was
  assignable to the field it fed.

  `SymbolId` and `ComponentId` are now nominal types, `SliceId` exists and is nominal too,
  and `dependencies[].from` / `.to` are `SymbolId | ComponentId` rather than `string` — the
  union is honest about the one array that holds both kinds, while still refusing an
  arbitrary string. Every brand comes from a constructor: `makeSymbolId` / `trySymbolId` /
  `makeComponentId` in `@aburi/core` and `sliceIdFor` in `@aburi/diff`. Assertions
  (`x as SymbolId`) survive in four documented places and nowhere else — `packages/core/src/id.ts`,
  `sliceIdFor` plus the untyped-input predicate in `packages/diff/src/slice.ts`, the single
  `parsed as unknown as IR` in `readIR`, and per-package test fixtures, which need to be able
  to write a malformed id for the cases that exist to reject one.

  Two call sites were building Symbol ids by concatenation behind a type annotation and now
  go through the constructor: the call-graph resolver and the LSP enrichment pass, which
  assemble _speculative_ callee ids and test them for existence. Those use `trySymbolId`, the
  non-throwing variant — an id that cannot be built is a callee that cannot exist, which is
  the same answer as a well-formed id absent from the Symbol table, so resolution behaviour is
  unchanged. `@aburi/diff`'s git-rename stage, which rebuilds an id around a moved file path,
  goes through the same constructor for the same reason.

  The brands are TypeScript-only and erased at runtime. Scanning and diffing the
  `nestjs-billing` fixture produces byte-identical `ir.json`, `diff.json`, `workspace.md`, and
  `diff.md` before and after.

  ### Schema

  `aburi.ir.v1.json` and `aburi.diff.v1.json` gain three `$defs` — `DependencyEndpoint`,
  `SliceId`, and a loose `SymbolId` on the diff side — extracted verbatim from the inline
  subschemas they replace. The validation semantics are identical; the change exists so the
  generator has a named alias to attach a brand to. The brand itself is applied by a
  post-processing pass in `packages/types/scripts/codegen-lib.ts`, not by a `tsType`-style
  keyword in the schema: these are frozen v1 documents published for validators outside this
  repository, and a non-standard keyword would make every strict-mode validator reject the
  schema itself. That is the same reasoning that kept the Slice anchor keyword out of the file.

  ### Two new integrity invariants
  - **#16 — no reserved namespace.** Slice ids are `"slice:" + <anchor Symbol id>`, so a
    language plugin claiming the token `slice` would mint Symbol ids indistinguishable from
    Slice ids and make the derivation produce `slice:slice:…`. Branding cannot fix this — the
    strings are genuinely the same shape — so `makeSymbolId` rejects the token, and
    `checkIRIntegrity` rejects it in a Symbol id or a Dependency endpoint from a document it did
    not build. Only the whole token is reserved; `slicer` is still legal. `@aburi/diff` reports
    it as its own `SliceRecord` violation kind too, because `buildDiff` is public API and runs
    no integrity check. No plugin uses `slice` today.
  - **#17 — ids satisfy their own grammars.** `readIR` brands a whole parsed document with one
    `as unknown as IR`, which is the only way to type a JSON parse — so ids read from disk used
    to acquire their brand without anything looking at them, while every other route ran a
    constructor. #17 closes that: `symbols[].id` must satisfy `isSymbolId` and `components[].id`
    must satisfy `isComponentId`. It is also what catches a language plugin that asserts the
    brand instead of calling the constructor.

  ### Behaviour changes
  - **`ComponentId` accepts a digit-leading segment.** The pattern was
    `^[a-z][a-z0-9]*(-[a-z0-9]+)*$` and is now `^[a-z0-9]+(-[a-z0-9]+)*$`, in both
    `aburi.ir.v1.json` and `aburi.config.v1.json`. Component ids are derived by kebab-casing a
    package or directory name, and `3d-force-graph` / `7zip-bin` are ordinary npm names — the
    letter-first rule made the documented derivation partial for no benefit. Loosening a pattern
    is additive: every document that validated before still does.
  - **Component detection fails loudly on a name that yields no id at all.** After the pattern
    change only one case remains — a name that kebab-cases to the empty string. It now raises
    `invalid-component-id` naming the package or directory it came from, instead of putting `""`
    in `components[].id` and producing an IR that fails its own schema somewhere else entirely.
    The CLI wraps it as a `config-error`, so it exits 2 (input) rather than 1 (runtime).
  - **A Symbol id file path may not contain `:` or `#`.** They are the id's own separators, so a
    path holding either assembles into a string that still matches the schema pattern but splits
    back into parts the producer never wrote. `makeSymbolId` now refuses them, which is what lets
    `isSymbolId` recover the parts and re-run the constructor's own check.

  ### Packages with no source change

  `@aburi/config` and `@aburi/plugin-registry` are bumped for the `ComponentId` pattern change
  in `aburi.config.v1.json` and for the `@aburi/types` dependency, respectively; neither has a
  source diff.

  ### For plugin authors

  `SymbolCandidate.id` and `OwnerSummary.id` are `SymbolId` rather than `string`. A language
  plugin that already builds ids with `makeSymbolId` — as `@aburi/lang-typescript` does —
  needs no change. One that concatenates the parts itself will stop type-checking and should
  switch to the constructor, which enforces the `ir-schema.md` §3.1 grammar it was assuming.

- Updated dependencies [b2f4382]
- Updated dependencies [df2f3ec]
- Updated dependencies [2c5366d]
- Updated dependencies [14bcd59]
- Updated dependencies [be40074]
- Updated dependencies [c913783]
- Updated dependencies [f56e21b]
  - @aburi/types@0.2.0
  - @aburi/plugin-registry@0.2.0

## 0.1.0

### Minor Changes

- 1011297: Introduce `@aburi/effects-prisma`, the Prisma Client effect plugin. Recognizes model delegate calls (`prisma.<model>.<verb>`) and the top-level `prisma.$transaction` API, classifying them into the core `db.read` / `db.write` / `db.transaction` effect vocabulary.

  ### Recognition strategy

  Two-signal join before returning an effect:

  1. The file's import list must contain a Prisma Client module (currently `@prisma/client`). No import → `null` and control flows to the next effect plugin.
  2. The trailing segments of `CallCandidate.target` must match Prisma's public surface:
     - `<...>.<model>.<verb>` — `<verb>` decides read (`findUnique`, `findFirst`, `findMany`, `count`, `aggregate`, `groupBy`, and their `-OrThrow` variants) or write (`create`, `createMany`, `createManyAndReturn`, `update`, `updateMany`, `updateManyAndReturn`, `upsert`, `delete`, `deleteMany`).
     - `<...>.$transaction` — the top-level transaction API.

  Leading segments are irrelevant — `prisma.user.create`, `this.prisma.user.create`, and `container.services.prisma.user.create` all classify identically. Requiring three segments blocks two-segment false positives like Express's `router.create(...)` colocated with a Prisma import.

  ### Manifest

  `type: "effects"` with `xPrefix` deriving to `"prisma"` from the package name. `provides.effects` and `provides.effectPrefixes` are empty for v0.1 — every classification returns core-owned `db.*` vocabulary, which extension-vocab.md §5.1 forbids a plugin from declaring. `derivedByPrefixes: ["effects-plugin:prisma"]` owns the plugin-scoped rationale so consumers can trace every effect back here.

  ### Public API

  `prismaEffectsPlugin` (ready-to-register instance), `PrismaEffectsPlugin` (class), `classifyPrismaCall`, `hasPrismaImport`, `effectsPrismaManifest`, the method-vocabulary constants (`PRISMA_READ_METHODS`, `PRISMA_WRITE_METHODS`, `PRISMA_TRANSACTION_METHOD`) with corresponding type guards (`isPrismaReadMethod`, `isPrismaWriteMethod`, `isPrismaTransactionMethod`), plus types `PrismaReadMethod`, `PrismaWriteMethod`, `PrismaTransactionMethod`.

  ### Purity

  `classify()` is a pure lookup — no I/O, no state, no async — matching the per-call timeout budget the core enforces (effect-plugin.md §5.1.1). Repeated invocations against the same CallCandidate produce identical results, and the plugin holds no state across calls.

- 358f76f: Cut the initial `0.1.0` release of the Aburi ecosystem.

  This is the first public version of every workspace package that ships. The
  v0.1 scope defined in [`docs/roadmap.md`](https://github.com/kage1020/Aburi/blob/main/docs/roadmap.md)
  is complete:

  - **Foundation** — `@aburi/types` (schema-generated + hand-written interfaces),
    `@aburi/plugin-registry` (vocab registry + conflict enforcement),
    `@aburi/config` (JSONC + ajv-validated loader with framework-hint
    normalisation), `@aburi/core` (Symbol id, canonical JSON, 11 IR invariants,
    autodetect, scan orchestration).
  - **Language** — `@aburi/lang-typescript` (tree-sitter WASM TS/TSX plugin).
  - **Frameworks** — `@aburi/framework-nestjs`, `@aburi/framework-next`.
  - **Effects** — `@aburi/effects-prisma`, `@aburi/effects-nest`.
  - **Diff + projection** — `@aburi/diff` (5-stage semantic matcher +
    status + delta), `@aburi/markdown-projection` (workspace / component / diff
    / explain views).
  - **Delivery** — `@aburi/cli` (`aburi init | scan | diff | explain`, exit codes
    0 / 1 / 2 / 3, `--fail-on` gate), `@aburi/github-action` (composite action +
    marker-based PR comment upsert).

  ### Publishing pipeline
  - `.github/workflows/ci.yml` — matrix (ubuntu / macos / windows) runs Biome
    `check`, `typecheck`, `build`, `test` on every PR and every push to `main`.
  - `.github/workflows/release.yml` — on push to `main`, `changesets/action@v1`
    either opens a "Version Packages" PR (when there are pending changesets) or,
    if that PR was already merged, runs `pnpm release` (typecheck + test + build
    - `changeset publish`) to push every bumped package to npm.
  - Authentication uses [**npm Trusted Publishing**](https://docs.npmjs.com/trusted-publishers)
    (OIDC). No `NPM_TOKEN` secret is stored anywhere; pnpm 11.11.0 exchanges the
    workflow's OIDC token for a short-lived publish credential at publish time.
    Sigstore attestation is emitted via `provenance=true` in the workflow's
    `.npmrc`, and consumers verify tarballs with `npm audit signatures`.
  - `changesets/action` reads the `New tag: …` lines the publish command prints
    and creates a matching GitHub Release per per-package tag
    (`@aburi/<pkg>@0.1.0`).
  - Every public package.json carries `repository.directory` so npm links back
    to the correct monorepo subdirectory, plus explicit `author`, `homepage`,
    and `bugs` fields.

  ### One-time trusted-publisher setup (required before the first publish)

  For each of the 13 publishable `@aburi/*` packages, register a trusted
  publisher on npmjs.com pointing at this repository's release workflow:

  1. On the package settings page (e.g.
     `https://www.npmjs.com/package/@aburi/cli/access` — for a not-yet-published
     package, first do a one-time manual `npm publish` to reserve the name, or
     configure the trusted publisher on the org account before publishing).
  2. Under "Trusted Publisher", add:
     - **Provider**: GitHub Actions
     - **Repository**: `kage1020/Aburi`
     - **Workflow filename**: `release.yml`
     - **Environment**: leave blank (no environment gating today)
  3. Repeat for all 13 packages, or configure the trusted publisher on the
     `@aburi` org so newly-scoped packages inherit it.

  Once configured, no rotation, no secret storage, and no static credential is
  ever created. Revoking access is a one-click delete on the npm settings page.

  ### Consumer entry points at 0.1.0
  - `npm i -D @aburi/cli @aburi/lang-typescript @aburi/framework-<yours>`
    (see the [root README](https://github.com/kage1020/Aburi#readme) for the
    quick start).
  - `uses: kage1020/Aburi/packages/github-action@main` in a workflow to gate
    PRs on the semantic diff. The action is referenced by repo path (composite
    action convention), and the CLI version it invokes is picked by the workflow
    author via the `version` input, so future CLI patch releases roll out to
    consumers without a fresh action tag. When per-release ref pinning is
    wanted, use the per-package tag `changesets/action` creates
    (`@aburi/github-action@0.1.0`) — an unscoped `v0.1.0` tag is intentionally
    not published because `changeset publish` names monorepo tags per package.

### Patch Changes

- 405dcfa: Ship the v0.1 documentation set.

  - **Root `README.md`** — rewritten from a status placeholder into a full quick
    start: install / init / scan / diff / GitHub Action, a "why not just `git diff`"
    motivation with the four canonical scenarios, an architecture-at-a-glance
    block that walks source → IR → derived views, and a package matrix pointing
    at every workspace member.
  - **Per-package `README.md`** — 12 new files (`@aburi/types`,
    `@aburi/plugin-registry`, `@aburi/config`, `@aburi/core`,
    `@aburi/lang-typescript`, `@aburi/framework-nestjs`, `@aburi/framework-next`,
    `@aburi/effects-prisma`, `@aburi/effects-nest`, `@aburi/diff`,
    `@aburi/markdown-projection`, `@aburi/cli`). Each covers the pitch, install,
    the shape of the API the package exports, and design-doc references.
    `@aburi/github-action` already had one and is untouched.
  - **`docs/cli-reference.md`** — operator-facing per-subcommand reference for
    `aburi init / scan / diff / explain`: flags, `--fail-on` grammar, exit-code
    table, environment variables, config discovery order, and programmatic entry
    points.
  - **`docs/plugin-development.md`** — walkthrough for authoring `LanguagePlugin`
    / `FrameworkPlugin` / `EffectPlugin`, the manifest contract, the two-signal
    layered gate convention for effect classifiers, testing pattern, and CLI
    loader resolution rules.

  Docs-only change. Patch-bump every public package so the `files: ["dist", "src",
"README.md"]` package.json entry ships the freshly written README when the
  next release is cut.

- Updated dependencies [19f2494]
- Updated dependencies [a8882f0]
- Updated dependencies [405dcfa]
- Updated dependencies [358f76f]
  - @aburi/types@0.1.0
