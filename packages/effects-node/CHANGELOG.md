# @aburi/effects-node

## 0.1.0

### Minor Changes

- a1e7a4d: `@aburi/effects-sql` reads the SQL a program hands to a database driver with no ORM between, by its first keyword: `pg`, Neon's driver, `mysql2` and `mysql`, `postgres`, `better-sqlite3`, `sqlite3`, `sqlite` and `node:sqlite`. `@aburi/effects-mongodb` reads the MongoDB driver's own calls. Both give `db.read`, `db.write`, `db.transaction` and `db.migration` with the conditions a query names, so a `DELETE` that loses its `WHERE` is a logic change. `aburi init` lists each for a workspace that depends on one of those packages.
  
  Raw SQL a `const` of the same file holds is read as the SQL it holds, so `prisma.$queryRawUnsafe(text)`, `db.execute(text)`, `CompiledQuery.raw(text)` and `repository.query(text)` beside `const text = "SELECT …"` name their effect where they were declined.
  
  An effects plugin is told what the call that made a receiver was itself made on, and the call a receiver is the awaited result of (`receiverAwaitedCall`): `const client = await pool.connect()`. `@aburi/plugin-registry/library-calls` reads both, through the new `libraryReceiverOf`, `libraryCalleeOf` and `receiverMaker`. With them `@aburi/effects-node` reads a file handle beside `const file = await open(path)`. A callee that is an awaited result has its call too (`calleeAwaitedCall`), and `inAwait` is set on an element of the array an awaited `Promise.all` is handed.
  
  What a module exports is followed through a class it constructs in place, `export const store = new MongoClient(url).db("app")`, and through a method that gives back what it is called on: `new Pool().on("error", log)`, `ds.setOptions(options)` of TypeORM, `conn.asPromise()` of Mongoose.
- d032b6a: `@aburi/effects-node` reads what a program asks of Node.js itself: files (`fs.read`, `fs.write`), child processes (`process.spawn`), `process.env` and `import.meta.env` (`env.read`, `env.write`), `process.exit` and signals, `node:http` and `node:https`, timers, the clock, random values and WebSockets, also through `fs-extra`, `execa`, `zx`, `cross-spawn`, `dotenv` and `ws`. `aburi init` lists it for a workspace that runs on Node.js. Until now no plugin emitted these ids, so writing a file or running a shell command was an unnamed call in the report, and reading `process.env` was not in it.
  
  `process.spawn`, "Child process started", is a new id of the core vocabulary.
  
  A request made through `http.request` or an options object with a numeric `port` names it: `@aburi/lang-typescript` gives a plugin an object literal's numbers beside its strings.
  
  An effects plugin can now classify a member of the platform that is read or assigned rather than called, through an optional `classifyAccess`. `@aburi/lang-typescript` lists them (`process.env.PORT`, `const { PORT } = process.env`, `delete process.env.PORT`), and `suppress` and `keep` name one as they name a call.

### Patch Changes

- Updated dependencies: `@aburi/plugin-registry@0.12.0`, `@aburi/types@0.13.0`
