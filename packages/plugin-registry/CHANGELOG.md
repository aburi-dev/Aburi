# @aburi/plugin-registry

## 0.12.0

### Minor Changes

- 8473d52: `aburi init` no longer writes a config its own scan warns about. It recorded `fastapi`, `gin` or `axum` for a project in another language, and `aburi scan` then said that the value names nothing. A language plugin's workspace detector now lists the frameworks it can record in its manifest (`provides.workspaceDetectors[].frameworks`), and those count as known.
  
  A Python project whose `pyproject.toml` is at the root of the workspace is now detected like one below it: its Component is named by `project.name` and records the project's frameworks. It used to be named after the directory and record none, so the ids of its Component change once. What a `pyproject.toml` declares does not keep a framework plugin from the TypeScript files beside it: a server that imports Express is read as one whether or not the project also names `fastapi`.
- 95b4537: A request sent through Nuxt's functions or a typed client is a `network.http` effect, with its method and URL, and is joined to the route that serves it. `effects-fetch` reads `ofetch`, the `$fetch`, `useFetch` and `useLazyFetch` a Nuxt or Nitro package has as globals, a Nitro event's `$fetch`, a Hono client's `client.users[":id"].$get()` (and its `$ws()`, a `network.ws`), an `openapi-fetch` client's `client.GET("/users/{id}")` and a client `oazapfts` generates. Each of these stayed in `calls[]`, so a page and the route it calls were unrelated to a diff.
  
  Other generators, and hand-written wrappers, send their requests through a function of the workspace. `pluginOptions["effects-fetch"].requestFunctions` names it, a method of a workspace class included, and says where a call spells the URL and the method, and each call is then read as the request it makes.
  
  What a class field is made with is read as what a `const` is: `this.http.get("/users")` beside `private http = axios.create({ baseURL: "/api" })` is a request, as `this.redis.get(key)` beside `private redis = createClient()` is a read, and `this.repo.save(user)` beside `private repo = makeRepo()` resolves to the method of the class `makeRepo` gives back.
  
  The `baseURL` an axios instance is made with is part of its requests' URL: `api.get("/users")` beside `axios.create({ baseURL: "/api" })` asks for `/api/users`, and one whose base the source does not spell, or that is known by its type alone, for `*/users`. A stored IR has such a request without its base, so the first diff against one reports it as modified. An option written past a spread is read in both plugins: `{ ...init, method: "DELETE" }` is a `DELETE`.
  
  A plugin finds what a call that made a value was handed in the new `args` of `receiverCall`, `receiverRootCall`, `calleeCall` and `ImportedValue`, object literals with a spread, wrapped options and functions that give back a text in new fields of `CallCandidate`, and the frameworks a file's evidence records in `ClassifyContext.frameworks`. An effects plugin that sets `readsWorkspaceMethods` is asked about calls of the workspace's own methods, for its options to name one. `@aburi/plugin-registry/requests` reads a request's options and joins its base. `aburi init` lists `effects-fetch` for a workspace that depends on `ofetch`, `hono`, `openapi-fetch` or `oazapfts`.
- 569a3b3: Three plugins read a query builder, an ORM and the message brokers whose calls were names with no effect: `@aburi/effects-knex` (a statement as one effect however many calls build it, raw SQL, transactions, schema changes, migrations and seeds), `@aburi/effects-sequelize` (models, instances and their associations, `query`, `transaction`, `sync` and a migration's `queryInterface`, through `sequelize-typescript` and `@nestjs/sequelize` too) and `@aburi/effects-messaging` (KafkaJS, `@confluentinc/kafka-javascript`, `amqplib` and `amqp-connection-manager`). Each records the keys a call is handed, so an update that loses a condition and a consumer that no longer acknowledges what it takes are logic changes. `aburi init` lists each for a workspace that depends on one of those packages.
  
  An effects plugin is told what each call of a chain is handed at the chain's first call (`chainedArgs`), the package class a workspace class extends for a call on the class itself (`inheritedFrom` for `User.findAll()` beside `class User extends Model`), and what a name holds when the call that gives it is made on what a third module holds (`ImportEdge.values`). It is told as well whether a function encloses a call (`inFunction`), whether an `await` waits on the end of its chain (`chainInAwait`), what the call that made a receiver is itself a call of (`calleeType`, `calleeCall` and `calleeAwaitedCall` of a `CallSiteRef`), what an imported name holds when calling a value of the workspace's gave it (`ImportEdge.results`), and which workspace classes in reach have an instance method of the name called (`methodOf`). A call of a static method a workspace class declares or inherits is marked `workspaceMember`, and one of a method only its instances have no longer is. Marked too are calls of a function a CommonJS module assigns to its exports, of one an object literal holds by its name (`export const billing = { charge }`) and of a class's static field.
  
  A call made on a choice between two values, `(trx ?? db)("users")` or `conn("users")` beside `const conn = trx ?? db`, is put to the effects plugins on each side of the choice in turn, so a function that joins a transaction it may be handed keeps its effects, whatever the library. A language plugin says what each side is in `CallCandidate.choices`, what an object literal gives its members in `SymbolCandidate.valueMembers`, and what a class gives itself in `staticMembers`.
  
  What is made on a module `require` loads is read as on one `import` brings in: `connection` beside `const mongoose = require("mongoose")` and `const connection = mongoose.createConnection(uri)` is Mongoose's by what makes it, no longer by its name alone.
  
  A model of `@aburi/plugin-registry/library-calls` may say what a class's instances are (`instances`), what calling one of the library's objects gives (`results`) and which members are called as the library's own functions (`calledMember`). `readStatementMember` of `@aburi/plugin-registry/statements` reads the raw SQL an object argument holds, and `namesInstanceOf` of `@aburi/plugin-registry/plugin-input` tells a name for an instance of a library (`readKnex`, `knexClient`) from one that only mentions it (`knexLogger`).
- a1e7a4d: `@aburi/effects-sql` reads the SQL a program hands to a database driver with no ORM between, by its first keyword: `pg`, Neon's driver, `mysql2` and `mysql`, `postgres`, `better-sqlite3`, `sqlite3`, `sqlite` and `node:sqlite`. `@aburi/effects-mongodb` reads the MongoDB driver's own calls. Both give `db.read`, `db.write`, `db.transaction` and `db.migration` with the conditions a query names, so a `DELETE` that loses its `WHERE` is a logic change. `aburi init` lists each for a workspace that depends on one of those packages.
  
  Raw SQL a `const` of the same file holds is read as the SQL it holds, so `prisma.$queryRawUnsafe(text)`, `db.execute(text)`, `CompiledQuery.raw(text)` and `repository.query(text)` beside `const text = "SELECT …"` name their effect where they were declined.
  
  An effects plugin is told what the call that made a receiver was itself made on, and the call a receiver is the awaited result of (`receiverAwaitedCall`): `const client = await pool.connect()`. `@aburi/plugin-registry/library-calls` reads both, through the new `libraryReceiverOf`, `libraryCalleeOf` and `receiverMaker`. With them `@aburi/effects-node` reads a file handle beside `const file = await open(path)`. A callee that is an awaited result has its call too (`calleeAwaitedCall`), and `inAwait` is set on an element of the array an awaited `Promise.all` is handed.
  
  What a module exports is followed through a class it constructs in place, `export const store = new MongoClient(url).db("app")`, and through a method that gives back what it is called on: `new Pool().on("error", log)`, `ds.setOptions(options)` of TypeORM, `conn.asPromise()` of Mongoose.
- 54e607d: A query that loses a condition is a logic change. `prisma.order.deleteMany({ where: { id, userId } })` turned into `deleteMany({ where: { id } })`, a dropped `.where(…)` of Drizzle or Kysely, a secret column a `select` now reads and a request that lost its `Authorization` header were each reported as Syntax-only, which `--fail-on logic-changed` passes. An effect now carries what its call asks for in `clauses`, by name and never by value: the key paths of its options (`where.userId`), the methods chained on it, the keywords of a raw statement, `*` for each spread, built condition or fragment the call does not spell. The `logic` fingerprint reads them, and the report writes the ones that went and came: `- effect db.write prisma.order.deleteMany (…, where.userId)`.
  
  A raw query whose SQL the call spells is classified by its first keyword, for **effects-prisma** (`` prisma.$queryRaw`…` ``, `$executeRawUnsafe("…")`, `Prisma.sql`), **effects-drizzle** (`` db.execute(sql`…`) ``) and **effects-typeorm** (`repository.query("…")`), as **effects-kysely** did. One the call does not spell is still declined, and `diff.json` lists the new ones in `declinedCalls`, the report under `Calls left unclassified`.
  
  Compared with a stored IR, each such call reports its effect modified, or a raw query's added, once. `CallCandidate` gains `outlineArgs` and `textCallArgs`, optional and set by lang-typescript. **effects-kysely** no longer exports `statementEffectOf` and `StatementEffect`: `readStatement` of `@aburi/plugin-registry/statements` reads a statement, with its clauses.
- 347a0d6: Five plugins read what a program asks another service for, where the call was a name with no effect: `@aburi/effects-supabase` (tables, storage, edge functions, users and channels), `@aburi/effects-aws` (the command a client of the AWS SDK is sent, version 2 included), `@aburi/effects-stripe` (any method of any resource), `@aburi/effects-socketio` (what a server, a room or a socket emits) and `@aburi/effects-mail` (Nodemailer, `@nestjs-modules/mailer`, Resend, SendGrid, Postmark and Mailgun). Each records the keys a call is handed, so a `delete` that loses its filter, a charge that loses its idempotency key and a message no longer kept to a room are logic changes. `aburi init` lists each for a workspace that depends on one of those packages, ahead of `effects-drizzle`, `effects-prisma` and `effects-sql`, whose rules would claim some of the same calls.
  
  `@aburi/effects-fetch` reads `got` and `ky`, their method names and the instances they extend, and records `searchParams` beside the query options it already did.
  
  The core vocabulary gains `storage.read`, `storage.write` and `email.send`.
  
  An effects plugin is told what a construction an argument is, or names, is handed (`constructionArgs`): `new PutObjectCommand({ Bucket: "a" })` for `s3.send(command)`. The call that made a receiver now says what it is a member of (`receiverRootType` and `receiverRootCall`), `receiverRootCall` names a call written in place as well, and `receiverRootAwaitedCall` the one whose promise gave what a receiver is a member of, and a model of `@aburi/plugin-registry/library-calls` may say by a function (`unlisted`) what a member it does not list gives back. There a chain that starts from what another package's function gives, or from a name of another package's type, is no longer placed by that name.
  
  A call of what the workspace declares by the path it writes, `billing.charge()` beside `import * as billing from "./billing"`, reaches an effects plugin marked `workspaceMember`, so a function of yours in a module called `stripe` is a call of yours.

### Patch Changes

- Updated dependencies: `@aburi/types@0.13.0`

## 0.11.0

### Minor Changes

- 6932c81: A framework plugin whose classification gives `derivedBy` entries, none of them under its own `derivedByPrefixes`, is refused as one emitting an undeclared `extKind` is: `aburi scan` ends with `vocab-undeclared` (exit 3) naming the plugin, the entries and the file, and with strict off (`--discover`) it keeps them and records them in `aburi-vocab-discovered.json` as a `derivedBy` item. The plugin guide has always asked for one such entry, but nothing checked it, so a Symbol could name another plugin, even one not loaded, as the one that classified it. A classification with no entry at all still passes.
  
  `VocabRegistry` gains `assertDerivedByDeclared(entries, byPlugin)`. A host that hands `scan` a registry without it is refused with `scan-registry-outdated`: update `@aburi/plugin-registry` together with `@aburi/core`.
- 5eb6359: Effect plugins are told more of what a call's receiver is, and four of them read it. A stored IR reports the effects below as added or removed once, on the Symbols that make the calls and on their callers.
  
  **effects-trpc** follows a client through a local or a field: `trpc.getUser.queryOptions()` beside `const trpc = useTRPC()` and `client.createUser.mutate()` beside `const client = useTRPCClient()` are `network.rpc`, where the hooks come from a module that builds them with `createTRPCContext`, the layout tRPC documents for TanStack React Query. In a file that imports a client package, a receiver that nothing ties to the client is no longer one for `query` and `subscribe`, so an RxJS `this.route.params.subscribe()` or a resolver's `ctx.db.query()` stays in `calls[]`; tRPC's own verbs on such a receiver are `medium`. A name with the word `trpc` or `client` on the way to the procedure still makes the receiver a client (`this.trpcClient`, `event.locals.trpc`), unless `client` is the word and the name is declared with another package's type. A call on another call's result is never tRPC's, and neither is one on a `Map` or another of the platform's collections.
  
  **effects-prisma** and **effects-drizzle** leave alone a receiver declared as another API's: `sessions.delete(id)` beside `const sessions = new Map()`, `conn.execute()` beside a `PoolConnection` from `mysql2`, and an SDK's resources (`stripe.customers.create()`, `openai.chat.completions.create()`). Where a client's name has a type of another package's (`db.update(users)` beside `db: DB` from a private `@company/db`), the effect is kept at `medium`; for Prisma, listing the package in the plugin's `clientModules` makes it `high`. A type is another package's only where a `package.json` at or above the file that imports it depends on the package. A workspace type (`type Db = typeof db`), a type from a path alias the scan cannot resolve, and another package's type that is named for the library (`PrismaService` from `nestjs-prisma`) are read as before.
  
  **effects-fetch** records the requests a SvelteKit `load`, endpoint, action, `handle`, `handleFetch`, `handleError` or `reroute` makes with the `fetch` it is handed (`load({ fetch })`, `event.fetch()`), when `@aburi/framework-sveltekit` is loaded.
  
  `ClassifyContext.file.imports` is one frozen array for all the calls that see the same imports, a Symbol's own calls always among them, where `@aburi/core` copied it for each call. It is typed `readonly ImportEdge[]`, and a plugin that changed the array now throws. A plugin that keeps what it reads off the imports by that array, as `@aburi/effects-mongoose` does, now finds it again: a file with 3,600 calls and 120 imports of schema modules ran past `parseTimeoutMs` and was skipped, and now takes under a second. `ClassifyContext.file.declared` holds the names the file declares at its top level.
  
  `CallCandidate` gains `receiverRootType` and `receiverRootCall`, what the receiver is a member of, and `headParameter` (a `ParameterRead`), the parameter the callee's leading name reads, all optional and set by lang-typescript. `ImportEdge` and `PackageReference` gain `external`, set by the scan: the names an edge binds that a package outside the workspace is known to export. `@aburi/plugin-registry/plugin-input` exports `nameImportGate`, `otherApiOfType` and `otherApiOfReceiver`, with the types `LibraryNaming` and `OtherApi`.
- 353b1ff: A plugin's manifest is now held to `aburi.plugin.v1.json` when it registers, as the docs said it was. Only a few of the schema's rules were checked at load, so `extKindPrefixes: ["framework"]` took the namespace of every framework plugin, a name or version off its pattern was written into an IR that failed its own schema, and `capabilities.wasmHeapPerWorkerMB: "big"` ended the scan with Node's exit 13 and no message. Each is now refused as `manifest-invalid` with the path at fault, or for a whole root such as `framework` with the form to write, and `aburi scan` exits 3 naming the config entry. A plugin that loaded while its manifest lacked `$schema` or `engines`, wrote one prefix twice or carried a key the schema does not know must be corrected.
- 353b1ff: Every first-party plugin's manifest now carries the version of the package it ships in, where each said `0.0.0`. The IR's `generator.plugins[]`, `aburi vocab` and `aburi doctor` name the release that ran, and `aburi diff --base <ir> --head <ir>` warns when the two sides loaded different releases of a plugin, whose changed classification otherwise read as edits. A stored extraction cache is filled again once, since its entries are checked against the manifests.
  
  `defineEffectsManifest` of `@aburi/plugin-registry/plugin-input` takes the plugin's version as a required third argument, and `EffectsPluginManifest["version"]` is a `string`. A call without it is refused when the plugin loads.
- 977833e: Go modules and Cargo packages are Components wherever in the repository they are, unless a `go.work` or a Cargo workspace at the root says which are, and so are Python projects below a root that declares none. They were found only while the workspace root held a `go.mod`, a `Cargo.toml` or a `pyproject.toml`, so a Go service beside an npm workspace had Symbols in no Component, and two Poetry projects under `services/` were one Component named after the checkout. A Python project that belongs to no uv, Hatch or Poetry workspace is a Component too, under the manager `python`, where the root declares neither a Python project nor a uv or Hatch workspace. A `go.mod` below the root that does not parse is passed over with a warning, where it used to end the scan.
  
  Where such a search is all that finds a Component, the workspace root is one as well if it holds source files of its own.
  
  The files no Component holds are no longer passed over in silence. `aburi init` lists the plugins for their languages and says how many files of each there are, `aburi scan` warns when no loaded plugin reads them, and so does `aburi doctor`. Each speaks of a language with at least ten files, and at least 5% of those in no Component.
  
  A diff against a stored IR of such a repository reports the new Components as added once, with the Symbols moving into them. A config that lists `components[]` keeps its list, and a scan names each project the list leaves out.
  
  For plugin authors: a `workspaceDetectors[]` entry may set `search: true` to be asked whatever the root holds, and `DetectedWorkspace` is a union: a `DeclaredWorkspace`, with the `manifest` that declares its members, or a `SearchedWorkspace`, with neither `manifest` nor `patterns`. `UnreadLanguage.component` is `null` for the files no Component holds, and `@aburi/core` exports `languagesInNoComponent`.
- 2cc983e: In a file that reaches TypeORM, `effects-prisma` and `effects-drizzle` leave a receiver named as TypeORM names its own to `effects-typeorm` whatever type is declared for it, but for their own: `this.usersRepository.delete(id)` beside `private usersRepository = new UsersRepository()`, a class the scan cannot find, is no longer reported as Prisma's `db.write`. `namedForTypeorm(imports, segments, origin)` of `@aburi/plugin-registry` takes no call any more, and answers for the name alone.

### Patch Changes

- Updated dependencies: `@aburi/types@0.12.0`

## 0.10.0

### Minor Changes

- 491e976: New package `@aburi/effects-axios` classifies an axios request as `network.http` at `high`: a method of the default instance (`axios.get(…)`, `http.post(…)` after `import http from "axios"`) and a call of it (`axios(config)`, `axios(url, config)`), a method of an instance `axios.create(…)` makes, in the same module or in a workspace module it is imported from, of a receiver declared as `AxiosInstance`, `AxiosStatic` or `Axios`, and of `@nestjs/axios`'s `HttpService`. The receiver is placed by what the source says it is, never by its name. `derivedBy` is `effects-plugin:axios:<METHOD>:<url>`, spelled as `effects-fetch` spells a request; an instance's `baseURL` is not joined to the URL. `aburi init` now writes `effects-axios` for a workspace that depends on `axios` or `@nestjs/axios`.
  
  An effect plugin can now read what a name imported from a workspace module holds. `SymbolCandidate` gains `valueCall`, the call an unannotated `const` or a module's default export holds the result of, which `@aburi/lang-typescript` fills; `ImportEdge` gains `values`, which the scan fills, for each name a call's receiver imports, with the package export the declaring module's `valueType`, or else its `valueCall`, reaches (`ImportedValue`, `PackageReference`). The scan reads them only where a loaded effect plugin sets `readsImportedValues`, so a scan without one does the same work as before. `CallCandidate` gains `objectTemplateArgs`, the templates an object literal argument's members hold, which `@aburi/lang-typescript` fills. `@aburi/plugin-registry` adds `packagePathOf`, `packagePathOfReference` and `importedReceiverOf`, which read a name back to the package export it reaches, and `spelledArgument`, `spelledMember` and `capSpelling`, which spell a request's URL as `effects-fetch` does.
  
  `effects-fetch` spells its URL through those helpers, unchanged.
- 53b7d66: New package `@aburi/effects-kysely` classifies the statements Kysely builds: `selectFrom` and `selectNoFrom` as `db.read`; `insertInto`, `updateTable`, `deleteFrom`, `replaceInto` and `mergeInto` as `db.write`; `transaction()` and `startTransaction()` as `db.transaction`; the schema module's changes and a `Migrator`'s runs as `db.migration`. Each statement is one effect, at the call that opens its builder, read past `with`, `withSchema` and the other calls that hand the client on, with the table in `derivedBy` (`effects-plugin:kysely:write:person`); the statement a CTE's callback builds is one of its own. A client is placed by a type `kysely` exports, by what the module it is imported from makes (`export const db = new Kysely<DB>(…)`, whatever the name), or by its name, and a transaction only so, since other libraries open theirs with no argument too. Raw SQL the `sql` tag or `sql.raw` runs or compiles in place, and a `CompiledQuery.raw`, is read by its first keyword, past quoted text and `$$` bodies, and a statement the text does not settle, or one run off a `const`, is declined as `effects-plugin:kysely:raw-sql`. `aburi init` now writes it for a workspace that depends on `kysely`.
  
  `@aburi/lang-typescript` hands a tagged template's tag the arguments JavaScript does: the template's strings, then each substitution's value. `` sql`select 1` `` is one argument whose `literalArgs` entry is `"select 1"`, where it was counted by the template's pieces with no text.
  
  `@aburi/plugin-registry` exports `fileImportGate`, `importGate` answered by the file's imports whole, for a call whose leading name a scope inside the module declares and so no import binds.
- 1f83bd6: New package `@aburi/effects-mongoose` classifies what Mongoose 6 to 9 sends to MongoDB as `db.read`, `db.write`, `db.transaction` and `db.migration`: a model's queries, writes and index syncs, a query changed to another operation along its chain, a document's `save`, `deleteOne` and `updateOne`, a connection's `transaction` and a session's `withTransaction`. A receiver is placed by the type it is declared with (`Model<Cat>` injected by `@nestjs/mongoose`, `HydratedDocument`, `Connection`, `ClientSession`, Typegoose's `ReturnModelType` and `DocumentType`), the module (`mongoose.connection`, `mongoose.models.Cat`), the call that made it (`mongoose.model("Cat")`, `mongoose.createConnection(uri)`, Typegoose's `getModelForClass(User)`), or what a name imported from a workspace module holds (`export const User = mongoose.model("User", schema)`), and an instance by the model it is constructed from (`new User(input)`), whether that model is imported or made in the same file. Failing those, a receiver is placed at `medium` by a name that says what it is: `catModel`, `session` or `doc` in a file that imports Mongoose, or imported from a module that does, and `createdCat` beside an import of `Cat` from a module that imports Mongoose. A query changed to another operation further down its chain (`User.find(filter).countDocuments()`) is classified at that operation alone. `aburi init` now writes it for a workspace that depends on `mongoose`, `@nestjs/mongoose` or `@typegoose/typegoose`.
  
  The scan now sets `ImportEdge.values` for the name a call's receiver is declared with (`CallCandidate.receiverType`), so `user.save()` beside `const user = new User(input)` sees what the module `User` is imported from holds in it. A receiver declared with a variable of the file's own gets what that variable holds as `CallCandidate.receiverTypeValue`, which the scan writes and a language plugin's own is dropped from.
  
  `@aburi/lang-typescript` sets `CallCandidate.chainedCalls`, the members called in place on what a call gives back, one after another down its chain, read through parentheses, type assertions, non-null assertions and optional calls.
  
  `@aburi/plugin-registry/plugin-input` exports `importBindingsOf`, the names a named or default import binds beside the names its module exports them under, which gives nothing for a dynamic import, and `DatabaseEffect`, `DatabaseMethod` and `databaseDerivedBy`, which `@aburi/effects-typeorm` and `@aburi/effects-mongoose` now share for their method tables and their `derivedBy` tags.
- 26f1db3: New package `@aburi/effects-typeorm` classifies what TypeORM 0.2, 0.3 and 1.0 send to the database: a repository's and an entity manager's reads (`find*`, `count*`, `exists*`, `sum`, …) as `db.read` and writes (`save`, `insert`, `update`, `upsert`, `delete`, `remove`, `softDelete`, `restore`, `increment`, …) as `db.write`, `transaction` on a data source or a manager and a query runner's `startTransaction` as `db.transaction`, a query builder's `getMany` / `getOne` / `getCount` / … as `db.read` and the `execute` of an `insert()` / `update()` / `delete()` chain as `db.write`, a migration's schema changes through a query runner (`createTable`, `addColumn`, …) and a data source's `runMigrations` / `synchronize` as `db.migration`, and an Active Record entity's `save` / `remove`. A receiver is placed by its declared type (`@InjectRepository(User) private users: Repository<User>`), by a repository class of the workspace's own that extends one, by the call it is the result of (`dataSource.getRepository(User)`, `createQueryRunner()`, a `createQueryBuilder(…)` chain, and 0.2's `getConnection()`, `getRepository(User)` and `getManager()` with the chains written on them), by what an imported name holds, and otherwise by the names TypeORM's documentation gives it (`usersRepository`, `manager`, `em`, `dataSource`, `queryRunner`, `qb`) where the file reaches TypeORM, a builder so named read through its own calls (`qb.update().set(…).execute()`). Raw `query(sql)` is declined. `aburi init` now writes `effects-typeorm` for a workspace that depends on `typeorm` or `@nestjs/typeorm`.
  
  The calls an effect plugin is handed now carry `inheritedFrom` where the receiver is declared with a workspace class that inherits the member called from a package's class: the package class, as a `PackageReference`, read off the `extends` chain the scan already follows to tell a class's own methods from the library's.
  
  `@aburi/effects-prisma` and `@aburi/effects-drizzle` leave alone a receiver declared with a TypeORM class, or a workspace class inheriting the member from one, and, in a file that reaches TypeORM, a receiver no type is declared for that is named as TypeORM names its own (`this.usersRepository.update(…)`, `this.dataSource.manager.delete(…)`), so which plugin claims such a call no longer depends on the order `effects` lists them in. A receiver declared with their own type, and every name in a file that reaches no TypeORM, stay theirs. The three plugins read these rules from `@aburi/plugin-registry/plugin-input`, which adds `declaredByTypeorm`, `namedForTypeorm`, `typeormReceiverNamed`, `typeormRoleNamed`, `isTypeormModule` and `TYPEORM_MODULES_LIST`, and takes over `namesPrismaClient` and `PRISMA_CLIENT_WORDS` from `@aburi/effects-prisma`, which still exports them.
- 32699ba: A scan joins each request a Symbol sends to the Symbols whose routes serve it, across languages and frameworks. Framework plugins declare `routes` on a classification: endpoints (`{ kind: "endpoint", protocol, method, path }`), mounts of what another Symbol serves under a path (`{ kind: "mount", protocol, path, name }`), and the routers and apps routes are registered on (`{ kind: "scope", protocol, root? }`), with `on` naming the router or app an endpoint or mount is registered on. Effect plugins declare `request` beside an effect (`{ protocol: "http", method, url }` with the whole URL, or `{ protocol: "trpc", method, path }`). The core resolves `on` and each mounted name where the declaring Symbol is written, as it resolves the head of a call, composes the mounts, writes each kept Symbol's endpoints to `Symbol.routes`, records the request on the effect as `Effect.request` with the path its URL asks for, lists the Symbols serving it as `servedBy`, and draws one `via: "http"` Dependency per sender and server. A router no mount the scan reads reaches is served under a prefix no file says (`*/`), never at the root, which only an app, a Next.js route handler and a tRPC root router are served from. A declaration outside the grammar is left out with a warning.
  
  HTTP paths match segment by segment, a `*` from a template matching within a segment and a prefix the source leaves to a substitution matching any leading segments, and a request joins the routes that match it most closely: the most literal segments equal, then the most matched around a substitution, then the most parameters, so a written route is preferred to a parameter and a parameter to a catch-all. tRPC paths match exactly. A URL to a named host, around a substitution or on any port, asks for nothing. A request to a route its sender serves joins no other route, and a test file's route serves only a test file's request. `matchEndpoints: false` in `aburi.json` keeps the routes and requests and matches none. The IR's invariant 26 matches every request again against the routes the Document records and holds `servedBy` and the edges to that answer. The schema leaves an endpoint's `protocol` open to later protocols and checks each protocol's path grammar.
  
  NestJS route methods declare their controller's paths joined with their topmost route decorator's behind `*/`; Express apps and Routers declare scopes, registrations the paths their chain names on the app or router it starts from, and `use` a mount of each handler at its path, at `*/` where the path is one the module does not spell; Next.js route handlers a root scope and the path their `app/` directories spell for each verb they export; tRPC routers each procedure at its key path with the routers they hold or merge as mounts, the root router where its own file writes its type for clients, makes callers of it or hands it to an adapter. A tRPC router's `calls` include each router or procedure it holds by name. `effects-fetch` and `effects-axios` declare the method and the whole URL a request sends, axios's joined to a `baseURL` the call's own config writes, and `effects-trpc` the family and path of a client call. `spelledArgument` and `spelledMember` take `{ whole: true }` for a spelling that is not cut.
  
  `aburi diff` clusters a request's two ends into one Slice where both changed, from a request either revision matched, and the Slice View draws a request under the member that sends it, marked *(request)* or *(request removed)*, with a heading that names the languages of a Slice holding more than one (`(3 symbols in py and ts)`). `aburi explain` lists a Symbol's `## Routes`, its `## Requests` with what serves each, and the Symbols it is `## Requested by`.
- 8e48d28: A framework plugin can now extend Component detection: `provides.frameworkDetection` maps an npm dependency to one of the plugin's own frameworks (`{ "dependency": "elysia", "framework": "elysia" }`), and can name the frameworks that one is built on (`"implies": ["react"]`, as `nextjs` implies `react`), so a plugin for those is not ruled out of a package recording it. Where `aburi.json` declares no components, a package that depends on it records the framework in `Component.frameworks[]`, which keeps the plugin out of packages that record other frameworks; a declared component, such as each one `aburi init` writes, records only the frameworks it lists, so the plugin's framework is added there by hand. Aburi's own table, now `CORE_FRAMEWORK_DETECTION` in `@aburi/types`, is read first. A dependency it or another plugin already maps to a different framework is a startup error naming both, and so are a dependency written with a version range, an alias or a subpath and a framework id outside `[a-z][a-z0-9-]*`. `aburi doctor` reads the same table: a plugin it reports unused is reported with the packages detection looks for, and a declared component whose `package.json` records a framework its list leaves out, ruling a loaded plugin out of its files, is a warning.
  
  For hosts that embed the packages: `VocabRegistry` has a new required method, `listFrameworkDetection()`, and `scan` refuses a registry without it (`scan-registry-outdated`) rather than failing on the first lookup. `detectComponents` takes a required `frameworkDetection`, so that its Components and `scan` agree on which plugins a Component rules out: pass `frameworkDetectionTable(registry)` for the registry `scan` is given, or `CORE_FRAMEWORK_DETECTION` where no plugin is registered. `frameworksSignalledBy` takes the table as its second argument. `frameworksRecordedAt` returns the frameworks the `package.json` at a component's roots records.
- a93671b: New package `@aburi/lang-python` reads `.py` files into the IR with the tree-sitter Python grammar `@vscode/tree-sitter-wasm` ships, under the language id `py` (`py:app/models.py#User.save`). It emits modules' functions, classes, methods, module-level assignments and type aliases, with their decorators as written, exported by `__all__` or else by a leading underscore; the rules a body states (`if`/`elif`, `raise`, `return`, loops, `try`, `match`, `assert`), the calls it makes with the receiver type an annotation or a constructor call gives, and the imports, relative and absolute, those calls resolve through. A docstring, a comment and parentheses that group nothing leave the `syntax` fingerprint where it was. An absolute import resolves against the importing package's root, the project's and each workspace member's root and their `src`; uv (`[tool.uv.workspace]`) and Hatch (`[tool.hatch.envs.<env>.workspace]`) workspaces, and a repository holding two or more Poetry projects, become Components through the plugin's workspace detectors, each recording the `django`, `fastapi` or `flask` framework its dependencies name. `aburi init` now writes `lang-python` for a workspace whose sources are Python.
  
  `LanguagePlugin` gains `moduleLayout`, the file extensions (one at least) and directory module (`__init__`, where ECMAScript has `index`) a path-relative import of the language is probed with; one Aburi cannot read ends the scan as `scan-plugin-misconfigured`. `@aburi/core`'s `ResolveCallGraphInput.fileExtensions` is replaced by `moduleLayouts`, a map from language id to layout in which a language left out is laid out as ECMAScript: a caller that passed `fileExtensions` passes the layouts instead. A workspace package's npm name is read only in a file of a language with the ECMAScript layout, so Python's `import config` draws no Component edge to an npm package `config` and is resolved by its own resolver.
  
  An `ImportEdge`'s `namespaceBinding` may be dotted, as Python's `import a.b` binds `a` and reaches `a.b` through it: a call reads the module where its target spells every segment of the binding. A new `bindsIn` names the Symbol an import binds for alone, as Python's import inside a function does, and the edge is read only from inside it. Two edges may bind one local, as Python's `from a import b` writes the name `a` declares and the submodule `a.b`: the named reading holds where `a` declares `b`, and the submodule only where it does not and is a workspace module. Call resolution, the origins and values handed to effect plugins, and `@aburi/plugin-registry`'s `importBindingOf` and `packagePathOf` read the pair so; `isSubmoduleReading` of `@aburi/types` tells the two edges apart, and the new `importBindingOfPath` reads a dotted name through the binding that spells most of it. An edge whose `namespaceBinding` or `bindsIn` is not a string withdraws its file with `import-edge-malformed`, naming the plugin.
  
  `@aburi/core` exports the `findWorkspaceManifests` and `resolveMemberPatterns` its own detectors use; `findWorkspaceManifests` never enters `node_modules`. `WorkspaceDetectionContext` gains `log`, where a detector says what it passes over (`detectManagers` takes a `logger`, and `aburi scan`, `aburi init` and `aburi doctor` report what it says), and `ImportResolverContext` gains `respectGitignore`. A workspace root is found by parsing `pyproject.toml` (a uv or Poetry table, or a Hatch environment's workspace, however its keys are written) and `hatch.toml`. A Component too small for any language to reach the census threshold is given every language it holds, where it was given TypeScript before, and `aburi doctor` does not warn of those. LSP enrichment opens `.py` files under the language id `python`.
- 5d9af31: New packages `@aburi/effects-pino`, `@aburi/effects-winston` and `@aburi/effects-otel` drop every call into pino (`pino`, `pino-http`, `nestjs-pino`), winston (`winston`, `logform`, `winston-transport`, `winston-daily-rotate-file`, `nest-winston`) and OpenTelemetry (`@opentelemetry/api`, `@opentelemetry/api-logs`), and every call on a logger, span, meter or instrument they hand out, from `effects[]` and `calls[]`, so a change that only adds logging or tracing leaves a method's calls as they were. A receiver is placed by the type it is declared with, a class of the workspace's own that extends one, the call that made it (`pino().child({ … })`, `logger.startTimer()`, `meter.createCounter("c")`), or what a name imported from a workspace module holds; failing those, by a name that says what it is (`logger`, `auditLog`, `span`, `requestCounter`) beside a method that object has, in a file that imports the library or anything from a workspace module that does. A name an import binds is never placed by its name, so a workspace wrapper imported from a module beside the library, a namespace import and another package's `logger` keep their calls. They classify nothing and declare no effects. `aburi init` now writes each for a workspace that depends on one of those packages.
  
  `EffectPlugin` gains `dropsCall(call, ctx)`: a plugin answers `true` to drop a call as drop-list category C, for a receiver no `dropCallees` prefix can name. It is asked after `config.keep` and the prefixes, before any plugin classifies the call, of every call but one of a workspace method; it is held to `classify`'s contract and budget, and an overrun lands in `stats.effectClassifyTimeouts[]`, whose warning now reads `N effect-plugin classify() or dropsCall() call(s) ran past the per-call budget; their answers were kept.` A Promise fails the scan with `scan-plugin-misconfigured`; a throw, or an answer that is not a boolean, reads as `false`, so the next plugin is asked and a call none drops is classified. The scan warns once per plugin, apart from its `classify` failures, `Plugin <name> threw deciding whether to drop <target> at <file>:<line>: <error>. Read as false; the next plugin is asked.`, counts them among its incidents on a line of their own, and lists each in `ScanResult.classifyFailures`, whose entries now name the `method`, one of `EFFECT_PLUGIN_CALL_METHODS` (`classify` or `dropsCall`). They stay out of `stats.effectClassifyFailures[]`: a drop left undone keeps a call and loses no effect. `@aburi/core` exports `dropsCallWithTimeout`, and `DropCFilter.shouldDropCall` is removed: the scan asks `keeps(call)` before every drop rule, a plugin's `dropsCall` included, and `prefixDrops(call)` after it, so a caller composes the two. `@aburi/plugin-registry/library-calls` exports `isLibraryCall` and `LibraryModel`, which read a call as a library's from a model of the roles its objects play and what each member gives back.
- 529253b: `@aburi/plugin-registry/plugin-input` exports `exportedNamesOf`, which reads a package path past CommonJS's module object (`["default", "Queue"]` as `["Queue"]`), and `headMayBeImported`, which tells whether a call's leading name can be one an import binds. `effects-axios` and `effects-typeorm` read their receivers through them, as they did before.
- 0f3efd6: A language plugin can now detect its language's workspaces. Its manifest declares `provides.workspaceDetectors` (`{ "tool": "cargo", "markers": ["Cargo.toml"] }`), and Component detection asks its new `detectWorkspaces(ctx)` about each declared tool whose marker files the workspace root holds. Each member it answers becomes a Component, named by what the plugin read or else by its directory, with the `publicApi` and `frameworks` it carries; a member at the directory of a package Aburi detects merges with it, and the tool is recorded in `workspace.managers[]`. Aburi's own pnpm, `package.json` workspaces, turbo and nx detectors run through the same contract, and a tool one of them, or another loaded plugin, already detects is refused at startup as a `duplicate-id`. `aburi scan` and `aburi doctor` ask on every run, and `aburi init` asks the catalog's language plugins installed at the workspace root, warning instead when they cannot be loaded. A detector that throws (`workspace-detector-failed`) or answers something Aburi cannot use (`workspace-detector-invalid`) ends either command at exit 3, naming the plugin. `@aburi/types` exports `WorkspaceDetector`, `WorkspaceDetectionContext`, `DetectedWorkspace` and `WorkspaceMember`, and `CORE_WORKSPACE_TOOLS`, the tools Aburi's own detectors record, which `VocabRegistry` refuses a plugin to declare.

### Patch Changes

- ef638c8: An effects plugin whose `classify` throws, or answers something that is no object (`undefined` from a missing `return null`, a number, a string, a list), no longer withdraws the file it was classifying. Either reads as that plugin's `null`: the next plugin is still asked, a call none claims stays in `calls[]`, and the file keeps its Symbols. The scan warns once per plugin, at its first in file order, `Plugin <name> threw classifying <target> at <file>:<line>: <error>. Read as the plugin's null; the next plugin is asked.` (for an answer, `Plugin <name> classifying <target> at <file>:<line>: classify() answered <what>, not an EffectClassification, an EffectDecline or null. …`), adds `Plugin <name> threw, or answered no object, classifying <n> calls over this run.` for a plugin that did so more than once, and counts them among its incidents, `<n> effect-plugin throw(s) or non-object answer(s) were read as the plugin's null, and the next plugin was asked.`, one line per plugin naming its first. The exit code is unchanged, and the output is the same at any `--concurrency`. A file withdrawn for another fault keeps its own.
  
  The IR records each one in the new `stats.effectClassifyFailures[]` (plugin, Symbol, target, line; `@aburi/types` exports `EffectClassifyFailure`), and `aburi diff --base <ir> --head <ir>` names them per side on stderr, saying an effect can be missing from the diff, without moving the exit code. `ScanResult.classifyFailures` lists every one with its file, whether the plugin threw or answered, and what.
  
  A guard's `PluginInputError` still withdraws the file, and a fault in the plugin set (`scan-plugin-misconfigured`, `vocab-undeclared`, `invalid-language-id`, `plugin-init-failed`) still ends the run, as does an answer object carrying both `effectId` and `declined` or a decline with no reason. A thrown `Error` whose `code` or `message` throws when read is described rather than ending the run. `@aburi/types` exports `PLUGIN_INPUT_ERROR_CODES` and `PluginInputErrorCode`, which `@aburi/plugin-registry` now re-exports from there.
- Updated dependencies: `@aburi/types@0.11.0`

## 0.9.0

### Minor Changes

- ae4b332: Read a Next.js `redirect()`, `permanentRedirect()`, `notFound()`, `forbidden()` or `unauthorized()` as an exit, so `if (!session) redirect("/login")` is a guard and removing it is a logic change, as removing `if (!session) throw …` already was.
  
  A plugin manifest may now declare, under the optional `provides.exitCalls`, functions a module exports that never return to their caller: `{ "module": "next/navigation", "exports": ["redirect", …] }`. `VocabRegistry.isExitCall(module, exported)` answers for every registered manifest. `@aburi/lang-typescript` reads a call through the import that binds its callee (a named, aliased or default import, or a member of a module bound whole by `import * as nav` or `import nav = require(…)`), and an `if` whose consequence makes such a call is a guard. A local of the same name is not one. `@aburi/framework-next` declares the five functions from `next/navigation`.
  
  Whether such an `if` is a guard or a `branch` depends on the plugins a scan loads, so adding or removing `@aburi/framework-next` moves `logic` for the Symbols that make these calls. On a large App Router codebase, dozens of guards appear, most of them in pages. An `aburi diff` against an IR an earlier version wrote reports their logic as changed; one that scans both sides with this version does not.
  
  `@aburi/lang-typescript` now needs a host whose plugin registry has `isExitCall`, so update `@aburi/cli` together with it. Under an older CLI the scan ends as the plugin initializes, with `plugin-init-failed` and exit code 3, rather than withdrawing every file whose body calls an import.
- b30eb85: A framework plugin is asked about a file only when the frameworks recorded for the file allow it.
  The record is that of the file's nearest `package.json` where it lies below the root of the file's
  Component (or no Component holds the file), else the Component's `frameworks`. A non-empty record
  skips a plugin that provides only frameworks component detection records, none of them recorded
  or implied (`nextjs` implies `react`), unless the record names the plugin itself. A monorepo's API
  package is no longer classified by `framework-react` because its front end depends on React, and
  in a repository with no workspaces, a nested `client/package.json` depending on React keeps
  `framework-react` for its files though the root depends on Express alone. An empty record, a
  `frameworkHints` entry, a plugin providing no framework and one providing a framework detection
  never records are unaffected.
  
  A config that writes `frameworks` by hand can lose classifications: a value detection never
  records and no plugin provides (`reactjs`, or the package name `next`) leaves the plugin it was
  meant to name out. `aburi scan` now says so on stderr, naming the value and the plugins the list
  leaves out.
  
  `FrameworkClassifyContext` gains `component` (`FileComponent`: the Component's id, the root of it
  the file lies under, normalised, and its `frameworks`), or `null` for a file no Component holds,
  and `nearestPackage` (`FilePackage`: the nearest `package.json`'s directory and the frameworks its
  dependencies name), or `null`. `VocabRegistry` gains `isHint`. `@aburi/core` exports
  `recordedFrameworks`, `isRuledOut` and `DETECTED_FRAMEWORKS`.
- afa9fa9: Classify the calls on a client another module of the workspace builds. `prisma.user.findMany()` after `import { prisma } from "./lib/db"`, `this.prisma.post.delete(…)` beside `constructor(private prisma: PrismaService)`, `db.insert(users)` after `import { db } from "./db"`, and `api.post.list.useQuery()` after `import { api } from "~/utils/trpc"` now get their effects, through barrels and the `export *` target that exports the name, where the file imports nothing from the library itself. Before, each needed an import of the library in the calling file, so an `import type { User } from "@prisma/client"` added or removed beside the call made its `db.write` appear or vanish. Now the import that binds the call's leading name decides first, so such a type import changes nothing for a name the file imports from the workspace; a receiver no import binds, such as `this.store`, still reads the file's imports as a whole. Where the leading name is declared in a workspace module that uses the library, or only some other module the file imports from does, Prisma and Drizzle classify the call only on a receiver their client vocabulary names or the library's type declares, and tRPC classifies the first and not the second.
  
  `effects-prisma` recognises a client generated to `generated/prisma` (`prisma init`'s default from Prisma 6.6, and Prisma 7's), with or without `/client`, `/edge` or `/browser`, every subpath of `@prisma/client`, and the `@prisma/adapter-*` and `@prisma/extension-*` packages. A client generated elsewhere is named in `pluginOptions["effects-prisma"].clientModules`, matched by its last path segments; an options value of any other shape, or an entry that names no path, fails the plugin's `init`.
  
  A call whose receiver is declared with a class the workspace declares the called member on, such as `this.usersService.create(dto)`, is no longer handed to any effect plugin, whether the module exports the class by its name, as its default or under an export clause's name: it stays in `calls[]`, resolves to `UsersService.create`, and the write that method makes reaches the caller as a propagated effect. Before, a Prisma type imported in the controller made it a `medium` `db.write` and cut the edge to the service. A member inherited from a package class (`PrismaService extends PrismaClient`) is still the library's. A receiver declared with the library's own type is the client whatever it is called, and `high`: Drizzle's `db: NodePgDatabase`, and for Prisma `store: PrismaClient` on `this.store.$transaction(…)` and the raw queries, or a delegate declared as `Prisma.UserDelegate`. `this.store.user.findMany()` calls a delegate no declaration types, and is graded by the name `store` as before.
  
  `ImportEdge` gains `upstream`, which the scan sets on the edges effect plugins are handed: for each name an edge into the workspace binds, the specifiers the module declaring it imports. `ParseResult.imports` is typed `WrittenImportEdge[]`, the edge without the fields the scan sets. `@aburi/plugin-registry/plugin-input` gains `importGate` (`direct`, `bound`, `reached` or `null`), `importBindingOf`, `receiverTypeFromMatchingModule` and `typedReceiverConfidence`.
  
  On the pinned `cal-com` checkout, Prisma effects go from 0 to 2,247 and tRPC effects from 24 to 219, with no call resolution changed. A file whose bodies make calls now has each workspace module it imports from parsed once per extraction thread for its imports, and in that parse for its declarations where it is a barrel, an `export *` target or the module a receiver's class comes from, so a scan with an effect plugin loaded takes longer: `cal-com` from 17.9 s to 22.0 s on four threads, the median of three runs each. A Symbol that gains an effect moves its `logic` fingerprint with no change to its source, so an `aburi diff` against an IR an earlier version wrote reports it as changed; one that scans both sides with this version does not.

### Patch Changes

- Updated dependencies: `@aburi/types@0.10.0`

## 0.8.0

### Minor Changes

- d332a2e: The IR records the grammar each language plugin parses with, in place of `pending@0.0.0`. A lang manifest declares it as `grammarRevision: "<grammar-package>@<MAJOR.MINOR.PATCH>"`, which the manifest schema, the registry and `scan()` hold to that form. A lang manifest that declares none is recorded as `<name>@<version>`, without build metadata. `@aburi/lang-typescript` declares `@vscode/tree-sitter-wasm@<version>`, the package its build copies the `.wasm` grammars from. `@aburi/types` exports `GRAMMAR_REVISION_PATTERN`. A lang manifest's `version` then stands for its grammar, which holds only while it changes with every grammar change, and `scan()` refuses a plugin whose fallback would be off the form. When `aburi diff --base <ir> --head <ir>` finds a plugin recording another grammar revision on each side, its plugin-set warning now adds that every Symbol parsed by that plugin can read as a syntax-only change under the other grammar.
  
  An IR saved by an earlier release records `pending@0.0.0`, so the first `--base <ir> --head <ir>` diff of it against a new one shows that warning. Rescan the stored side, such as a base IR a CI caches, to compare like with like.

### Patch Changes

- 6e1e180: Declare `engines.node` as `>=24`, the Node.js version the documentation already requires, so a package manager can say so on an older Node instead of the package failing at run time.
- Updated dependencies: `@aburi/types@0.9.0`

## 0.7.0

### Minor Changes

- 68b9a7a: `aburi vocab list | effects | extkinds | plugins | who-owns <value>` lists the vocabulary a scan holds the configured plugins to: the core effect ids, and every effect id, extKind, framework name and derivedBy prefix the plugins and `frameworkHints` entries declare, each with the plugin that owns it; `plugins` and `who-owns` also name the config entry that loaded each plugin. It loads and registers the plugins as `aburi scan` does, but scans nothing and calls no plugin's `init`, so it needs no language plugin. `who-owns` answers for each vocabulary a value is in, as the registry resolves it during a scan, and exits 1 when nothing owns it; `--json` writes one JSON object keyed as a manifest's `provides` is. `runVocab` drives it programmatically, and `loadPlugins` now reports the config entry each plugin came from as `listedIn`.
  
  `@aburi/core` exports the core effect vocabulary with a description for each id as `CORE_EFFECTS`, its ids as the `CoreEffectId` union, and `isCoreEffectId` now narrows to it. `@aburi/plugin-registry` exports `isUnderPrefix`, the test a prefix declaration covers a value by, and refuses a manifest whose `version` is not a string, which used to register and print as `undefined`; `aburi scan` and `aburi vocab` exit 3 for it, naming the config entry.
- eefcfb3: A language plugin's `LanguageId` is now its manifest's `languageId`, not a field of the plugin object: `LanguagePlugin.languageId` is removed, and `LangManifest` carries `languageId`. The plugin manifest schema adds it as an optional field that only a `lang` manifest may hold, and `VocabRegistry.register` requires it of every `lang` manifest. The registry refuses a token outside `[a-z][a-z0-9]*`, the reserved `slice`, and a token another registered plugin already declared (`duplicate-id`, naming both). The core refuses, with `scan-plugin-misconfigured`, a language plugin handed to `scan` whose manifest carries no string `languageId` (before any file is parsed) and a Symbol id whose prefix is not the minting plugin's `languageId`. `EffectsManifest` and `FrameworkManifest` no longer admit a `languageId`. `LANGUAGE_ID_PATTERN` and `RESERVED_LANGUAGE_IDS` move to `@aburi/types`, beside `LANGUAGE_ID_GRAMMAR`, the unanchored grammar, and `@aburi/core` no longer exports `RESERVED_LANGUAGE_IDS`.
- 2410226: The shared input guards in `@aburi/plugin-registry/plugin-input` throw `PluginInputError` instead of a bare `Error`. Its `code` says what the language plugin emitted malformed (`unnormalized-callee`, `unnormalized-import-source`, `unnormalized-import-binding`, `unnormalized-namespace-binding`), and `plugin` and `filePath` say where, so a consumer branches on the code without reading the message. The scan keeps the code on the withdrawn file's `extractionFailures` entry. Messages are unchanged.

### Patch Changes

- Updated dependencies: `@aburi/types@0.8.0`

## 0.6.0

### Minor Changes

- 3b3d306: Move the documentation site and the JSON Schemas to `aburi.dev`
  
  The four schemas now identify themselves as `https://aburi.dev/schema/...`, and that is the `$schema` an IR, a diff, an `aburi init` config and every bundled plugin manifest carries. The site, including the schemas under `/schema/`, is served from `https://aburi.dev`.
  
  Nothing written before has to change. Each schema's `$schema` now accepts the `aburi.kage1020.com` URL it carried until now beside the `aburi.dev` one, so an existing `aburi.json`, a plugin manifest naming the former host, and a committed IR all stay valid v1: `aburi diff` and `aburi explain` read such an IR, and a base and head that differ only in which host they name are diffed as one schema version. The former host keeps answering, so an editor resolving an old `$schema` line still finds the schema.
  
  `@aburi/types` exports the URLs Aburi writes — `IR_SCHEMA_URL`, `DIFF_SCHEMA_URL`, `CONFIG_SCHEMA_URL`, `PLUGIN_SCHEMA_URL` — and `isIRSchemaURL`, which accepts every `$schema` the IR schema does. The generated `$schema` types widen to the two values each schema accepts.
  
  An earlier `@aburi/cli` accepts only the former host, so it refuses everything this release writes: the `aburi.json` that `aburi init` writes (or one whose `$schema` line follows the docs) fails with `config-invalid` at exit 2, an IR from `aburi scan` is refused by `aburi diff <files>` and `aburi explain`, and a plugin from this release fails to load. Upgrade the CLI first — including a GitHub Action `version:` pinned to an earlier one — and then the configs and plugins.

### Patch Changes

- Updated dependencies: `@aburi/types@0.7.0`

## 0.5.1

### Patch Changes

- b7a7148: `@aburi/types` exports `ImportBinding`, an `ImportEdge.symbols` entry split into the name the module exports and the local it binds. `@aburi/core`'s `ImportBinding` is now that type, so its fields are read-only, and `ImportBindingHalves` from `@aburi/plugin-registry/plugin-input` is an alias of it.
- ad21560: A JSON file that opens with a UTF-8 byte order mark is now read as it would be without one. PowerShell 5's `Out-File` and `Set-Content` write that mark under `-Encoding utf8`, and Node's `require()`, npm and pnpm read past it, but Aburi handed it to the parser: a `package.json` that opened with one stopped `aburi scan` and `aburi init` with `Failed to parse JSON at <workspace>/package.json`, exit 1, and an `aburi.json` that did stopped `aburi scan` with `Failed to load Aburi config: Config at <path> is not valid JSONC: InvalidSymbol at offset 0 (len 1)`, exit 2. One leading mark is now read past by component detection in a package's `package.json` or `project.json`, and in the root `package.json`, whether detection or the workspace-root walk reads it (`pnpm-workspace.yaml`, `Cargo.toml` and `pyproject.toml` already were); by the config loader in `aburi.json` and `aburi.jsonc`, which reports a repeated key at the column the editor shows; by `parsePluginManifest` and `loadPluginManifest`; and by `aburi diff --base/--head` and `aburi explain --ir` in an IR file. A second mark, or one anywhere but the start, is refused with the same error code as before. A `package.json` or `project.json` detection cannot parse is now reported with the parser's own detail after the path, or, when the file opens with more than one mark, with `it opens with more than one byte order mark (U+FEFF), and only one is read past`, which an editor that hides the marks gives no other way to find. `@aburi/core` exports the `stripUtf8Bom` it reads them with, which is why it is `minor`, and `@aburi/framework-next` now finds a module's `"use client"` through it, with no change in what it finds.

  A repository with such a manifest could not be scanned before, so no stored IR of it changes. The one layout whose output moves is a tree with no `.git` below a `package.json` that declares `workspaces` and opens with a byte order mark: the root walk passed over that manifest, so the workspace root was the inner directory, and it is now the outer one, as it is without the mark. Every Symbol id and component root there gains the path between the two, so an IR scanned before this release, compared with one scanned after, reports those Symbols under new ids. That earlier root was wrong rather than previously correct output, so the other packages stay `patch`, as for the line-terminator fix. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with this release and is unaffected.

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
- Updated dependencies [517eb21]
- Updated dependencies [36fd72f]
- Updated dependencies [635be83]
- Updated dependencies [659f00c]
- Updated dependencies [7830c96]
- Updated dependencies [7830c96]
- Updated dependencies [47f8ef9]
  - @aburi/types@0.6.0

## 0.5.0

### Minor Changes

- 0f168b1: `frameworkHints` works: a hint with an `extKind` no longer stops every command, and every rule is applied

  A hint with an `extKind` stopped `scan`, `diff` and `explain` at startup with exit 1, because the
  loader moves `framework:acme:controller` under `framework:hint:acme` as `config.md` §8.3.1 says,
  and the registry refused that prefix as reserved. A hint without one loaded and changed nothing:
  no code read the rules, so `boundary`, `derivedBy`, `drop` and every `classNamePatterns` rule were
  accepted and ignored. The guide's example now scans to `extKind: "framework:hint:acme:controller"`
  with `boundary: true` on `@AcmeController`, and `framework:hint:acme:handler` on `OrderHandler`.

  - `@aburi/plugin-registry`: `VocabRegistry.registerHint(manifest)` admits a namespace under the
    reserved `framework:hint`, and only there. `register` still refuses it, so a plugin listed in
    `frameworks` cannot claim one, and a hint still cannot claim `framework:hint` itself.
  - `@aburi/config`: `frameworkHintPlugins(config)` builds a framework plugin per entry, and
    `LoadedConfig.syntheticPlugins` now holds those plugins rather than their manifests (read
    `.manifest` for what it held before; `normalizeFrameworkHints` still returns the manifests).
    Decorator rules match the decorator's leaf name, class-name rules match a class's own name
    against a glob (`*`, `?`), and the first `extKind` among the rules that apply wins.
  - `@aburi/types`: `FrameworkPlugin` gains an optional `symbolDropHint`, the route a hint's
    `drop: true` takes into Category B. `@aburi/core` asks every framework plugin for it, whichever
    one classified the Symbol, after the core's shape rules and before the language plugin's. A
    hint drop is recorded as `frameworkHints "acme": @AcmeInternal` or
    `frameworkHints "acme": class *Handler`, and a Symbol with a boundary decorator is kept.
  - `@aburi/cli`: hint plugins run after every plugin in `frameworks`, so a class a configured
    plugin recognizes keeps that plugin's classification. A hint the registry refuses (two entries
    writing the same vendor, or a `derivedBy` prefix a configured plugin owns) is a config error
    (exit 2) naming the entry, rather than a bare registry error on exit 1. The IR's
    `generator.plugins` lists each hint as `hint-<name>`.

- d99dda0: `parsePluginManifest` refuses JSONC that names one key twice in an object, as `manifest-invalid`

  `jsonc-parser` keeps the last of two equal keys and says nothing, so a JSON manifest that wrote
  `"name"` twice registered under the second, and the registry's duplicate checks ran on whichever
  entry survived. `parsePluginManifest` and `loadPluginManifest` now refuse a repeated key at any
  depth, and `__proto__` at all, naming the key, its object and the line, as `aburi.json` already
  did. This guards the published API and third-party plugins that read their own JSON manifest; a
  manifest exported from a TypeScript module, as the first-party plugins' are, never goes through
  JSONC. A schema failure's `cause` is now ajv's `ErrorObject[]`, as in `@aburi/config`.

  The scan is published as `@aburi/plugin-registry/repeated-keys` (`scanKeys`,
  `describeRepeatedKey`, `JSONC_PARSE_OPTIONS`, and the `RepeatedKey` and `KeyScan` types), a
  subpath that does not compile the plugin schema. `@aburi/config` reads it from there. For
  `aburi.json` the `__proto__` message now says the parser assigns the key instead of defining it,
  an object path escapes `~` and `/` as JSON Pointer does, and the `cause` of a key error carries
  `kind`, `owner` (formerly `path`), `offset` and `length` as well.

- c28f20c: Carry the receiver a decorator was written through, and read it against the file's imports

  `@nest.Controller()` and `@tsed.Controller()` were indistinguishable by the time a framework
  plugin saw them. `readDecorator` reduced a qualified decorator to its leaf identifier, so
  `Decorator` said `Controller` and nothing said which module it came from — and
  `readImportedNames` skipped `symbols: "*"` edges outright, so even a recorded
  `namespaceBinding` was never indexed. Both halves had to be wrong for the bug to hold, and
  both were.

  The consequence was the provenance table in `lang-plugin.md` §5.2.2 being out of order in its
  last row. A decorator written through a module object landed in "no edge binds it" and came
  back `high`, while the _named_ import of the same decorator from the same library came back
  `medium`. The file that disclosed more was trusted less.

  `Decorator` now carries `qualifier`: the receiver verbatim, `nest` for `@nest.Controller()`
  and `a.b` for `@a.b.C()`. It is Class B per `ir-schema.md` §1.1 — a bare decorator omits the
  key entirely — so a document written before this change reads exactly as it did, and `raw`
  still quotes the whole written form. `@aburi/framework-nestjs` resolves a qualified decorator
  through the receiver's first segment, which is the only part that can name something in
  scope, and looks that segment up in **both** binding indexes: `import * as nest` binds the
  module object under `namespaceBinding`, `import nest from` binds it as a named symbol, and a
  decorator written through either has disclosed the same thing.

  A qualified decorator deliberately does **not** resolve its _leaf_ through the named-import
  index. The leaf is a property of a module object, not an identifier in the file's scope, so a
  file that imports `Controller` by name from NestJS while writing `@tsed.Controller()` no
  longer reports the second as though it were the first.

  **What changes for a caller**

  - A NestJS Symbol classified from a module object of a competing library now reports
    `confidence: "medium"` where it reported `high`, whether the module was bound by
    `import * as` or by a default import.
  - `SymbolClassification.decoratorBoundaries` is keyed on the decorator as the source **wrote**
    it, receiver included: `nest.Controller`, not `Controller`. The contract always said
    "written name"; before `qualifier` existed the leaf _was_ that name. The leaf alone is not a
    usable key, because two decorators on one Symbol can share it while resolving to different
    vocabulary, and a shared key flags both — putting `boundary: true` on a decorator that was
    never classified, which `drop-b` then reads.
  - `@aburi/framework-nestjs` renames the exported `ImportedNames` to `ImportedBindings`, now an
    interface of two maps rather than one map, and `resolveDecoratorName` takes the decorator
    (`Pick<Decorator, "name" | "qualifier">`) instead of a bare name. Both are in the published
    types.
  - `@aburi/plugin-registry` adds `assertNamespaceBinding`, the namespace-edge counterpart to
    `assertImportBinding`: a `namespaceBinding` that is present but empty is an upstream fault
    rather than an edge to skip.

  Most `api` fingerprints do not move: `canonicalizeDecorators` names the fields it takes and
  `qualifier` is not among them, while `raw` already carried the receiver. The exception is a
  decorator whose classification changes, since `ApiInput` includes `extKind` and
  `decorators[].boundary` — a decorator that used to resolve its leaf through a named import and
  now resolves its receiver can stop matching the vocabulary, and its Symbol's api hash moves
  with it. That movement is the fix working.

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

### Patch Changes

- c7c54eb: Refuse a manifest whose own prefixes nest

  `VocabRegistry.register` compared a manifest's prefixes only with those of plugins already
  registered, never with each other. A manifest declaring `extKindPrefixes: ["fp:pipe",
"fp:pipe:async"]` therefore registered, and the first `findExtKind` under both threw an internal
  invariant violation that named the same plugin twice and blamed `register()` for a check it did not
  make. `register` now refuses such a manifest with `prefix-prefix-overlap`, naming both prefixes and
  the plugin; nesting `derivedByPrefixes` such as `["acme", "acme:route"]` are refused with
  `derivedby-prefix-overlap`. Each list is compared with itself, so the same string in `extKindPrefixes`
  and `derivedByPrefixes`, as every framework plugin writes it, still registers. A prefix written twice
  in one list is refused earlier, by the schema's `uniqueItems`; `register` itself leaves an exact
  repeat alone, since it cannot give a lookup two owners.

- 6b2b2f9: A manifest that declares one effect id or extKind twice is refused, and an unknown `type` is always `manifest-invalid`

  The registry compared a manifest only with the plugins already registered, so an id declared twice
  in one manifest kept whichever came last. A hand-built manifest whose `type` names something on
  `Object.prototype` (`toString`, `constructor`, `__proto__`) was read with the prototype's value as
  its rules: with extKinds it failed with an uncoded `TypeError`, with effects it failed with the
  wrong code (`namespace-type-mismatch`), and with nothing declared it registered. All of these now
  raise the coded errors the other cases already do (`duplicate-id`, `manifest-invalid`), and so does
  a `provides` whose arrays are inherited rather than its own.

- 16429c8: Refuse a malformed `provides` entry with a coded error

  `VocabRegistry.register` checked that each `provides` array existed, but not what the arrays held.
  A manifest built by hand rather than read through `loadPluginManifest` could carry a `null` effect,
  an extKind without an `id`, or a number among the prefixes, and `register` then failed with a bare
  `TypeError` such as `Cannot read properties of null (reading 'id')`. It now throws a
  `RegistryError` with code `manifest-invalid` that names the plugin and the entry, for example
  `Plugin "effects-prisma" provides.effects[1] must be an object (got null).` Each effect needs its
  own string `id` and `description`, each extKind also a string `baseKind`, and the prefix and
  framework arrays hold strings. A manifest whose `name` is not a string, which failed the same way
  once an effects plugin derived its `xPrefix` from it, is refused too. A non-array `provides` field
  now reads `(got null)` rather than `(got object)` when it is `null`.

- Updated dependencies [aedc9fd]
- Updated dependencies [5a9ebda]
- Updated dependencies [0f168b1]
- Updated dependencies [c28f20c]
- Updated dependencies [664e993]
- Updated dependencies [41a75a0]
- Updated dependencies [09fc3b3]
- Updated dependencies [3dd0dd0]
  - @aburi/types@0.5.0

## 0.4.0

### Minor Changes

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
- Updated dependencies [155bed3]
- Updated dependencies [ba9e505]
  - @aburi/types@0.4.0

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

- 6d3d390: Match a decorator on the name it was imported under, and read where it came from

  `framework-nestjs` compared `Decorator.name` against four literal tables. The name a decorator
  is written with is not evidence on its own, and matching it alone got the answer wrong in both
  directions:

  ```ts
  import { Controller as Ctrl, Get as Fetch } from "@nestjs/common";
  @Ctrl("/b")
  export class BController {
    // was extKind: null — the boundary disappeared
    @Fetch("/list") list() {} // was extKind: null
  }
  ```

  ```ts
  import { Controller } from "routing-controllers";
  @Controller("/x")
  export class XController {} // was framework:nestjs:controller, confidence: "high"
  ```

  The first is the reported bug: a renamed import takes the boundary off the class _and_ off
  every route it owns, and nothing in the IR records that anything was missed. The second is the
  same missing evidence pointing the other way — a competing library's decorator claimed as
  NestJS, at full confidence.

  `ImportEdge` already carried what was needed. `symbols` records the recoverable form
  (`"Controller as Ctrl"`) and `source` records the module. The framework plugins could not see
  either: their context was `ExtractionContext`, which has no imports.

  ## Framework plugins now receive the file's import edges

  `FrameworkPlugin.classifySymbol` takes a `FrameworkClassifyContext` — `ExtractionContext` plus
  the file's `ImportEdge[]`, the same list `parseFile` produced. This mirrors what effect plugins
  already get through `ClassifyContext.file.imports`.

  A plugin that has no use for the edges needs no change: declaring the parameter as the supertype
  `ExtractionContext` still satisfies the interface. `framework-express`, `framework-next` and
  `framework-react` do no name matching against a package's vocabulary and are untouched.

  ## Three tiers of evidence

  | What the file's edges say about the written name | Matched against   | Confidence |
  | ------------------------------------------------ | ----------------- | ---------- |
  | imported from `@nestjs/*`                        | the imported name | `high`     |
  | imported from anything else                      | the imported name | `medium`   |
  | named on no edge                                 | the written name  | `high`     |

  The middle row downgrades rather than refuses, and that is the one judgement call here. A NestJS
  monorepo conventionally re-exports `@nestjs/common` through a tsconfig path alias (`@app/common`),
  which is indistinguishable from a foreign npm package without reading `tsconfig.json`. Refusing
  would take the boundary off every controller in such a project — the same loss this change exists
  to prevent, at a larger scale. `medium` is what `ir-schema.md` §5.4 calls an identifier match,
  which is exactly what is left when provenance is unknown.

  **So a `@Controller` from a competing library still classifies as NestJS**, now at `medium`
  rather than `high`. Closing that properly needs tsconfig path resolution, which is filed
  separately.

  The last row is the status quo, and is what a decorator reached through a namespace import
  (`import * as nest from "@nestjs/common"` → `@nest.Controller()`) falls into: the language plugin
  hands over the leaf identifier and `Decorator` carries no qualifier to tie it back to the
  namespace binding. That makes it the one row not ordered by how much the file disclosed — a
  namespace import from a _competing_ library also lands here, and is therefore trusted further
  than the named import of the same decorator would be.

  Two further shapes stay at `high` that the table above does not obviously cover, both because a
  re-export names a symbol without binding it in local scope:

  ```ts
  import { Controller } from "routing-controllers"; // the binding the file actually uses
  export { Controller } from "@nestjs/common"; // binds nothing; re-publishes the name
  @Controller()
  export class C {} // → nestjs:controller, high
  ```

  The duplicate rule prefers the NestJS edge, so a non-binding edge displaces a real one and skips
  the middle tier. And an aliased re-export (`export { X as Y } from './z'`) reaches the plugin as
  `"X"` alone — the language plugin composes `" as "` on imports but not on re-exports — so the name
  the file publishes is not the name that gets indexed. Both are pinned by tests rather than left to
  be rediscovered.

  Duplicate bindings resolve NestJS-over-foreign in either order; every other duplicate (two foreign
  edges, or two NestJS edges disagreeing on the exported name) is settled by write order, which is
  arbitrary rather than reasoned.

  Provenance is tested against the `@nestjs/` scope rather than a package list — `@nestjs/common`,
  `@nestjs/microservices` and `@nestjs/websockets` all supply vocabulary today and the set grows.

  ## What changes in the IR

  A file that renames a NestJS decorator on import gains an `extKind` on the class and on each of
  its routes, and `boundary: true` on the decorators, where it previously had none. A file that
  takes matching vocabulary from a module outside the scope keeps its `extKind` and drops to
  `Symbol.confidence: "medium"`.

  One direction **loses** a classification. Because the match moved to the imported name, a
  decorator whose local name only happens to spell vocabulary no longer counts as it:

  ```ts
  import { Thing as Controller } from "./thing";
  @Controller()
  export class C {} // was framework:nestjs:controller; now null
  ```

  That is the change working — the file states outright that `Controller` here is `Thing` — but it
  is the one case where a Symbol drops its `extKind` and its decorator boundary flags with no source
  change, so it lands as diff noise the same way the gains do.

  The downgrade is a record rather than a signal: nothing downstream reads a Symbol's `confidence`
  today. The diff compares it only on effects, and the Markdown projection's badge renders only on
  effect rows, so a `medium` Symbol is visible in the IR document and nowhere else. That is why the
  tier costs no diff churn, and equally why it cannot yet be acted on. The projection side is a
  pre-existing gap against `ir-schema.md` §5.4 and is tracked separately.

  `derivedBy` now carries the imported name (`framework:nestjs:route:Get` for a `@Fetch()` that was
  `import { Get as Fetch }`), because it is a closed vocabulary that filters and diffs read and a
  rename changes nothing about the route. `Decorator.name` and `.raw` keep the spelling the source
  used, and `decoratorBoundaries` stays keyed on it — that is what the core matches against when it
  folds the classification back onto the Symbol.

  ## Supporting moves

  `splitAliasedImportName` is exported from `@aburi/core`. It parses the `ImportEdge.symbols` wire
  format, which now has two readers — the call-graph resolver and the framework plugins — so it is
  no longer private to the resolver.

  Its unaliased branch now trims, which it did not while it was private to the resolver, so
  `"  Controller  "` resolves where it previously matched nothing.

  `assertImportEdgeSource` is exported from `@aburi/plugin-registry/plugin-input`, factored out of
  `hasMatchingImport` so a plugin that walks the edge list itself rejects an empty module specifier
  the same way and with the same message. `assertImportBinding` joins it for the other field of the
  same edge: a `symbols` entry with an empty half (`" as Y"`, `"X as "`) names nothing, and a
  consumer that looked it up in a vocabulary table would miss every entry and drop the
  classification silently — with a decorator, taking the owning class's `extKind` with it.

  `Decorator.name` is now NFC-normalized alongside the other strings this boundary collapses
  (`scan/pipeline.ts`). `ImportEdge.symbols` was already normalized, so leaving the decorator alone
  left the two halves of the new comparison in different spellings, and an alias silently failed to
  resolve on a file that spells its identifiers decomposed. `Decorator.raw` is untouched — it is a
  quotation of source.

  `FrameworkClassifyContext.imports` is `readonly`. The pipeline hands over the live array, not a
  copy: it is the same instance reported as the file's imports and read by call resolution, so a
  plugin that sorted or spliced it would rewrite the IR from inside a classifier. `framework-nestjs`
  memoizes its name index on that array's identity, which makes the index per file rather than per
  decorated Symbol — the difference between linear and (declarations × import entries) on a large
  controller.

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
- Updated dependencies [c913783]
- Updated dependencies [f56e21b]
  - @aburi/types@0.2.0

## 0.1.0

### Minor Changes

- a8882f0: Introduce the `@aburi/plugin-registry` package. Validates plugin manifests via ajv against `aburi.plugin.v1.json`, then registers their owned extKind / effect id / framework / derivedBy namespaces while enforcing reserved-namespace exclusivity (`core` / `aburi` / `_` / `framework:hint`), xPrefix derivation and consistency, type-namespace ownership, prefix-id shadowing, and prefix-prefix overlap in both directions. Surfaces `VocabRegistry`, `RegistryError`, `loadPluginManifest`, `parsePluginManifest`, and the `RESERVED_NAMESPACES` / `TYPE_NAMESPACE_RULES` constants.

  `@aburi/types` patch: `EffectVocab.description` and `ExtKindVocab.{baseKind, description}` are now nullable to model registry resolution through prefix ownership (`findEffect` / `findExtKind` return non-null for prefix-owned ids that the plugin did not enumerate individually).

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

- 0445f93: Introduce the `@aburi/config` package. Parses `aburi.json` / `aburi.jsonc` (JSONC with comments and trailing commas) through `jsonc-parser`, validates against `aburi.config.v1.json` via ajv strict mode, and surfaces typed errors with parse offsets / filesystem errno embedded in the message. Normalizes `frameworkHints[]` into synthesized framework-type `PluginManifest` entries by auto-inserting `hint:` as the second segment of each `extKind` value, deriving `extKindPrefixes` / `derivedByPrefixes` ownership from the resulting values, and rejecting user-written `framework:hint:*` extKinds. Adds workspace-walking config discovery (`aburi.jsonc` preferred over `aburi.json`, returns `null` when no ancestor has a config so the consumer can fall back to autodetect). Public API: `loadConfig`, `parseConfig`, `readConfigFile`, `findConfig`, `normalizeFrameworkHints`, `ConfigError`, plus `LoadedConfig` / `FindConfigOptions` / `ConfigErrorCode` types.

  `@aburi/plugin-registry` patch: `loadPluginManifest` now extracts the filesystem errno from Node `SystemError` instances (which inherit from `Error` and were previously rejected by the plain-object guard), so failure messages include `ENOENT` / `EACCES` / `EISDIR` instead of falling back to `unknown`.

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
