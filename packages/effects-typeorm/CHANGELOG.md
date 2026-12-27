# @aburi/effects-typeorm

## 0.2.0

### Minor Changes

- a1e7a4d: `@aburi/effects-sql` reads the SQL a program hands to a database driver with no ORM between, by its first keyword: `pg`, Neon's driver, `mysql2` and `mysql`, `postgres`, `better-sqlite3`, `sqlite3`, `sqlite` and `node:sqlite`. `@aburi/effects-mongodb` reads the MongoDB driver's own calls. Both give `db.read`, `db.write`, `db.transaction` and `db.migration` with the conditions a query names, so a `DELETE` that loses its `WHERE` is a logic change. `aburi init` lists each for a workspace that depends on one of those packages.
  
  Raw SQL a `const` of the same file holds is read as the SQL it holds, so `prisma.$queryRawUnsafe(text)`, `db.execute(text)`, `CompiledQuery.raw(text)` and `repository.query(text)` beside `const text = "SELECT …"` name their effect where they were declined.
  
  An effects plugin is told what the call that made a receiver was itself made on, and the call a receiver is the awaited result of (`receiverAwaitedCall`): `const client = await pool.connect()`. `@aburi/plugin-registry/library-calls` reads both, through the new `libraryReceiverOf`, `libraryCalleeOf` and `receiverMaker`. With them `@aburi/effects-node` reads a file handle beside `const file = await open(path)`. A callee that is an awaited result has its call too (`calleeAwaitedCall`), and `inAwait` is set on an element of the array an awaited `Promise.all` is handed.
  
  What a module exports is followed through a class it constructs in place, `export const store = new MongoClient(url).db("app")`, and through a method that gives back what it is called on: `new Pool().on("error", log)`, `ds.setOptions(options)` of TypeORM, `conn.asPromise()` of Mongoose.
- 54e607d: A query that loses a condition is a logic change. `prisma.order.deleteMany({ where: { id, userId } })` turned into `deleteMany({ where: { id } })`, a dropped `.where(…)` of Drizzle or Kysely, a secret column a `select` now reads and a request that lost its `Authorization` header were each reported as Syntax-only, which `--fail-on logic-changed` passes. An effect now carries what its call asks for in `clauses`, by name and never by value: the key paths of its options (`where.userId`), the methods chained on it, the keywords of a raw statement, `*` for each spread, built condition or fragment the call does not spell. The `logic` fingerprint reads them, and the report writes the ones that went and came: `- effect db.write prisma.order.deleteMany (…, where.userId)`.
  
  A raw query whose SQL the call spells is classified by its first keyword, for **effects-prisma** (`` prisma.$queryRaw`…` ``, `$executeRawUnsafe("…")`, `Prisma.sql`), **effects-drizzle** (`` db.execute(sql`…`) ``) and **effects-typeorm** (`repository.query("…")`), as **effects-kysely** did. One the call does not spell is still declined, and `diff.json` lists the new ones in `declinedCalls`, the report under `Calls left unclassified`.
  
  Compared with a stored IR, each such call reports its effect modified, or a raw query's added, once. `CallCandidate` gains `outlineArgs` and `textCallArgs`, optional and set by lang-typescript. **effects-kysely** no longer exports `statementEffectOf` and `StatementEffect`: `readStatement` of `@aburi/plugin-registry/statements` reads a statement, with its clauses.

### Patch Changes

- Updated dependencies: `@aburi/plugin-registry@0.12.0`, `@aburi/types@0.13.0`

## 0.1.1

### Patch Changes

- 353b1ff: Every first-party plugin's manifest now carries the version of the package it ships in, where each said `0.0.0`. The IR's `generator.plugins[]`, `aburi vocab` and `aburi doctor` name the release that ran, and `aburi diff --base <ir> --head <ir>` warns when the two sides loaded different releases of a plugin, whose changed classification otherwise read as edits. A stored extraction cache is filled again once, since its entries are checked against the manifests.
  
  `defineEffectsManifest` of `@aburi/plugin-registry/plugin-input` takes the plugin's version as a required third argument, and `EffectsPluginManifest["version"]` is a `string`. A call without it is refused when the plugin loads.
- Updated dependencies: `@aburi/plugin-registry@0.11.0`, `@aburi/types@0.12.0`

## 0.1.0

### Minor Changes

- 26f1db3: New package `@aburi/effects-typeorm` classifies what TypeORM 0.2, 0.3 and 1.0 send to the database: a repository's and an entity manager's reads (`find*`, `count*`, `exists*`, `sum`, …) as `db.read` and writes (`save`, `insert`, `update`, `upsert`, `delete`, `remove`, `softDelete`, `restore`, `increment`, …) as `db.write`, `transaction` on a data source or a manager and a query runner's `startTransaction` as `db.transaction`, a query builder's `getMany` / `getOne` / `getCount` / … as `db.read` and the `execute` of an `insert()` / `update()` / `delete()` chain as `db.write`, a migration's schema changes through a query runner (`createTable`, `addColumn`, …) and a data source's `runMigrations` / `synchronize` as `db.migration`, and an Active Record entity's `save` / `remove`. A receiver is placed by its declared type (`@InjectRepository(User) private users: Repository<User>`), by a repository class of the workspace's own that extends one, by the call it is the result of (`dataSource.getRepository(User)`, `createQueryRunner()`, a `createQueryBuilder(…)` chain, and 0.2's `getConnection()`, `getRepository(User)` and `getManager()` with the chains written on them), by what an imported name holds, and otherwise by the names TypeORM's documentation gives it (`usersRepository`, `manager`, `em`, `dataSource`, `queryRunner`, `qb`) where the file reaches TypeORM, a builder so named read through its own calls (`qb.update().set(…).execute()`). Raw `query(sql)` is declined. `aburi init` now writes `effects-typeorm` for a workspace that depends on `typeorm` or `@nestjs/typeorm`.
  
  The calls an effect plugin is handed now carry `inheritedFrom` where the receiver is declared with a workspace class that inherits the member called from a package's class: the package class, as a `PackageReference`, read off the `extends` chain the scan already follows to tell a class's own methods from the library's.
  
  `@aburi/effects-prisma` and `@aburi/effects-drizzle` leave alone a receiver declared with a TypeORM class, or a workspace class inheriting the member from one, and, in a file that reaches TypeORM, a receiver no type is declared for that is named as TypeORM names its own (`this.usersRepository.update(…)`, `this.dataSource.manager.delete(…)`), so which plugin claims such a call no longer depends on the order `effects` lists them in. A receiver declared with their own type, and every name in a file that reaches no TypeORM, stay theirs. The three plugins read these rules from `@aburi/plugin-registry/plugin-input`, which adds `declaredByTypeorm`, `namedForTypeorm`, `typeormReceiverNamed`, `typeormRoleNamed`, `isTypeormModule` and `TYPEORM_MODULES_LIST`, and takes over `namesPrismaClient` and `PRISMA_CLIENT_WORDS` from `@aburi/effects-prisma`, which still exports them.

### Patch Changes

- 1f83bd6: New package `@aburi/effects-mongoose` classifies what Mongoose 6 to 9 sends to MongoDB as `db.read`, `db.write`, `db.transaction` and `db.migration`: a model's queries, writes and index syncs, a query changed to another operation along its chain, a document's `save`, `deleteOne` and `updateOne`, a connection's `transaction` and a session's `withTransaction`. A receiver is placed by the type it is declared with (`Model<Cat>` injected by `@nestjs/mongoose`, `HydratedDocument`, `Connection`, `ClientSession`, Typegoose's `ReturnModelType` and `DocumentType`), the module (`mongoose.connection`, `mongoose.models.Cat`), the call that made it (`mongoose.model("Cat")`, `mongoose.createConnection(uri)`, Typegoose's `getModelForClass(User)`), or what a name imported from a workspace module holds (`export const User = mongoose.model("User", schema)`), and an instance by the model it is constructed from (`new User(input)`), whether that model is imported or made in the same file. Failing those, a receiver is placed at `medium` by a name that says what it is: `catModel`, `session` or `doc` in a file that imports Mongoose, or imported from a module that does, and `createdCat` beside an import of `Cat` from a module that imports Mongoose. A query changed to another operation further down its chain (`User.find(filter).countDocuments()`) is classified at that operation alone. `aburi init` now writes it for a workspace that depends on `mongoose`, `@nestjs/mongoose` or `@typegoose/typegoose`.
  
  The scan now sets `ImportEdge.values` for the name a call's receiver is declared with (`CallCandidate.receiverType`), so `user.save()` beside `const user = new User(input)` sees what the module `User` is imported from holds in it. A receiver declared with a variable of the file's own gets what that variable holds as `CallCandidate.receiverTypeValue`, which the scan writes and a language plugin's own is dropped from.
  
  `@aburi/lang-typescript` sets `CallCandidate.chainedCalls`, the members called in place on what a call gives back, one after another down its chain, read through parentheses, type assertions, non-null assertions and optional calls.
  
  `@aburi/plugin-registry/plugin-input` exports `importBindingsOf`, the names a named or default import binds beside the names its module exports them under, which gives nothing for a dynamic import, and `DatabaseEffect`, `DatabaseMethod` and `databaseDerivedBy`, which `@aburi/effects-typeorm` and `@aburi/effects-mongoose` now share for their method tables and their `derivedBy` tags.
- 529253b: `@aburi/plugin-registry/plugin-input` exports `exportedNamesOf`, which reads a package path past CommonJS's module object (`["default", "Queue"]` as `["Queue"]`), and `headMayBeImported`, which tells whether a call's leading name can be one an import binds. `effects-axios` and `effects-typeorm` read their receivers through them, as they did before.
- Updated dependencies: `@aburi/plugin-registry@0.10.0`, `@aburi/types@0.11.0`
