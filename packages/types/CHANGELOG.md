# @aburi/types

## 0.13.0

### Minor Changes

- 3924b40: A function handed to another call by its name is a call of the function that hands it over. `xs.map(save)`, `useQuery({ queryFn: load })`, `<form action={createInvoice}>`, `Depends(get_db)`, `mux.HandleFunc("/a", s.list)` and `.map(User::new)` left no trace, while the same code written with an arrow, `xs.map((x) => save(x))`, reached `save` and its effects: rewriting one as the other reported a lost database write, and a write added behind a callback was in no caller. Such a reference is now an entry of `calls[]` with `passed: true`, where the name resolves to a function or a method the workspace declares, or to a variable that holds one (`const submit = action(async (form) => { … })`, `const later = debounce(save)`), and the function's effects propagate through it. Pages write it `passed by reference`. The two spellings compare as one call, so the rewrite reports no change in logic, and `config.suppress`, `config.keep` and a plugin's `dropCallees` apply to the name as they do to the call.
  
  Compared with an IR stored by an earlier release, a symbol that hands a function over gains these calls once, and with them the effects behind them.
  
  `BodyExtraction` of a language plugin takes an optional `passed`, the names a body hands to its calls, each with an optional `wrapped`, and an accessor's `derivedBy` holds `ACCESSOR_DERIVED_BY`, which Python's properties now carry. `@abstractproperty`, `@classproperty`, `@declared_attr` and `@hybrid_property` make a Python property as `@property` does.
- eb88990: What Rust's `?` and Go's `defer` and `go` decide is a logic change.
  
  - `?` returns early with the error, so it is a `propagate` rule, named by the calls it is written on: `load(…)?`, `self.repo.find(…).await?`. A `?` replaced with `.unwrap_or_default()` moved no rule.
  - `defer s.mu.Unlock()` is a `defer` rule and `go audit(event)` a `spawn` rule. All three rule types are new to the IR. A lock no longer held to the end of a function, or a call no longer waited for, was an edit of nothing the report names.
  - `assert_eq!(total, 0)` reads `total == 0` and `assert_ne!(a, b)` reads `a != b`, where both read as their two operands with a comma between, so one turned into the other changed nothing.
  
  A rename those rules read is no logic change of the callers. The report files `self.load(id)?` made `self.load_user(id)?` under Rename-only changes where `load` was renamed, as it does `this.load(id)` in TypeScript, and so a field (`self.db.find(id)?`, `defer s.mu.Unlock()`) and a Go method's receiver (`s` made `st`). In every language a renamed method or function is now read wherever a rule calls it as a member: `repo.find(id)`, `Repo::open(path)?`, `utils.count()`. A signature records the name a Rust or Go method reads its receiver by as `receiverName`, which no fingerprint reads.
  
  The `logic` fingerprint of a Rust or Go body that holds one moves once.
- 4f5cd5f: A file the parser could not read all of is named in the IR and in the diff. Code under a syntax error is in no Symbol, so a change there moved nothing, and only a line on stderr said that a file had errors. The IR now lists each such file in `stats.partlyReadFiles`, with how many errors it holds, the line of the first and a hash of its text, and `workspace.md` lists them under **Files read in part**. `diff.json` names in `partlyRead` those that are not known to be the same in both revisions, and the report lists them under **🧩 Partly read** with the line the reading first broke at, or why a side skipped the file. A file with errors that a change does not touch, or only moves, is left out.
  
  `aburi diff` names those files in its warning about parse errors, `--base` / `--head` included, where it used to count them and could say nothing of two stored IRs. Against an IR stored before this release `partlyRead` is empty, and the warning says which files it could not compare.
- 8473d52: `aburi init` no longer writes a config its own scan warns about. It recorded `fastapi`, `gin` or `axum` for a project in another language, and `aburi scan` then said that the value names nothing. A language plugin's workspace detector now lists the frameworks it can record in its manifest (`provides.workspaceDetectors[].frameworks`), and those count as known.
  
  A Python project whose `pyproject.toml` is at the root of the workspace is now detected like one below it: its Component is named by `project.name` and records the project's frameworks. It used to be named after the directory and record none, so the ids of its Component change once. What a `pyproject.toml` declares does not keep a framework plugin from the TypeScript files beside it: a server that imports Express is read as one whether or not the project also names `fastapi`.
- 8473d52: `aburi diff --fail-on` takes clauses for what a change does to the database, to a route's guards and to the callers of an endpoint:
  
  - `effect-added` and `effect-removed` count the Symbols that gained or lost an effect, and `effect-added:db.write` those of one kind. A client renamed, or a write wrapped in a transaction, is no new effect.
  - `middleware-removed` counts the routes left without a middleware that ran ahead of them: a guard deleted from a route, an `app.use` or a Fastify hook deleted or narrowed, or a guarded endpoint registered again without its guard. A guard moved between a route, its router and its mount is still there.
  - `route-removed` counts the endpoints nothing serves any more, those under a router whose mount path changed included, and `route-changed` the Symbols that answer another endpoint than before. A line on stderr names a framework whose routes no scan records a path for.
  
  The line a tripped clause prints says what was gained, lost or moved.
  
  The gate can be written in the config, as `diff.failOn` and `diff.failOnScope`, and applies wherever `aburi diff` runs without `--fail-on` and `--fail-on-scope`, in the GitHub Action and the MCP server too. A diff of two refs reads it from the base revision, with the `testFiles` it goes by, so a pull request is not judged by a gate it edits; one that edits what the scans read is warned about. `aburi doctor` checks it.
- eb88990: A method that takes the value it is called on another way is an API change. Rust's `&self` turned into `&mut self` or `self`, and Go's `(s Store)` turned into `(s *Store)`, refuse callers that compiled before, and were reported as an edit outside the API. A signature now records its `receiver`: Rust's `self` as written, and `pointer` or `value` for Go. The api fingerprint reads it, the diff says `receiverChanged`, and the entry shows `- receiver   &self` / `+ receiver   &mut self`.
  
  The `api` fingerprint of every Rust and Go method moves once, so a diff against an IR stored before this release lists them under API changes. TypeScript and Python fingerprints stay as they are.
- 4cc584c: `diff.md` says what an edit outside the API, rules, effects and middleware did. Such an edit was listed under **Syntax-only changes** by its name alone, in a fold at the bottom of the report, so a `requireUser()` taken out of a body or a `deleteMany({ where: { id } })` turned into `deleteMany({})` read as a reformat, which moves no fingerprint and was never there. The section is now **📝 Other code changes**, above Dependency changes:
  
  - a symbol that gained or lost a call, or whose call resolves elsewhere, has an entry outside the fold, with its callers and entry points, and a row in the Overview
  - the others keep to the fold, each with the lines of source that differ (`- source …  base L3` / `+ source …  L2`, twelve at most), or, for a class whose methods have entries of their own, a word that nothing else changed
  - a symbol whose logic changed only by a rename is listed here instead of under Rename-only changes when it gained or lost a call besides, or when its source shows another edit
  - under `--max-bytes` the fold gives way first, and an entry cut to its name still says which calls went and came
  
  An API, logic or type change whose entry said `syntax fingerprint changed; no field-level detail was recorded` shows those lines too, and so do its annotation, the graph view and the hover of `aburi serve`. The Slice View, and the comment beside a call to such a symbol, read `other code changed` where they read `syntax only`.
  
  The lines come from the two revisions, so `aburi diff --base <ir.json> --head <ir.json>` and `aburi watch` show the calls and the names. `projectDiff`, `projectDiffAnnotations`, `projectSymbolChanges` and `projectGraph` take the lines as `changedSource`, which `changedSourceReader` of `@aburi/diff` makes from the two texts of each file.
  
  In `diff.json`, a call through a renamed parameter or class field (`repo.save()` that became `store.save()`) is no longer in `delta.calls` as one call lost and one gained, as a call to a renamed function already was not.
  
  `--fail-on logic-changed` still does not count these changes.
- 95b4537: A request sent through Nuxt's functions or a typed client is a `network.http` effect, with its method and URL, and is joined to the route that serves it. `effects-fetch` reads `ofetch`, the `$fetch`, `useFetch` and `useLazyFetch` a Nuxt or Nitro package has as globals, a Nitro event's `$fetch`, a Hono client's `client.users[":id"].$get()` (and its `$ws()`, a `network.ws`), an `openapi-fetch` client's `client.GET("/users/{id}")` and a client `oazapfts` generates. Each of these stayed in `calls[]`, so a page and the route it calls were unrelated to a diff.
  
  Other generators, and hand-written wrappers, send their requests through a function of the workspace. `pluginOptions["effects-fetch"].requestFunctions` names it, a method of a workspace class included, and says where a call spells the URL and the method, and each call is then read as the request it makes.
  
  What a class field is made with is read as what a `const` is: `this.http.get("/users")` beside `private http = axios.create({ baseURL: "/api" })` is a request, as `this.redis.get(key)` beside `private redis = createClient()` is a read, and `this.repo.save(user)` beside `private repo = makeRepo()` resolves to the method of the class `makeRepo` gives back.
  
  The `baseURL` an axios instance is made with is part of its requests' URL: `api.get("/users")` beside `axios.create({ baseURL: "/api" })` asks for `/api/users`, and one whose base the source does not spell, or that is known by its type alone, for `*/users`. A stored IR has such a request without its base, so the first diff against one reports it as modified. An option written past a spread is read in both plugins: `{ ...init, method: "DELETE" }` is a `DELETE`.
  
  A plugin finds what a call that made a value was handed in the new `args` of `receiverCall`, `receiverRootCall`, `calleeCall` and `ImportedValue`, object literals with a spread, wrapped options and functions that give back a text in new fields of `CallCandidate`, and the frameworks a file's evidence records in `ClassifyContext.frameworks`. An effects plugin that sets `readsWorkspaceMethods` is asked about calls of the workspace's own methods, for its options to name one. `@aburi/plugin-registry/requests` reads a request's options and joins its base. `aburi init` lists `effects-fetch` for a workspace that depends on `ofetch`, `hono`, `openapi-fetch` or `oazapfts`.
- db075e8: **framework-gin** and **framework-axum** are new: they read the routes, the middleware and the handlers of a Go or a Rust service, which until now were plain functions. Each route is declared at the URL it is served at, through `Group` and the functions a group is handed to, or through `nest`, `merge` and the functions that give a router, in whichever file they are written, so a `fetch("/api/users/42")` in a TypeScript front end gets an edge to the handler that answers it. The function that registers a route names what runs ahead of it, in the order a request meets it: gin's middleware as each group had it by then, axum's layers from the outermost in. Taking one out, or moving a route past it, is a logic change of that function. An axum handler names the workspace's own extractors it asks for, so taking `user: AuthUser` out of one is a logic change too, and what the extractor reads from the database reaches the handler.
  
  `aburi init` writes the two for a module that requires gin and a package that depends on axum, and the report names a Slice of such a handler by its method and path. `aburi diff --fail-on middleware-removed` reads what guarded one: what a gin engine or group uses, what a gin route is handed ahead of its handler, and an axum router's layers.
  
  **types** and **core**: a call a framework plugin adds, a route's `handler` and a mount can be a member of a value the Symbol holds (`users.List` beside `users := NewUsers()`), which `receiverType` or `receiverCall` says the type or the origin of. A handler, a middleware or a mount that is a member of what another module exports (`ctl.Users.List`, `app.get("/users", controllers.users.list)`) now reaches the method of the class that value is of, as a call through it does, so its effects reach the route.
  
  **lang-go** and **lang-rust** share what they read off a syntax tree with the two plugins. What a scan records of a file is unchanged, and a Rust file with a very long chain of calls is read in time that grows with the chain, not with its square.
- 66c4092: **framework-fastapi**, **framework-flask** and **framework-django** are new: they read the routes, views and guards of a Python service, which until now were plain functions and classes. Each route is declared at the URL it is served at, through `include_router`, `register_blueprint`, `include(…)` and `router.register(…)` in whichever file they are written, so a `fetch("/api/users/42")` in a TypeScript front end gets an edge to the `read_user` that answers it. What runs ahead of a route is in its `middleware`: FastAPI's `Depends(…)`, the decorators beneath `@app.route`, Django's decorators and mixins, and REST framework's `permission_classes`. Taking one out is a logic change of the route, and an effect one of them has reaches every route it guards.
  
  `aburi init` writes the three for a project whose `pyproject.toml` depends on their framework, and says to install `@aburi/lang-python` where that is what would tell. The report names a Slice of such a route by its method and path (`GET /api/users/{user_id}`). `aburi diff --fail-on middleware-removed` reads what guarded one: a dependency of its parameters, its router or its `include_router`, a Flask hook, the guard a Django pattern wraps its view in, and an entry of `MIDDLEWARE`.
  
  **lang-python** gives a repository whose root `pyproject.toml` declares a project one Component named by it and recording its frameworks, where it was named by the directory and recorded none. A class a framework plugin classified is kept though its body holds attributes alone, as a viewset's does.
  
  **types** and **core**: a route declaration can name the `handler` that answers it where the Symbol only registers it, a scope the `prefix` its own routes are under, and a mount that its path `replacesPrefix`; an empty `at` is a scope served only where a mount reaches it, and a mount's `module` may be one the file imports nowhere. A call a framework plugin adds that the body makes on the same line is recorded once. `oncePerModule` takes the type of the context its reader asks for.
- eb88990: A Rust test written in the file it tests is test code. Only a file's path said so, and Rust writes its unit tests under `#[cfg(test)]` beside the code, so every test added or edited was in the report's main sections, `--fail-on-scope non-test` counted it, and a call through a trait could resolve to the tests' fake.
  
  A Symbol of a `#[test]` function (`#[tokio::test]`, `#[rstest]`, `#[bench]` and the like), or of an item under `#[cfg(test)]`, now carries `testCode: true` in the IR, and everything that reads `inTestFile` reads it the same way. `isTestCode` of `@aburi/types` asks for either. A language plugin sets it as `testCode` on the candidate. The default `testFiles` list gains `**/tests.rs`, the file `mod tests;` names.
  
  The report's section is headed `🧪 Test code` instead of `🧪 Test files`, the Summary line ends `· N in test code`, and a tripped gate says `outside test code`. A script that matches the old words needs the new ones.
- 569a3b3: Three plugins read a query builder, an ORM and the message brokers whose calls were names with no effect: `@aburi/effects-knex` (a statement as one effect however many calls build it, raw SQL, transactions, schema changes, migrations and seeds), `@aburi/effects-sequelize` (models, instances and their associations, `query`, `transaction`, `sync` and a migration's `queryInterface`, through `sequelize-typescript` and `@nestjs/sequelize` too) and `@aburi/effects-messaging` (KafkaJS, `@confluentinc/kafka-javascript`, `amqplib` and `amqp-connection-manager`). Each records the keys a call is handed, so an update that loses a condition and a consumer that no longer acknowledges what it takes are logic changes. `aburi init` lists each for a workspace that depends on one of those packages.
  
  An effects plugin is told what each call of a chain is handed at the chain's first call (`chainedArgs`), the package class a workspace class extends for a call on the class itself (`inheritedFrom` for `User.findAll()` beside `class User extends Model`), and what a name holds when the call that gives it is made on what a third module holds (`ImportEdge.values`). It is told as well whether a function encloses a call (`inFunction`), whether an `await` waits on the end of its chain (`chainInAwait`), what the call that made a receiver is itself a call of (`calleeType`, `calleeCall` and `calleeAwaitedCall` of a `CallSiteRef`), what an imported name holds when calling a value of the workspace's gave it (`ImportEdge.results`), and which workspace classes in reach have an instance method of the name called (`methodOf`). A call of a static method a workspace class declares or inherits is marked `workspaceMember`, and one of a method only its instances have no longer is. Marked too are calls of a function a CommonJS module assigns to its exports, of one an object literal holds by its name (`export const billing = { charge }`) and of a class's static field.
  
  A call made on a choice between two values, `(trx ?? db)("users")` or `conn("users")` beside `const conn = trx ?? db`, is put to the effects plugins on each side of the choice in turn, so a function that joins a transaction it may be handed keeps its effects, whatever the library. A language plugin says what each side is in `CallCandidate.choices`, what an object literal gives its members in `SymbolCandidate.valueMembers`, and what a class gives itself in `staticMembers`.
  
  What is made on a module `require` loads is read as on one `import` brings in: `connection` beside `const mongoose = require("mongoose")` and `const connection = mongoose.createConnection(uri)` is Mongoose's by what makes it, no longer by its name alone.
  
  A model of `@aburi/plugin-registry/library-calls` may say what a class's instances are (`instances`), what calling one of the library's objects gives (`results`) and which members are called as the library's own functions (`calledMember`). `readStatementMember` of `@aburi/plugin-registry/statements` reads the raw SQL an object argument holds, and `namesInstanceOf` of `@aburi/plugin-registry/plugin-input` tells a name for an instance of a library (`readKnex`, `knexClient`) from one that only mentions it (`knexLogger`).
- 1825781: A check edited where it has a name is a logic change. `const canEdit = isOwner(user) && !order.locked` losing its `!order.locked` left `if (!canEdit)` as it was, so the report filed it under Other code changes, which `--fail-on logic-changed` passes. A guard, a branch, a loop or a `switch` now carries in `given` what the names in its condition were given by a `const` of the body, or in Rust by a `let` without `mut`, through at most one more name. The `logic` fingerprint reads it, and the report writes it: `- guard !canEdit given canEdit = isOwner(user) && !order.locked`.
  
  A schema is read check by check. A field dropped from a `z.object({ … })`, a `.strict()` removed or a `.min(8)` made `.min(1)` moved no axis but `syntax`, since a constant whose value is a call had no `value` rule. A module-level constant now states one for each chain of a schema and one for each field, for Zod, Valibot, Yup, Joi, Superstruct, TypeBox, ArkType, io-ts, Runtypes, the schemas of Drizzle's packages, `@hono/zod-openapi` and `astro/zod`, wherever in the value the schema is written: a tRPC procedure's `input`, `createEnv`'s `server`. A schema too long for one rule is stated call by call and entry by entry, so a check at the end of a long chain is read as the first one is: `password: ….regex(/[0-9]/, "Needs a digit")`.
  
  A `throw` states what it throws with: `throw new HttpError(403, "locked")` is `HttpError(403, "locked")`, not `HttpError` alone, so a status or a message edited is a logic change. `signature.throws` still names the class.
  
  A name a CommonJS module takes from one it loads, `const { a } = require("./m")`, is no Symbol of its own unless the module exports it, as an `import` is none: adding one to the list reported every other name of the statement as edited. The same holds for any names one statement declares, `const { a, b } = useStore()`: one added is one added Symbol. A barrel that writes `module.exports = { a }` re-exports what it requires, so a call through it reaches the declaration.
  
  `ImportEdge` gains `loaded`, optional and set by lang-typescript: such a declaration's edge binds what loading the module gives, so a call of a member the module does not declare is still searched for in the rest of the component and the workspace.
  
  Compared with a stored IR, each such condition, schema and `throw` reports its Symbol's logic modified once, each name that shared a statement its syntax, and each name taken by a `require` a removed Symbol.
- a1e7a4d: `@aburi/effects-sql` reads the SQL a program hands to a database driver with no ORM between, by its first keyword: `pg`, Neon's driver, `mysql2` and `mysql`, `postgres`, `better-sqlite3`, `sqlite3`, `sqlite` and `node:sqlite`. `@aburi/effects-mongodb` reads the MongoDB driver's own calls. Both give `db.read`, `db.write`, `db.transaction` and `db.migration` with the conditions a query names, so a `DELETE` that loses its `WHERE` is a logic change. `aburi init` lists each for a workspace that depends on one of those packages.
  
  Raw SQL a `const` of the same file holds is read as the SQL it holds, so `prisma.$queryRawUnsafe(text)`, `db.execute(text)`, `CompiledQuery.raw(text)` and `repository.query(text)` beside `const text = "SELECT …"` name their effect where they were declined.
  
  An effects plugin is told what the call that made a receiver was itself made on, and the call a receiver is the awaited result of (`receiverAwaitedCall`): `const client = await pool.connect()`. `@aburi/plugin-registry/library-calls` reads both, through the new `libraryReceiverOf`, `libraryCalleeOf` and `receiverMaker`. With them `@aburi/effects-node` reads a file handle beside `const file = await open(path)`. A callee that is an awaited result has its call too (`calleeAwaitedCall`), and `inAwait` is set on an element of the array an awaited `Promise.all` is handed.
  
  What a module exports is followed through a class it constructs in place, `export const store = new MongoClient(url).db("app")`, and through a method that gives back what it is called on: `new Pool().on("error", log)`, `ds.setOptions(options)` of TypeORM, `conn.asPromise()` of Mongoose.
- c166827: Adding or removing `"use client"`, `"use server"` or `"use cache"` at the top of a module is reported. A directive is in no symbol, so a page that lost `"use client"`, and with it every hook and click handler, gave an empty report. The IR now lists the modules that open with a directive in `moduleDirectives`, `diff.json` names the ones whose directives changed, and the report shows them under **🧭 Module directives**, with a count on the Summary line. A module that was renamed is compared with the file it was, or with each of those merged into it, and one that is new or gone is left to the lists of its symbols.
  
  `--fail-on api-changed` counts such a module, and names it under the line it prints: `app/page.tsx lost "use client"`.
  
  A language plugin gives a file's directives as `ParseResult.directives`. Against an IR stored before this release the list is empty.
- 6335c97: A name a package's entry point stops exporting is an API change. `export { save, load } from "./db"` that lost `load`, an `export *` removed and a re-export pointed at another file's function each left an empty report and passed `--fail-on api-changed`, because the functions themselves had not changed. The report now lists them under **📤 Package exports**, its Summary and the line on stdout count them (`· 1 package export changed`), and `api-changed` stops on them, naming the export and what became of it.
  
  The IR records what each entry point exports in the optional `components[].publicModules`: every name, its re-exports followed, with the Symbols, the package or the file it leads to. The diff compares them in `components.changed[].delta.publicNames`. A name gained together with the new Symbol it leads to is listed and not counted, and neither is one that may come through a file a side could not parse. An entry point that is deleted loses every name it exported. A base IR stored by an earlier version has no `publicModules`, so against one the exports are not compared.
  
  A `publicApi` read from `package.json` now says what `exports` says: the `*` of a subpath pattern crosses slashes (`./src/*.ts` is written `src/**/*.ts`), and a file a `null` keeps private is taken out by a `!` entry. A `!` entry of a configured `publicApi` does the same, where it made every other file in the workspace public. The first diff against an IR an earlier version stored lists the rewritten entries as a change of the component.
  
  `ImportEdge` gains `typeReexports` and `typeReexportsAll`, and `ParseResult` gains `exportedNames`, all optional and set by lang-typescript: what a module exports as a type alone, and the names it exports a value under that no Symbol stands for.
- 54e607d: A query that loses a condition is a logic change. `prisma.order.deleteMany({ where: { id, userId } })` turned into `deleteMany({ where: { id } })`, a dropped `.where(…)` of Drizzle or Kysely, a secret column a `select` now reads and a request that lost its `Authorization` header were each reported as Syntax-only, which `--fail-on logic-changed` passes. An effect now carries what its call asks for in `clauses`, by name and never by value: the key paths of its options (`where.userId`), the methods chained on it, the keywords of a raw statement, `*` for each spread, built condition or fragment the call does not spell. The `logic` fingerprint reads them, and the report writes the ones that went and came: `- effect db.write prisma.order.deleteMany (…, where.userId)`.
  
  A raw query whose SQL the call spells is classified by its first keyword, for **effects-prisma** (`` prisma.$queryRaw`…` ``, `$executeRawUnsafe("…")`, `Prisma.sql`), **effects-drizzle** (`` db.execute(sql`…`) ``) and **effects-typeorm** (`repository.query("…")`), as **effects-kysely** did. One the call does not spell is still declined, and `diff.json` lists the new ones in `declinedCalls`, the report under `Calls left unclassified`.
  
  Compared with a stored IR, each such call reports its effect modified, or a raw query's added, once. `CallCandidate` gains `outlineArgs` and `textCallArgs`, optional and set by lang-typescript. **effects-kysely** no longer exports `statementEffectOf` and `StatementEffect`: `readStatement` of `@aburi/plugin-registry/statements` reads a statement, with its clauses.
- 347a0d6: Five plugins read what a program asks another service for, where the call was a name with no effect: `@aburi/effects-supabase` (tables, storage, edge functions, users and channels), `@aburi/effects-aws` (the command a client of the AWS SDK is sent, version 2 included), `@aburi/effects-stripe` (any method of any resource), `@aburi/effects-socketio` (what a server, a room or a socket emits) and `@aburi/effects-mail` (Nodemailer, `@nestjs-modules/mailer`, Resend, SendGrid, Postmark and Mailgun). Each records the keys a call is handed, so a `delete` that loses its filter, a charge that loses its idempotency key and a message no longer kept to a room are logic changes. `aburi init` lists each for a workspace that depends on one of those packages, ahead of `effects-drizzle`, `effects-prisma` and `effects-sql`, whose rules would claim some of the same calls.
  
  `@aburi/effects-fetch` reads `got` and `ky`, their method names and the instances they extend, and records `searchParams` beside the query options it already did.
  
  The core vocabulary gains `storage.read`, `storage.write` and `email.send`.
  
  An effects plugin is told what a construction an argument is, or names, is handed (`constructionArgs`): `new PutObjectCommand({ Bucket: "a" })` for `s3.send(command)`. The call that made a receiver now says what it is a member of (`receiverRootType` and `receiverRootCall`), `receiverRootCall` names a call written in place as well, and `receiverRootAwaitedCall` the one whose promise gave what a receiver is a member of, and a model of `@aburi/plugin-registry/library-calls` may say by a function (`unlisted`) what a member it does not list gives back. There a chain that starts from what another package's function gives, or from a name of another package's type, is no longer placed by that name.
  
  A call of what the workspace declares by the path it writes, `billing.charge()` beside `import * as billing from "./billing"`, reaches an effects plugin marked `workspaceMember`, so a function of yours in a module called `stripe` is a call of yours.
- d032b6a: `@aburi/effects-node` reads what a program asks of Node.js itself: files (`fs.read`, `fs.write`), child processes (`process.spawn`), `process.env` and `import.meta.env` (`env.read`, `env.write`), `process.exit` and signals, `node:http` and `node:https`, timers, the clock, random values and WebSockets, also through `fs-extra`, `execa`, `zx`, `cross-spawn`, `dotenv` and `ws`. `aburi init` lists it for a workspace that runs on Node.js. Until now no plugin emitted these ids, so writing a file or running a shell command was an unnamed call in the report, and reading `process.env` was not in it.
  
  `process.spawn`, "Child process started", is a new id of the core vocabulary.
  
  A request made through `http.request` or an options object with a numeric `port` names it: `@aburi/lang-typescript` gives a plugin an object literal's numbers beside its strings.
  
  An effects plugin can now classify a member of the platform that is read or assigned rather than called, through an optional `classifyAccess`. `@aburi/lang-typescript` lists them (`process.env.PORT`, `const { PORT } = process.env`, `delete process.env.PORT`), and `suppress` and `keep` name one as they name a call.

## 0.12.0

### Minor Changes

- a719aff: A function or a class a top-level statement assigns to a member is now a Symbol of its own: `res.json = function json(obj) {…}` is `res.json`, `Foo.prototype.run = …` is `Foo.prototype.run`, `exports.parse = …` is `exports.parse`, and `module.exports = function createApp() {…}` is `createApp`, or `<default>` when it is anonymous. Before, every such function's rules, calls and effects were the file's one `<module>`'s, so on a CommonJS module, or on any file that builds an object or a prototype by assignment, a report could name neither the method an edit changed nor its line. What CommonJS exports is `public` and carries the export it stands for, so `--fail-on-scope exported` counts it and an import or a `require` of it resolves, as does a call of `exports.parse()` inside the file. A member written to an `exports` the module does not end with, `exports.parse = …` in a file that also writes `module.exports = create`, is `internal` and no export, since `require()` never gives it.
  
  A binding whose initializer assigns its value on the way, `const parse = exports.parse = (s) => {…}` or `var app = exports = module.exports = { init() {…} }`, is read by the value at the end of the chain. The function's or the object's body was in no Symbol before.
  
  `@aburi/framework-next` classifies a function component's `Page.getInitialProps = async (ctx) => {…}` as `framework:next:data`, as it does a class's static one. `@aburi/types` exports `ASSIGNED_MEMBER_DERIVED_BY`, the `derivedBy` entry these Symbols carry, and `OBJECT_METHOD_DERIVED_BY`, which those on an object literal carry beside it. `@aburi/core` exports `pathWithinExports`, what a path reads off a CommonJS module's own exports.
  
  Compared with a stored IR, each function or class assigned to a member reports as added once, a binding whose initializer assigns its value as changed, with the methods of an object it holds as added, and `<module>` as changed or removed.
- 2937bd0: Renaming a parameter inside a type no longer reads as an API change. `cb: (x: string) => void` → `cb: (item: string) => void`, a tuple's label, an index signature's key, a method's parameter in an object type, and a parameter a TypeScript return type reads by name (`(a: Pet): a is Cat` → `(pet: Pet): pet is Cat`) moved the `api` fingerprint and tripped `--fail-on api-changed`, although no caller can tell the two apart; in a parameter's type each is now a syntax-only change. Go's function types (`func(ctx context.Context) error`) and Rust's function pointers (`fn(id: i32) -> bool`) are read the same way.
  
  A signature carries the reading the fingerprint hashes in a new optional field, `positionalTypes`: for each type that names a parameter, the `type` as recorded and the `positional` one without the names. `@aburi/types` exports `typeByPosition`, which gives it. The diff compares types by it when it pairs a renamed symbol by its signature and when it explains a logic change by a renamed parameter.
  
  Compared with a stored IR, each symbol whose signature names a parameter in a type reports an API change once.
- 89a474d: **effects-axios** records a call of an axios instance as the request its config asks for: `api({ url, method })` beside `const api = axios.create()`, beside an import of a module that makes `api`, as in `request({ url: "/login", method: "post" })` over a shared `utils/request`, and `this.api(config)` on a field declared as `AxiosInstance`. It records requests through the instance NestJS's `HttpService` hands on too, `this.http.axiosRef.get("/cats")` and `this.http.axiosRef(config)`. A stored IR reports these as effects added once, on the Symbols that make the calls and on their callers.
  
  `CallCandidate` gains `calleeType` and `calleeCall`, optional and set by lang-typescript: the type a called name or field is declared with, and the call whose result is called. `ImportEdge.values` holds what an imported name holds for a call of the name itself, not only for one through its members.
- 28e1d3e: A changed constructor now says who builds its class. `new GitError(args)` resolves to the class, so the constructor's own entry read "**Callers**: none resolved" however many places built it, and the Slice View listed it among the standalone changes. Its callers and entry points are now read off its class as well as itself, and `slices[]` joins a changed constructor to the changed code that builds its class, which the Slice View draws one under the other.
  
  `@aburi/types` exports `constructedClass`, the class a constructor's id is nested in, and `constructorsOf`, the constructors of a list of Symbols by the class each builds.
- 2cc983e: An effect plugin is told what the workspace declares a receiver's type as. `CallCandidate.receiverTypeDeclaration`, and `receiverRootTypeDeclaration` for the type of what the receiver is a member of, is `class`, `type` or `value`, set by the scan, and `@aburi/types` exports it as `TypeDeclaration`.
  
  - `effects-mongoose` places `doc.save()` beside `let doc = new Cat(input)` by its name, at `medium`, where `Cat` names a value the scan cannot read: a `var` holding `mongoose.model(…)`, `mongoose.models.Cat || mongoose.model(…)`, a model a connection of the file's makes, or one a CommonJS module assigns its exports. An instance of a class, your own or another package's, is left alone.
  - `effects-trpc` no longer takes a class of your own for the client because its module imports a tRPC package: `this.session.user$.subscribe(…)` beside `session: Session`, whose module imports `TRPCClientError`, is not a `network.rpc`. A client the class holds under a name with a word `trpc` or `client` still is.
  - A call of a member a class gives a value that is no method (`insert = raw.insert.bind(raw)`) is handed to the effect plugins where the class extends another, as it was where it extends none.
- 6932c81: A framework plugin whose classification gives `derivedBy` entries, none of them under its own `derivedByPrefixes`, is refused as one emitting an undeclared `extKind` is: `aburi scan` ends with `vocab-undeclared` (exit 3) naming the plugin, the entries and the file, and with strict off (`--discover`) it keeps them and records them in `aburi-vocab-discovered.json` as a `derivedBy` item. The plugin guide has always asked for one such entry, but nothing checked it, so a Symbol could name another plugin, even one not loaded, as the one that classified it. A classification with no entry at all still passes.
  
  `VocabRegistry` gains `assertDerivedByDeclared(entries, byPlugin)`. A host that hands `scan` a registry without it is refused with `scan-registry-outdated`: update `@aburi/plugin-registry` together with `@aburi/core`.
- 32807e6: A diff written before Slices were recorded validates against `aburi.diff.v1.json` again, and the report, the graph view, `aburi serve` and the MCP server read one. The schema required `slices`, which releases before 0.2.0 never wrote. `DiffResult.slices` of `@aburi/types` is optional, and `buildDiff` still always writes it.
- 5eb6359: Effect plugins are told more of what a call's receiver is, and four of them read it. A stored IR reports the effects below as added or removed once, on the Symbols that make the calls and on their callers.
  
  **effects-trpc** follows a client through a local or a field: `trpc.getUser.queryOptions()` beside `const trpc = useTRPC()` and `client.createUser.mutate()` beside `const client = useTRPCClient()` are `network.rpc`, where the hooks come from a module that builds them with `createTRPCContext`, the layout tRPC documents for TanStack React Query. In a file that imports a client package, a receiver that nothing ties to the client is no longer one for `query` and `subscribe`, so an RxJS `this.route.params.subscribe()` or a resolver's `ctx.db.query()` stays in `calls[]`; tRPC's own verbs on such a receiver are `medium`. A name with the word `trpc` or `client` on the way to the procedure still makes the receiver a client (`this.trpcClient`, `event.locals.trpc`), unless `client` is the word and the name is declared with another package's type. A call on another call's result is never tRPC's, and neither is one on a `Map` or another of the platform's collections.
  
  **effects-prisma** and **effects-drizzle** leave alone a receiver declared as another API's: `sessions.delete(id)` beside `const sessions = new Map()`, `conn.execute()` beside a `PoolConnection` from `mysql2`, and an SDK's resources (`stripe.customers.create()`, `openai.chat.completions.create()`). Where a client's name has a type of another package's (`db.update(users)` beside `db: DB` from a private `@company/db`), the effect is kept at `medium`; for Prisma, listing the package in the plugin's `clientModules` makes it `high`. A type is another package's only where a `package.json` at or above the file that imports it depends on the package. A workspace type (`type Db = typeof db`), a type from a path alias the scan cannot resolve, and another package's type that is named for the library (`PrismaService` from `nestjs-prisma`) are read as before.
  
  **effects-fetch** records the requests a SvelteKit `load`, endpoint, action, `handle`, `handleFetch`, `handleError` or `reroute` makes with the `fetch` it is handed (`load({ fetch })`, `event.fetch()`), when `@aburi/framework-sveltekit` is loaded.
  
  `ClassifyContext.file.imports` is one frozen array for all the calls that see the same imports, a Symbol's own calls always among them, where `@aburi/core` copied it for each call. It is typed `readonly ImportEdge[]`, and a plugin that changed the array now throws. A plugin that keeps what it reads off the imports by that array, as `@aburi/effects-mongoose` does, now finds it again: a file with 3,600 calls and 120 imports of schema modules ran past `parseTimeoutMs` and was skipped, and now takes under a second. `ClassifyContext.file.declared` holds the names the file declares at its top level.
  
  `CallCandidate` gains `receiverRootType` and `receiverRootCall`, what the receiver is a member of, and `headParameter` (a `ParameterRead`), the parameter the callee's leading name reads, all optional and set by lang-typescript. `ImportEdge` and `PackageReference` gain `external`, set by the scan: the names an edge binds that a package outside the workspace is known to export. `@aburi/plugin-registry/plugin-input` exports `nameImportGate`, `otherApiOfType` and `otherApiOfReceiver`, with the types `LibraryNaming` and `OtherApi`.
- d165e36: An Express `use` is a mount wherever it mounts a Router. Only `use(path, x)` with a literal path and exactly two arguments was one, so `app.use("/admin", requireAuth, adminRouter)`, `app.use(["/v1", "/v2"], api)`, `app.use(API_PREFIX, api)` and `app.use(api)` were `framework:express:middleware`, and putting a guard ahead of a router changed what the registration was. A Router the module binds, or a factory's call, now makes the `use` a mount wherever it stands, and after a path so does a last handler that is a name the module does not declare as a function, or a `require(…)`.
  
  A route registered at a path the module holds in a `const` is served there: `const ITEMS = "/api/items"` beside `app.get(ITEMS, listItems)` declared no route, while `app.use(ITEMS, items)` already read the name.
  
  A router a `use` loads in place is served where it is mounted: `app.use("/users", require("./users"))` and `require("./users").router` left the router's routes under `*/`, a prefix no file says. A framework plugin's mount declaration says so with the new `module`, the specifier of the module loaded in place, beside `name`, what is read off it.
  
  Handlers listed in an array are read too, `app.use([requireAuth, audit])`, in a file that imports `express` or on a Router or an app the module binds, so `echarts.use([BarChart])` stays unclassified. A mount is an entry point in the diff report, which names what a changed guard stands ahead of.
  
  A mount a test file writes of the application's router no longer adds a route: `app.use(router)` on a test's own app served the router's routes at `/` as well.
  
  Compared with a stored IR, these registrations report a changed role or changed routes once.
- 6d56acb: Nitro (Nuxt) handlers and SvelteKit `+server` handlers declare the endpoints they serve: `server/api/invoices/[id].delete.ts` is `DELETE /api/invoices/{id}`, and `src/routes/api/orders/[id]/+server.ts` serves `/api/orders/{id}` for each method it exports. A request a client in the workspace sends is joined to the handler that answers it, in the dependencies and the Slice View, `aburi explain` lists the routes, and `aburi diff` reports a handler whose file moved to another path as an API change.
  
  SvelteKit's `fallback` export and a Nitro file with no method suffix answer only the methods no other handler of the path is written for, so a `GET` is joined to the `GET` handler alone where there is one. A framework plugin declares such an endpoint with `fallback: true`, which the IR records on the route.
  
  Compared with a stored IR, such requests report as dependencies added; no fingerprint moves.
- d165e36: A NestJS controller serves the routes it inherits. With `@Get("list")` on a `BaseCrud` that `@Controller("birds") class BirdsController extends BaseCrud` extends, the method served nothing, since its own class has no `@Controller`, and a request to `/birds/list` joined no handler. `BaseCrud.list` now lists the path of every controller of the workspace that has the method, in whatever file, and a controller that overrides it serves what the override's decorators say instead.
  
  A framework plugin says this with two new fields of a route declaration: an endpoint's `member`, for one an instance method serves wherever a class that is served has it, and a scope's `at`, the paths a class is served at.
- 28e1d3e: `diff.md` lists the API changes of a TypeScript or JavaScript Symbol no other module can name apart from the rest. The `api` fingerprint reads any Symbol's signature, so an unexported helper's edited parameter or a `#private` method's return type stood under ⚠ API changes, which asks the reviewer to check every caller, and on many pull requests filled it. Such an entry is now under 🔧 Logic changes when its logic changed too, under 🧬 Type changes when its members did, and otherwise in a section of its own, 🔩 Internal API changes, after them. A `protected` member, a public member of an unexported class, a handler a framework calls, an unexported Symbol of a module that marks no export the scan reads, as a CommonJS one, and every Symbol of another language stay under API changes. An entry of the new section has a row in the Overview and none in `annotations.json`.
  
  This change leaves `diff.json` and what `--fail-on` counts as they were. A projection without the head's Symbols (`projectDiff` with no `head`) lists every API change as before.
  
  `@aburi/types` exports `isReachableByName`, whether code outside a Symbol's module can reach it by name.
- 32807e6: A Python parameter no argument is passed to by position, one after a bare `*` or after `*args`, and `**kwargs`, carries `keywordOnly: true` in `signature.inputs[]`. The report does not say that a parameter was put in front of one, since no caller's arguments shift. No fingerprint reads the field.
- 6d56acb: An unresolved call to a name the caller itself declares, a parameter or a local, carries `local: true` in the IR, and the Slice View no longer marks it as a call that may reach another Slice. `warn("…")` in a function that destructures `warn` from its options was flagged beside every changed function named `warn`. The key is optional and absent everywhere else, and a call through a local receiver (`repo.save()`) carries none, since its method may still be a Symbol's.
- 6d56acb: A route handler whose file moved to another path is an API change. `app/api/orders/route.ts` renamed to `app/api/admin/orders/route.ts` holds the same code, so it was folded under Moved as "no semantic change" while every client of `/api/orders` got a 404. Such a pair is now `moved+changed` with `delta.routesChanged`, listed under API changes with its old route on a `-` line and its new one on a `+` line, and `--fail-on api-changed` counts it. A parameter's new name, a route group's directory or a mount prefix only one scan could read is no change of route, and a base that records no routes is not compared. Neither is a route the other scan may have been unable to place: a Symbol a framework serves at a path the scan could not find, as a tRPC router whose root imports it by an alias the scan cannot follow, carries the new `unplacedRoutes: true` in the IR. A pair that stayed where it was is not compared either: what moved its routes is the mount or the controller above it.
  
  A page (`page.tsx`, SvelteKit's `+page`, a React Router route module) declares no route, so one that moved is still a move. `@aburi/types` exports `changesApiOrRoutes`, which the report and the gate share.
- 28e1d3e: A change that only reorders a Symbol's rules, such as two guards swapped or an object constant's keys reordered, now says so. The `logic` fingerprint reads rules in order, but every rule still paired with its counterpart, so `delta.rules` was empty and the report wrote "logic fingerprint changed; no field-level detail was recorded". `delta.rulesMoved` names the rules that moved, the fewest whose move accounts for the new order, each as both sides hold it, and the report writes `- guard      user.admin  base L8  # order` and `+ guard      user.admin  L7  # order`.
  
  Each element a delta array holds as `modified` now comes with the base element the diff paired it with, in `modifiedFrom`, and the report writes the two one above the other. Of two rules of one type edited in the same Symbol it wrote each new text alone, marked `# changed`, since it had to work the pairing out again from the two Symbols and could not. A `diff.json` written before the field keeps that mark for every modified element, those the report could work out before included.
  
  Both fields are optional additions to `aburi.diff.v1.json`, and a current writer always emits `rulesMoved`. `@aburi/types` exports `RuleMove`.
- 32807e6: A Symbol that moves into another Component is said to. A move that changed nothing else was a plain `moved` entry, folded in the report under "no semantic change", so a file moved between two packages was the one responsibility change a diff never named. A `moved` entry now carries `componentChanged`, and the report lists those moves above the fold, under the Component they left and the one they entered. `aburi serve` marks them too.
- 6d56acb: The report of `aburi diff main...HEAD` is titled ``merge base of `main` (0123456)..`HEAD` `` rather than by forty digits nobody typed, and so is the graph view. `diff.json` keeps the full commit as `base.ref` and gains `base.mergeBaseOf`, the ref the merge base was taken with, absent from any other diff. `@aburi/markdown-projection` exports `diffSideName`, which writes a side's name.
- 6987123: An edit to an overload is an API change. A caller compiles against a function's overloads and not against its implementation's signature, but the api axis read the implementation's alone, so adding, removing or retyping an overload was listed under Syntax-only changes and passed `--fail-on api-changed`.
  
  A `Signature` now holds `overloads`, the other signatures the entity is declared with, in source order: the overloads of a TypeScript function, method or constructor, the ambient or abstract signatures beside the first, and Python's `@overload` stubs. The api fingerprint reads them, their order included, since a call takes the first one it matches. The diff's signature delta lists the overloads added and removed and says when they were reordered, the report writes them as `overload` lines, and `aburi explain`, `component.md` and the Added and Removed entries list them.
  
  `overloads` is an optional field of both schemas, left out where nothing is overloaded. The `api` fingerprint of each overloaded function, method and constructor moves once; every other stays as it is.
- d165e36: A nested `package.json` that declares no dependency no longer decides which framework plugins read the files below it. One written only to set `"type": "commonjs"` recorded no framework, and an empty record asks every plugin, so in an Express API a function named `useSeed` below it was classified as a React hook. Its files now take the frameworks of the nearest `package.json` above it that declares a dependency. A plugin sees which one that is in the new `frameworksFrom` of `nearestPackage`, and the project's directory is that one's, so a `server/pages/` beside such a file is no page of the Next.js app above it. `@aburi/core` exports `packageDirectory`, which gives it.
- 977833e: Go modules and Cargo packages are Components wherever in the repository they are, unless a `go.work` or a Cargo workspace at the root says which are, and so are Python projects below a root that declares none. They were found only while the workspace root held a `go.mod`, a `Cargo.toml` or a `pyproject.toml`, so a Go service beside an npm workspace had Symbols in no Component, and two Poetry projects under `services/` were one Component named after the checkout. A Python project that belongs to no uv, Hatch or Poetry workspace is a Component too, under the manager `python`, where the root declares neither a Python project nor a uv or Hatch workspace. A `go.mod` below the root that does not parse is passed over with a warning, where it used to end the scan.
  
  Where such a search is all that finds a Component, the workspace root is one as well if it holds source files of its own.
  
  The files no Component holds are no longer passed over in silence. `aburi init` lists the plugins for their languages and says how many files of each there are, `aburi scan` warns when no loaded plugin reads them, and so does `aburi doctor`. Each speaks of a language with at least ten files, and at least 5% of those in no Component.
  
  A diff against a stored IR of such a repository reports the new Components as added once, with the Symbols moving into them. A config that lists `components[]` keeps its list, and a scan names each project the list leaves out.
  
  For plugin authors: a `workspaceDetectors[]` entry may set `search: true` to be asked whatever the root holds, and `DetectedWorkspace` is a union: a `DeclaredWorkspace`, with the `manifest` that declares its members, or a `SearchedWorkspace`, with neither `manifest` nor `patterns`. `UnreadLanguage.component` is `null` for the files no Component holds, and `@aburi/core` exports `languagesInNoComponent`.
- 89a474d: **effects-nest** keeps the event in `derivedBy`, so `emit("order.created")` and `emit("order.cancelled")` no longer record the same evidence: `effects-plugin:nest:EventEmitter2.emit:order.created`. A template's substitutions are `*`, and so is an event the call does not spell. For `@nestjs/cqrs`, `eventBus.publish(new OrderCreated(id))` records the class, `eventBus.publish:OrderCreated`. A reader that compares `derivedBy` with the shorter form needs the new one; no fingerprint reads it.
  
  `CallCandidate` gains `constructedArgs`, optional and set by lang-typescript: per argument, the class a `new` expression constructs.
- a8d5b85: `aburi diff` keeps a route one Symbol when a parameter in its path is renamed along with its body or its middleware. A registration is named by its path, so `router.delete("/users/:id", requireAdmin, …)` edited to `router.delete("/users/:userId", …)` was a `removed` Symbol beside an `added` one, and the dropped `requireAdmin` showed on the removed side alone. Two Symbols of one file, or of a file git renamed, are now paired where they serve one endpoint, parameter names aside, and no third Symbol serves it. A route whose mount prefix no file says is paired only within the router or the class it is registered on. That holds for every framework whose plugin declares routes: a `.route(path)` chain that gained or lost its last method, which renames it, and a NestJS method renamed under its decorator are paired too. The rationale is `name-signature`, and the entry carries `throughRoutes`, the number of routes the two share. A path changed any other way, `/v2` in front of it included, is still one route removed and one added, unless a later stage pairs the two on their logic.
  
  `@aburi/diff` exports the stage as `matchStageServedRoutes`, and `@aburi/core` the prefix such a route opens with as `UNKNOWN_HTTP_PREFIX`.
  
  `diff.md` names the endpoint under the heading of an entry whose Symbol serves one, ``**Route**: HTTP `DELETE */users/{id}` ``, and a pair whose routes differ gets `- route` and `+ route` lines, a method that lost its route decorator among them. The annotations hold it first in `details`.
- de3b658: A Rust function, constant or static that shares its name with a type or a module is read whichever of the two is written first. Rust keeps the two in namespaces of their own, but they are one Symbol here, and the first written led it: `struct Point { x: f64 }` before `fn Point(x: f64) -> Point` made the Symbol a data class, dropped as a pure DTO with the function's rules and calls. The value now leads, and the Symbol also carries the attributes of both, the traits the type implements and the type's shape, so a changed field still reads as a change to the data model. It has the widest visibility of its declarations.
  
  Such a Symbol carries `merged-kind:class`, `merged-kind:namespace` and the like in `derivedBy`, the kind of the type or the module, so calls through a value of the type, a trait it implements or a path into the module resolve as they do where no function shares the name. A language plugin of your own can write the entry with `MERGED_KIND_DERIVED_BY_PREFIX` of `@aburi/types`.
  
  Compared with a stored IR, such a Symbol reports as changed or added once.
- de3b658: A project the scan searches the tree for is no Component when it sits in a directory `ignore` names. With `vendor/**` in `ignore`, as the guide recommends for third-party code a repository commits, every crate under `vendor/` was still a Component of its own, holding no Symbol and read as TypeScript. The nx, Cargo, Go and Python searches now pass over the directories `ignore` names, as they pass over what `.gitignore` excludes. A member that a manifest declares stays one, and a pattern that names files, such as `**/*.toml`, leaves out no project.
  
  `@aburi/types` adds `configIgnore` to `WorkspaceDetectionContext` and `ImportResolverContext`, and `findWorkspaceManifests` of `@aburi/core` takes it, so a language plugin of your own can do the same. `detectManagers` takes the patterns as `ignore`.
  
  A warning a scan repeats word for word is printed once. A `Cargo.toml`, a `go.mod` or a `pyproject.toml` that could not be parsed was warned about twice, by the search for Components and by the one that resolves imports.

### Patch Changes

- 565d05b: Express routes registered in a function are read. A function that registers on an app or a router it is handed (`export function registerRoutes(app: Express) { … }`, `export default (app) => { … }`) or makes itself (`createApp()`) is a `framework:express:registrar`. Its `middleware` names each route and `use` it registers with what guards it, `"delete /users/:id" requireAdmin`, it calls the handlers it names, and it serves its routes where the module hands it the app. Removing `requireAdmin` from such a route was reported as syntax-only, and `--fail-on logic-changed` passed it.
  
  A diff against a stored IR reports these functions as logic changes once, and the effects of the handlers they name as added. The impact report counts such a function as an entry point. A function that only hands the app on to another gains a `framework:express:handed:` entry in `derivedBy` and no extKind.
  
  For plugin authors: `@aburi/core` exports `declaredFunction`, the function a Symbol declares, `statementCall`, the call a statement makes, and `importBindsLocal`.
- 7ec3f66: The schema's descriptions say what four fields hold: `startColumn` and `endColumn` count UTF-16 code units, with the end one past the last character; `components[].languages` holds the ids of file extensions, not those of language plugins, or what the config declares for the component; `stats.effectPropagation.sccCount` counts dropped Symbols too.
- 41d372b: A language plugin's `fileDropPatterns` now drop only the files of the extensions it claims. They were added to the walk's drop globs for every language, so loading `@aburi/lang-go`, whose patterns name every directory starting with `_` or `.` and every `testdata` directory, silently left `__tests__/`, `__mocks__/`, Next.js's `app/_components/`, Python's `_private/` packages and `.storybook/` out of the scan, with no warning, and calls into them unresolved. Go files there are still dropped; every other language's files are scanned again, and a stored IR of such a workspace reports them as added. Component detection's language census drops the same files. A directory only a language's patterns name is now listed, since other files in it are read, so one that cannot be listed ends the run as any other does.
  
  `@aburi/core` exports `languageFileDrops` (each language's patterns with its extensions), which replaces `languageFileDropPatterns`, and `languageDropMatcher`. `DiscoverOptions` and `WorkspaceFilterOptions` take them as `languageDrops` in place of `langDropPatterns`, and `DetectComponentsOptions` gains `languageDrops`; a caller that put the patterns in `ignore` still drops every language's files with them. `@aburi/types` documents `fileDropPatterns` as dropping the plugin's own files alone.
- 2cc983e: A top-level declaration that takes members of a module the file imports binds them as an import does: `const { DataSource } = typeorm` and `const DataSource = typeorm.DataSource` beside `import typeorm from "typeorm"`, `import * as typeorm`, `import typeorm = require("typeorm")` or a `require()`, and `const { DataSource } = await import("typeorm")`. So `new DataSource(…)` there is TypeORM's to an effect plugin, and a call of `format` beside `const format = strings.format` and `import * as strings from "./strings"` resolves to the function `./strings` declares and takes its effects, where it stopped at the `const`. A default import is read so only of a package, since a workspace module's default export is whatever it writes, and a `let` or a `var` only where the file does not assign it again.
- 353b1ff: A plugin's manifest is now held to `aburi.plugin.v1.json` when it registers, as the docs said it was. Only a few of the schema's rules were checked at load, so `extKindPrefixes: ["framework"]` took the namespace of every framework plugin, a name or version off its pattern was written into an IR that failed its own schema, and `capabilities.wasmHeapPerWorkerMB: "big"` ended the scan with Node's exit 13 and no message. Each is now refused as `manifest-invalid` with the path at fault, or for a whole root such as `framework` with the form to write, and `aburi scan` exits 3 naming the config entry. A plugin that loaded while its manifest lacked `$schema` or `engines`, wrote one prefix twice or carried a key the schema does not know must be corrected.
- af6d874: A request sent to another endpoint, or with another method, is now a logic change. The `logic` fingerprint reads the `protocol`, `method` and `path` of the request each locally detected effect sends beside its target, as the IR holds them, and the diff compares an effect with them, so `fetch(url, { method: "POST" })` → `"DELETE"` or `` `/api/invoices/${id}` `` → `` `/api/archive/${id}` `` lists the `fetch` effect as `modified`, files the Symbol under Logic changes and trips `--fail-on logic-changed`, where before it was a syntax-only change with no effect delta. A URL the core records no request for, one naming a host outside the workspace or one the source does not spell, stays out of both. Neither reads `servedBy`, which the routes of other Symbols decide, and `effectsReordered` follows the same sequence, so two requests on one target that trade places are a reorder. `@aburi/core` exports `canonicalLocalEffect`, a locally detected effect as `logic` reads it, and its types `LogicEffect` and `LogicRequest`.
  
  `diff.md` writes the endpoint beside an effect that sends a request, `network.http fetch → HTTP DELETE /api/invoices/*`, on its effect lines and its order lines. The `aburi explain` page names a protocol no producer wrote before as the IR holds it, where it printed `undefined`, and an effect whose request cannot be read writes no line in `diff.md`, as an effect missing its line does.
  
  `@aburi/types` carries the regenerated descriptions of `EndpointRequest` and `SymbolDelta.effectsReordered`.
  
  The `logic` fingerprint moves once for every Symbol whose effects carry a request, with no change to its source. An `aburi diff` against an IR an earlier version wrote reports them as changed; one that scans both sides with this version does not.
- 2cc983e: A field or a variable with no annotation is read as an instance of the class it is constructed from whether or not it can be assigned again, since TypeScript takes its type from the initializer: `private repo = new UserRepository()`, `static cache = new Map()`, `constructor(private repo = new UserRepository())`, `let repo = new UserRepository()` and `var` too, where only a `readonly` field and a `const` were read. A `new Proxy(new Redis(), handler)` is read as the `Redis` it stands before. In a JavaScript file, where nothing checks an assignment, a `let` or a `var` is read so only when the file assigns no variable of its name, and a field only when it assigns no member of its name, copies nothing onto `this` (`Object.assign(this, options)`, `this[key] = options[key]`) and gives no other field of its name another value. A component's top-level `let`, a Svelte prop among them, is not read, since its markup or its parent can set it.
  
  So `this.repo.find()` beside such a field resolves to `UserRepository.find` and takes its effects, and so does a call in another module through an exported `let`. An effect plugin places the call by the class and not by the name: `this.sessions.delete(id)` beside `private sessions = new Map()` in a file that imports Prisma is no longer a `db.write`, `this.local.emit("order.cached")` beside `private local = new EventEmitter2()` is an `event.publish`, and `this.hitCounter.add(1)` beside `private hitCounter = new HitCounter()`, a class of your own, is no longer dropped as an OpenTelemetry counter's. A stored IR reports these once, on the Symbols that make the calls and on their callers.

## 0.11.0

### Minor Changes

- ef638c8: An effects plugin whose `classify` throws, or answers something that is no object (`undefined` from a missing `return null`, a number, a string, a list), no longer withdraws the file it was classifying. Either reads as that plugin's `null`: the next plugin is still asked, a call none claims stays in `calls[]`, and the file keeps its Symbols. The scan warns once per plugin, at its first in file order, `Plugin <name> threw classifying <target> at <file>:<line>: <error>. Read as the plugin's null; the next plugin is asked.` (for an answer, `Plugin <name> classifying <target> at <file>:<line>: classify() answered <what>, not an EffectClassification, an EffectDecline or null. …`), adds `Plugin <name> threw, or answered no object, classifying <n> calls over this run.` for a plugin that did so more than once, and counts them among its incidents, `<n> effect-plugin throw(s) or non-object answer(s) were read as the plugin's null, and the next plugin was asked.`, one line per plugin naming its first. The exit code is unchanged, and the output is the same at any `--concurrency`. A file withdrawn for another fault keeps its own.
  
  The IR records each one in the new `stats.effectClassifyFailures[]` (plugin, Symbol, target, line; `@aburi/types` exports `EffectClassifyFailure`), and `aburi diff --base <ir> --head <ir>` names them per side on stderr, saying an effect can be missing from the diff, without moving the exit code. `ScanResult.classifyFailures` lists every one with its file, whether the plugin threw or answered, and what.
  
  A guard's `PluginInputError` still withdraws the file, and a fault in the plugin set (`scan-plugin-misconfigured`, `vocab-undeclared`, `invalid-language-id`, `plugin-init-failed`) still ends the run, as does an answer object carrying both `effectId` and `declined` or a decline with no reason. A thrown `Error` whose `code` or `message` throws when read is described rather than ending the run. `@aburi/types` exports `PLUGIN_INPUT_ERROR_CODES` and `PluginInputErrorCode`, which `@aburi/plugin-registry` now re-exports from there.
- cafce44: A call through a member a NestJS container fills now resolves, without a language server, to the class the container constructs for it, at `medium` confidence: `this.repo.save(dto)` in `UsersService`, whose constructor declares `@Inject(USER_REPO) private readonly repo: UserRepository`, reaches `PrismaUserRepository.save` when a module registers `{ provide: USER_REPO, useClass: PrismaUserRepository }`, however many classes implement `UserRepository`. A token is a name, bound where each file writes it, or a string; a parameter property with no `@Inject` is filled by its type, a `useExisting` brings the other token's registrations, an array a `const` of the module's file holds is read where `providers` names or spreads it (`providers: [...services, ...repositories]`), and so is a provider object a `const` holds where `providers` lists its name; a value is read past `as`, `satisfies` and `!`, and a conditional as both of its branches. A module a test file declares counts only for a caller in a test file. Where the modules register the token to classes that reach different members, to a value or a factory, or to a token no module registers, and where a subclass of the caller's class declares its own constructor, the call resolves through its declared type as before.
  
  A framework plugin reports what its container injects and registers as the new `SymbolClassification.injections` (on a constructor) and `providers` (on the class that registers tokens), which the IR does not carry.
- e0f7287: Add `aburi diff --annotations`, which also writes `annotations.json`: every API, logic and type change, each added Symbol a framework calls or that has effects, and each removal that duplicates nothing, at its Symbol's file and lines, with what changed in the words the report notes a changed callee with, the report's diff lines, its callers and entry points as label and text pairs, and the commit each side was read from. The schema is `aburi.annotations.v1.json`; `@aburi/types` exports its types and `ANNOTATIONS_SCHEMA_URL`, and `@aburi/markdown-projection` exports `projectDiffAnnotations`.
  
  The GitHub Action takes `annotations: check | review` to post them beside the code: as a check run's annotations (`Aburi annotations`, followed by the working directory in parentheses when it is not `.`, concluding `neutral`) or as a review's line comments, which each push keeps, rewrites or removes, each `working-directory` among its own. An entry goes on a line only where the pull request's head holds the file the report read, and a review is posted only while that commit is still the pull request's head. `post-annotations: false` places them for a `workflow_run` companion to post with `scripts/post-annotations.mjs`, given the event's head commit as `HEAD_SHA`, as a fork's pull request needs; the outputs `annotations-path` and `annotations-id` say what was placed and posted.
- 2e1943a: Add `aburi diff <base>..<head> --base-config <path>`, which scans the base with a config of its own: a file, or `base` for the base revision's own copy of the config the head reads. A branch's `aburi.json` edits then show in the diff. When the two configs differ, `diff.json` records each side's under `base.config` and `head.config`, `diff.md` notes it under the Summary, each scan's `pluginOptions` warning is labelled by side, and a warning names each plugin only one config lists. A base copy that is missing, is not a file, or does not load is refused before anything is checked out.
  
  The MCP server's `diff` tool takes `baseConfig`, and the GitHub Action takes `base-config`, both forwarded to `--base-config`.
- 491e976: New package `@aburi/effects-axios` classifies an axios request as `network.http` at `high`: a method of the default instance (`axios.get(…)`, `http.post(…)` after `import http from "axios"`) and a call of it (`axios(config)`, `axios(url, config)`), a method of an instance `axios.create(…)` makes, in the same module or in a workspace module it is imported from, of a receiver declared as `AxiosInstance`, `AxiosStatic` or `Axios`, and of `@nestjs/axios`'s `HttpService`. The receiver is placed by what the source says it is, never by its name. `derivedBy` is `effects-plugin:axios:<METHOD>:<url>`, spelled as `effects-fetch` spells a request; an instance's `baseURL` is not joined to the URL. `aburi init` now writes `effects-axios` for a workspace that depends on `axios` or `@nestjs/axios`.
  
  An effect plugin can now read what a name imported from a workspace module holds. `SymbolCandidate` gains `valueCall`, the call an unannotated `const` or a module's default export holds the result of, which `@aburi/lang-typescript` fills; `ImportEdge` gains `values`, which the scan fills, for each name a call's receiver imports, with the package export the declaring module's `valueType`, or else its `valueCall`, reaches (`ImportedValue`, `PackageReference`). The scan reads them only where a loaded effect plugin sets `readsImportedValues`, so a scan without one does the same work as before. `CallCandidate` gains `objectTemplateArgs`, the templates an object literal argument's members hold, which `@aburi/lang-typescript` fills. `@aburi/plugin-registry` adds `packagePathOf`, `packagePathOfReference` and `importedReceiverOf`, which read a name back to the package export it reaches, and `spelledArgument`, `spelledMember` and `capSpelling`, which spell a request's URL as `effects-fetch` does.
  
  `effects-fetch` spells its URL through those helpers, unchanged.
- ef577dc: New package `@aburi/effects-fetch` classifies a request made through the Fetch API as `network.http` at `high`: the global `fetch(…)`, the same through `globalThis`, `window`, `self` or `global` where nothing around the call declares that name, `undici`'s `fetch` and `request`, and the `node-fetch` and `cross-fetch` default exports. It follows them through a named, default or namespace import, through what `require` binds, and through a workspace module that re-exports them by name, renamed or whole; a namespace import of such a module and its `export * from` a package are not followed. `derivedBy` is `effects-plugin:fetch:<METHOD>:<url>`: the URL from a string literal, or a template's text with each run of substitutions read as `*` (`/api/invoices/*`), and the method from a string `method` in an object-literal init, `GET` when none is stated (`PUT` for undici's `request` with a `body`), and `*` wherever the source does not say. A function that wraps `fetch` carries the effect to its callers by propagation. `aburi init` now writes `effects-fetch` for a workspace that depends on `undici`, `node-fetch` or `cross-fetch`.
  
  `CallCandidate` gains `templateArgs`, a template literal argument's text around its substitutions, and `objectArgs`, an object literal argument's members with each string value, each left out of a call none of whose arguments it describes; `@aburi/lang-typescript` fills both, and now reads `literalArgs` through the wrappers that keep a value (`"/a" as string`). `ImportEdge` gains `originNames`, which the scan sets beside `origins` for a name a re-export renames on its way out of a package. `@aburi/core` exports `readTemplatePieces`, which reads the first from a template node.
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
- 2239c71: `aburi scan`, and the scans `aburi diff` and `aburi explain` run, keep what extracting each file gave in `cache/extraction/` under the command's output directory, and a later scan takes a file from there instead of parsing and classifying it again, as long as the file, the code that extracts it, the config, and everything its extraction learned from outside the file (the barrels it read through, where the import resolver led its specifiers, the files a relative specifier found) are as they were. The two scans of `aburi diff` share the cache under the command's own output directory, so the base, checked out fresh, takes what an earlier scan of the head kept for the files the two share. What a run writes, prints and exits with is unchanged, at any `--concurrency`, but for what it says about the cache. `--no-cache` on `scan`, `diff` and `explain` neither reads nor writes it. On Aburi's own repository a scan that takes every file runs in 4.5 s, against 11.2 s on one thread and 6.9 s on three workers without it. The GitHub Action's README shows how to keep the cache between runs with `actions/cache`.
  
  The code that extracts is named by the content of the CLI and of each plugin module with every module and asset it loads, packages under `node_modules` by name and version, and never by where it is installed, so a CLI `pnpm dlx` installs afresh on each run takes what the last one kept. A line the import resolver said when an entry was kept is said again only where it still says it. A cache that fails costs time, never the run: a write the file system refuses is said once, `The extraction cache at <directory> could not be written (<code>), so a later scan extracts these files again.`; code that cannot be read to name it, once, `The extraction cache at <directory> is not used: the code that extracts could not be read to identify it (<error>), so every file is extracted.`; an entry that does not read as one is a miss. Entries no scan has used for seven days are removed, at most once a day. At `--log-level debug` a scan says how many files it took from the cache, `scan: <n> of <m> files came from the extraction cache at <directory>`, how many it kept no entry for because the entry would not read back as what extracting the file gave (a log line whose metadata holds a cycle or a BigInt, for one), why it kept no cache, and what pruning removed or could not.
  
  A plugin manifest may declare `capabilities.readsWorkspace: true` when what the plugin gives for a file depends on files it reads by its own means, through `workspaceRoot` or a process that loads the workspace; a scan that loads one keeps no cache. A plugin loaded from no file, such as a `data:` URL, turns the cache off too, since its code cannot be named.
  
  The core's `scan()` takes `cache: { directory, identity }` to keep the cache, and exports `pruneExtractionCache` and `ExtractionCacheSettings`. `FileExtractor` gains the required `settle()`, and `FileExtraction` the optional `fromCache` and `unkept`. The CLI exports `CACHE_DIRNAME` and `extractionCacheDir`, and `LoadedPlugins` gains the required `modules`, the file each plugin was loaded from.
- 8e48d28: A framework plugin can now extend Component detection: `provides.frameworkDetection` maps an npm dependency to one of the plugin's own frameworks (`{ "dependency": "elysia", "framework": "elysia" }`), and can name the frameworks that one is built on (`"implies": ["react"]`, as `nextjs` implies `react`), so a plugin for those is not ruled out of a package recording it. Where `aburi.json` declares no components, a package that depends on it records the framework in `Component.frameworks[]`, which keeps the plugin out of packages that record other frameworks; a declared component, such as each one `aburi init` writes, records only the frameworks it lists, so the plugin's framework is added there by hand. Aburi's own table, now `CORE_FRAMEWORK_DETECTION` in `@aburi/types`, is read first. A dependency it or another plugin already maps to a different framework is a startup error naming both, and so are a dependency written with a version range, an alias or a subpath and a framework id outside `[a-z][a-z0-9-]*`. `aburi doctor` reads the same table: a plugin it reports unused is reported with the packages detection looks for, and a declared component whose `package.json` records a framework its list leaves out, ruling a loaded plugin out of its files, is a warning.
  
  For hosts that embed the packages: `VocabRegistry` has a new required method, `listFrameworkDetection()`, and `scan` refuses a registry without it (`scan-registry-outdated`) rather than failing on the first lookup. `detectComponents` takes a required `frameworkDetection`, so that its Components and `scan` agree on which plugins a Component rules out: pass `frameworkDetectionTable(registry)` for the registry `scan` is given, or `CORE_FRAMEWORK_DETECTION` where no plugin is registered. `frameworksSignalledBy` takes the table as its second argument. `frameworksRecordedAt` returns the frameworks the `package.json` at a component's roots records.
- 903957d: New package `@aburi/framework-react-router` classifies the exports of a React Router (framework mode) or Remix route module: `loader`, `action`, `clientLoader`, `clientAction`, `middleware`, `clientMiddleware`, the component, `ErrorBoundary`, `HydrateFallback`, `meta`, `links`, `headers`, `shouldRevalidate`, and the root module's `Layout`, each as `framework:react-router:<role>`. A module is a route module where it is the root module, the route config in `app/routes.ts` names it (`route`, `index`, `layout` and `prefix`, route objects, and `flatRoutes()`, followed through the config's own bindings), it is a file route of the directory `flatRoutes()` reads (`app/routes/` in a Remix app with no config), or it imports its generated `./+types/` types; where the config holds what the plugin cannot read, a module exporting a data function or middleware is one at low confidence. `derivedBy` names that evidence and each `route-path:<path>` the module is routed at. A loader and an action name what the module's `middleware` export holds, and a client loader and action what `clientMiddleware` holds, with a call to each, so a middleware's effects reach them and removing one is a logic change. Every role counts as an entry point in the report. Component detection now records `react-router` for `@react-router/dev` and `remix` for `@remix-run/dev`, each implying `react`, and `aburi init` writes `framework-react-router` for them, ahead of `framework-react`: `init` now writes the plugin of a framework built on another before the other's.
  
  A framework plugin can name other files of the workspace it reads to classify a file, in the new optional `companionFiles(ctx)`. The core parses each once per file with the language that reads it, hands it to every plugin as `FrameworkClassifyContext.companions` (`CompanionFile`, or `null` where no such file is found), releases the trees after classification, and records each one's content, or its absence, as a fact of the file's extraction, so an edit to a route table extracts again the files that read it and the cache keeps the rest; an extraction whose companion did not parse is not kept. Companion paths are workspace-relative POSIX paths normalised as `FileComponent.root` is, and `null` does not prove a file absent (`ignore` and the size limit give it too). `FrameworkFileContext` is the context `companionFiles` is asked with. `FrameworkClassifyContext.companions` is a required member, so a test or tool that builds the context by hand has to add it (an empty map). `@aburi/core` exports `syntaxTreeRoot`, which reads the root node of a parsed tree, `CORE_IMPLIED_FRAMEWORKS` (Aburi's own rule of which framework is built on which), and `projectRoot`, the directory a framework's conventions are read from: the nearest `package.json`'s, or the Component's root where the Component is rooted below it outside those conventions' directories.
- a566cc7: Add the graph view. `aburi scan --graph` and `aburi diff --graph` write `graph/` into the output
  directory: static files a browser opens from disk, with no server and no network request. It draws
  the Component graph with the effects each Component's Symbols perform, its edges rolling up the
  calls and effects that cross from one Component into another, lists a Component's boundaries with
  every effect each reaches, walks a Symbol's callers and calls a level at a time, traces an effect
  from a route down to the code that performs it, and searches Symbols by name. The view of a diff
  marks each change on its Symbol with the lines `diff.md` gives it, says where a moved Symbol came
  from, and lists the Slices, the removed Symbols and, apart from them, those whose file the head's
  scan did not read. Symbols load a Component at a time, and a caller's only once it is opened, so a
  large workspace opens as fast as a small one.
  
  The view replaces only a `graph/` Aburi wrote: any other is refused with exit 2 before the run
  changes anything. A view is swapped in whole, and a failed swap puts the earlier one back. Every
  scan passes over a view Aburi wrote, so one in an output directory no `.gitignore` covers is never
  read as source.
  
  `@aburi/graph-view` is the new package that writes it. `@aburi/types` exports `headSymbolOf`, the
  Symbol a change leaves in the head. `@aburi/core`'s `scan` takes `passOver`, patterns that
  discovery passes over beside the config's `ignore` without entering the extraction cache's key.
- f133f5c: A call through a receiver declared with an interface or a type alias now resolves, without a language server, to the member every class that implements the type reaches, at `medium` confidence: `this.repo.find(id)` beside `repo: UserRepository` reaches `PgRepository.find` when `PgRepository` is the one class whose `implements` names `UserRepository`, directly or through an interface that extends it. A class that extends it without overriding the member agrees with it, an abstract member gives way to the one subclass that implements it, and a class a test file declares counts only for a caller in a test file. Where the classes reach different members, the call stays unresolved as before.
  
  The TypeScript plugin reports the names a class's `implements` and an interface's `extends` write as the new `SymbolCandidate.interfaces`, which the IR does not carry.
- 13c4fff: New package `@aburi/lang-go` reads `.go` files into the IR with the tree-sitter Go grammar `@vscode/tree-sitter-wasm` ships, under the language id `go` (`go:store/db.go#DB.Exec`). It emits a package's functions, methods named by their receiver's type (`Repo.Save`), structs, interfaces, defined types, aliases, constants and variables, exported by an upper-case first letter; the rules a body states (`if`, `for`, `switch`, type switches, `select`, `panic`, `return`), with `os.Exit`, `log.Fatal*`, `log.Panic*`, `runtime.Goexit`, `goto` and a test's `t.Fatal`, `FailNow` or `Skip*` ending a guard; the calls it makes, with the receiver type a parameter, the receiver, a composite literal, `new(T)`, a declared local, a struct field, a type switch's alias or a type assertion gives, and a call through a map or slice element (`handlers[k](w, r)`) read as the element's; and the imports those calls resolve through. An external test package (`package store_test`) is read apart from the package it tests, so its helpers leave the tested package's calls resolved. An `iota` constant's rule holds the value it takes, so inserting a constant shows on each one it shifts. A comment, a string's quotes, a number's spelling and parentheses that group nothing leave the `syntax` fingerprint where it was, while strings that differ in a byte no UTF-8 sequence takes stay apart. A `go.work`'s `use` directories, or without one every `go.mod` of the tree found past what `.gitignore` excludes while `respectGitignore` holds, become Components named by their module path, each recording the `gin`, `echo` or `fiber` framework it requires; an import path resolves to the package directory of the one of those modules whose path is its longest prefix. A `go.work` that uses no module or a directory without a `go.mod`, and a `go.mod` or `go.work` with a quote or a block left open, fail detection naming the file and line. `aburi init` now writes `lang-go` for a workspace whose sources are Go.
  
  `LanguagePlugin`'s `moduleLayout` may declare `directoryPackage: true` in place of a directory module, for a language whose package is a directory: `@aburi/core` then reads the files of the language directly in one directory as one module, so a name another file of the package declares resolves without an import, a method declared apart from its type is the type's member, and a name two files declare is `ambiguous`. `ParseResult.separatePackage` names the package a file declares apart from its directory's, which the call graph keys apart, and a value that is not a non-empty string without NUL withdraws the file with `separate-package-malformed`. A method two declarations give one type is now `ambiguous`, with both recorded, when a call reaches it through its receiver's declared type or an embedding struct, where it was left as `local-scope` or `no-match`. A Component's id is taken from a Go module path's last element, or the one before a major version's `/vN`. `**/*_test.go` joins the default `testFiles`, and LSP enrichment opens `.go` files under the language id `go`.
- a93671b: New package `@aburi/lang-python` reads `.py` files into the IR with the tree-sitter Python grammar `@vscode/tree-sitter-wasm` ships, under the language id `py` (`py:app/models.py#User.save`). It emits modules' functions, classes, methods, module-level assignments and type aliases, with their decorators as written, exported by `__all__` or else by a leading underscore; the rules a body states (`if`/`elif`, `raise`, `return`, loops, `try`, `match`, `assert`), the calls it makes with the receiver type an annotation or a constructor call gives, and the imports, relative and absolute, those calls resolve through. A docstring, a comment and parentheses that group nothing leave the `syntax` fingerprint where it was. An absolute import resolves against the importing package's root, the project's and each workspace member's root and their `src`; uv (`[tool.uv.workspace]`) and Hatch (`[tool.hatch.envs.<env>.workspace]`) workspaces, and a repository holding two or more Poetry projects, become Components through the plugin's workspace detectors, each recording the `django`, `fastapi` or `flask` framework its dependencies name. `aburi init` now writes `lang-python` for a workspace whose sources are Python.
  
  `LanguagePlugin` gains `moduleLayout`, the file extensions (one at least) and directory module (`__init__`, where ECMAScript has `index`) a path-relative import of the language is probed with; one Aburi cannot read ends the scan as `scan-plugin-misconfigured`. `@aburi/core`'s `ResolveCallGraphInput.fileExtensions` is replaced by `moduleLayouts`, a map from language id to layout in which a language left out is laid out as ECMAScript: a caller that passed `fileExtensions` passes the layouts instead. A workspace package's npm name is read only in a file of a language with the ECMAScript layout, so Python's `import config` draws no Component edge to an npm package `config` and is resolved by its own resolver.
  
  An `ImportEdge`'s `namespaceBinding` may be dotted, as Python's `import a.b` binds `a` and reaches `a.b` through it: a call reads the module where its target spells every segment of the binding. A new `bindsIn` names the Symbol an import binds for alone, as Python's import inside a function does, and the edge is read only from inside it. Two edges may bind one local, as Python's `from a import b` writes the name `a` declares and the submodule `a.b`: the named reading holds where `a` declares `b`, and the submodule only where it does not and is a workspace module. Call resolution, the origins and values handed to effect plugins, and `@aburi/plugin-registry`'s `importBindingOf` and `packagePathOf` read the pair so; `isSubmoduleReading` of `@aburi/types` tells the two edges apart, and the new `importBindingOfPath` reads a dotted name through the binding that spells most of it. An edge whose `namespaceBinding` or `bindsIn` is not a string withdraws its file with `import-edge-malformed`, naming the plugin.
  
  `@aburi/core` exports the `findWorkspaceManifests` and `resolveMemberPatterns` its own detectors use; `findWorkspaceManifests` never enters `node_modules`. `WorkspaceDetectionContext` gains `log`, where a detector says what it passes over (`detectManagers` takes a `logger`, and `aburi scan`, `aburi init` and `aburi doctor` report what it says), and `ImportResolverContext` gains `respectGitignore`. A workspace root is found by parsing `pyproject.toml` (a uv or Poetry table, or a Hatch environment's workspace, however its keys are written) and `hatch.toml`. A Component too small for any language to reach the census threshold is given every language it holds, where it was given TypeScript before, and `aburi doctor` does not warn of those. LSP enrichment opens `.py` files under the language id `python`.
- 5d9af31: New packages `@aburi/effects-pino`, `@aburi/effects-winston` and `@aburi/effects-otel` drop every call into pino (`pino`, `pino-http`, `nestjs-pino`), winston (`winston`, `logform`, `winston-transport`, `winston-daily-rotate-file`, `nest-winston`) and OpenTelemetry (`@opentelemetry/api`, `@opentelemetry/api-logs`), and every call on a logger, span, meter or instrument they hand out, from `effects[]` and `calls[]`, so a change that only adds logging or tracing leaves a method's calls as they were. A receiver is placed by the type it is declared with, a class of the workspace's own that extends one, the call that made it (`pino().child({ … })`, `logger.startTimer()`, `meter.createCounter("c")`), or what a name imported from a workspace module holds; failing those, by a name that says what it is (`logger`, `auditLog`, `span`, `requestCounter`) beside a method that object has, in a file that imports the library or anything from a workspace module that does. A name an import binds is never placed by its name, so a workspace wrapper imported from a module beside the library, a namespace import and another package's `logger` keep their calls. They classify nothing and declare no effects. `aburi init` now writes each for a workspace that depends on one of those packages.
  
  `EffectPlugin` gains `dropsCall(call, ctx)`: a plugin answers `true` to drop a call as drop-list category C, for a receiver no `dropCallees` prefix can name. It is asked after `config.keep` and the prefixes, before any plugin classifies the call, of every call but one of a workspace method; it is held to `classify`'s contract and budget, and an overrun lands in `stats.effectClassifyTimeouts[]`, whose warning now reads `N effect-plugin classify() or dropsCall() call(s) ran past the per-call budget; their answers were kept.` A Promise fails the scan with `scan-plugin-misconfigured`; a throw, or an answer that is not a boolean, reads as `false`, so the next plugin is asked and a call none drops is classified. The scan warns once per plugin, apart from its `classify` failures, `Plugin <name> threw deciding whether to drop <target> at <file>:<line>: <error>. Read as false; the next plugin is asked.`, counts them among its incidents on a line of their own, and lists each in `ScanResult.classifyFailures`, whose entries now name the `method`, one of `EFFECT_PLUGIN_CALL_METHODS` (`classify` or `dropsCall`). They stay out of `stats.effectClassifyFailures[]`: a drop left undone keeps a call and loses no effect. `@aburi/core` exports `dropsCallWithTimeout`, and `DropCFilter.shouldDropCall` is removed: the scan asks `keeps(call)` before every drop rule, a plugin's `dropsCall` included, and `prefixDrops(call)` after it, so a caller composes the two. `@aburi/plugin-registry/library-calls` exports `isLibraryCall` and `LibraryModel`, which read a call as a library's from a model of the roles its objects play and what each member gives back.
- 9aa8fc0: `diff.nameSignatureThreshold` in `aburi.json` sets the score a renamed or moved Symbol must reach for `aburi diff` to pair it by name and signature, in place of the automatic threshold that follows the member name's length (1 for one token, 0.95 for two, 0.85 for more): `{ "diff": { "nameSignatureThreshold": 0.75 } }`. It takes a number from 0 to 1 in hundredths, and `null`, the default, keeps the automatic threshold; a value with more decimal places is a config error naming `/diff/nameSignatureThreshold` and the two hundredths either side of it. Only that stage moves: a one-word name and a Symbol with no signature are still not paired by name, and logic-fingerprint pairing keeps its own bar. At 0.5 or below the stage compares every pair of Symbols of a kind, since two names sharing no word can then pair, and a configured threshold that leaves more than a million candidate pairs is refused with `name-signature-candidates-exceeded` (exit 2) rather than running out of memory. A diff paired under a configured threshold records it in `diff.json` as `matching.nameSignatureThreshold`, and `diff.md` says so under the Summary. `buildDiff` takes it as `nameSignatureThreshold` and refuses a value it would have to round with `invalid-name-signature-threshold` before any stage runs; `nameSignatureThreshold` in `@aburi/diff` reads it as the fraction `matchStageNameSignature` takes, and `thresholdInHundredths` in `@aburi/types` is the check the config and the diff share. `aburi diff --base/--head` now reads the config even when `--output-dir` is given, so a config that is invalid, does not parse, or that `--config` names and is missing is exit 2 there too.
- ca63901: Add `output.format`, `output.compact`, `output.mermaid` and `output.emoji` to `aburi.json`. `format` and `compact` stand in for `--format` and `--compact` when no flag is given, and the new `--no-compact` overrides a `compact: true` for one run. `mermaid: false` lists the Component dependencies of `workspace.md` without a Mermaid graph, and `emoji: false` names every section of `diff.md` in words alone: its heading, the Overview, the size cap's note, the section named beside an entry written elsewhere and a generated file's count of dropped changes. The ⚠ of a badge or warning stays.
  
  `aburi diff` now reads the config with IR files and `--output-dir` too, since the config decides what the report holds: a config there that does not parse or is invalid fails the run with exit 2. The scans of a ref diff and of `aburi explain` keep their IR whatever `output.format` says, and `aburi explain --no-rescan` names a config's `"md"` format when it finds no IR. The MCP server asks every scan and diff for both formats, so a config that leaves one out does not leave a tool without its answer.
  
  `projectDiff` takes `emoji` and `projectWorkspace` takes `mermaid`, both defaulting to `true`.
- c9ec800: Renaming a class field no longer files every method that reads it as a logic change. `aburi scan` now writes the data members each kept class declares as `Symbol.fields`, each `{ name, text, static? }` with its declaration in canonical text; no fingerprint reads them. A language plugin sets them as `SymbolCandidate.fields`, and `@aburi/lang-typescript` lists a class's properties, auto-accessors and constructor parameter properties. `aburi diff` writes `delta.logicRenames` on every changed pair: the renames that alone account for its logic change, each `{ kind, from, to }`. A `field` is a class's data member read as `this.<name>`, taken where the class declares the old name in the base alone and the new one in the head alone, alike but for the name, no member reads the old name any more or read the new one before, and the members line it up with the new name and with no other. A `symbol` is one the diff paired under another name, read as `this.<name>` by its class's members, or by its bare name where every call by that name resolves to it on both sides and no parameter binds it. A `parameter` is one renamed in place in its signature. The rename has to reproduce the head's rules, effect targets and middleware exactly, names inside strings, templates and regular expressions left as written, so a body that also changed, or that starts reading another field or variable, is still a logic change. `diff.md` lists those changes in a folded `🏷 Rename-only changes` section with the renames on each row, the Slice View reads them as `renames only`, and `--fail-on logic-changed` leaves them to the new `logic-changed:renamed`, printing on stderr the ones it did not count. `logicChangedOnlyByRenames` in `@aburi/types` is the one test the report and the gate share.
- cf72ca1: A field made optional, a union that took one more value, or a DTO that lost a property is now a change `aburi diff` reports, where before every interface, type alias and class of fields was dropped with zero fingerprints and stayed `unchanged` whatever its members became. A language plugin may implement `describeShape`, which `@aburi/lang-typescript` does: the scan records the members of a Symbol's data shapes as `Symbol.shape` (`{ name, text }`, normalized and sorted) and hashes them into `fingerprint.shape`. A dropped data model carries them beside its three zero fingerprints, and so does a kept Symbol an interface is merged into, as `interface Invoice` beside `namespace Invoice { … }` or a class of behaviour, beside its own three. The diff compares that hash, sets `delta.shapeChanged`, and lists the members added, removed or written otherwise in `delta.shape`; the pair is `changed`, or `moved+changed` where it also moved. `diff.md` writes these under a folded `## 🧬 Type changes` after Logic changes, as `- member amount: number` / `+ member amount?: number` lines, each entry with a **Named by** line counting the head's signatures that name the type, and the **Entry points** above them. `--fail-on shape-changed` gates on them alone; they count under `changed` as well, so a gate meant for code alone writes `api-changed,logic-changed`. `aburi explain` lists a Symbol's members and their hash.
  
  A `describeShape` answer that is neither null nor a list of string `name` and `text` pairs withdraws its file with `code: "shape-malformed"`, naming the plugin and the Symbol, and `readIR` refuses a Document whose `fingerprint.shape` is not the hash of its `shape`.
  
  A base IR written before this release carries no shape, so comparing it with a new head reports every Symbol that declares a data shape as changed, each member added, and `diff.md` says so beside them. The canonical spelling of a class field written with `!` loses the space before it (`createdAt!: Date`), which reaches the rule text, and so the `logic` fingerprint, of a function that returns a class expression holding such a field: against an IR stored by an earlier release, that function reports a logic change. A `base..head` diff scans both sides with one release and is unaffected.
- 0f3efd6: A language plugin can now detect its language's workspaces. Its manifest declares `provides.workspaceDetectors` (`{ "tool": "cargo", "markers": ["Cargo.toml"] }`), and Component detection asks its new `detectWorkspaces(ctx)` about each declared tool whose marker files the workspace root holds. Each member it answers becomes a Component, named by what the plugin read or else by its directory, with the `publicApi` and `frameworks` it carries; a member at the directory of a package Aburi detects merges with it, and the tool is recorded in `workspace.managers[]`. Aburi's own pnpm, `package.json` workspaces, turbo and nx detectors run through the same contract, and a tool one of them, or another loaded plugin, already detects is refused at startup as a `duplicate-id`. `aburi scan` and `aburi doctor` ask on every run, and `aburi init` asks the catalog's language plugins installed at the workspace root, warning instead when they cannot be loaded. A detector that throws (`workspace-detector-failed`) or answers something Aburi cannot use (`workspace-detector-invalid`) ends either command at exit 3, naming the plugin. `@aburi/types` exports `WorkspaceDetector`, `WorkspaceDetectionContext`, `DetectedWorkspace` and `WorkspaceMember`, and `CORE_WORKSPACE_TOOLS`, the tools Aburi's own detectors record, which `VocabRegistry` refuses a plugin to declare.
- 64efa22: A call into a workspace package by its name now reaches the package's sources when its manifest
  names only built output the scan does not read (`"exports": "./dist/index.mjs"`). The scan follows
  each such file to the source it is built from: first the one the language plugin's build
  configuration says, through the new optional `ImportResolver.sourcesOf`, which the TypeScript
  plugin answers from the nearest config's `outDir`, `declarationDir` and `rootDir`; then, at
  `medium` confidence, where such sources are commonly kept (`dist`, `build`, `lib` or `out`
  replaced by `src`, then by the package's directory, a format directory such as `esm` dropped too,
  the output's extension left for the probe). A call through a workspace package's name that still
  reaches no file is bucketed `no-match` instead of `external`, so it stays in the census's
  reachable rate. A Component's `publicApi` entry naming such a file is written as the source it is
  built from, so `packages/core/dist/index.mjs` and `packages/core/dist/index.d.mts` become the one
  entry `packages/core/src/index.ts`; a diff whose base IR an older version wrote reports that
  Component's `publicApi` as changed once.

### Patch Changes

- 735c1d5: New package `@aburi/lang-rust` reads `.rs` files into the IR with the tree-sitter Rust grammar `@vscode/tree-sitter-wasm` ships, under the language id `rs` (`rs:src/shapes.rs#Shape.area`), and is the first plugin to write the `fp:` vocabulary. It emits a crate's functions, the methods its `impl` blocks and traits declare, named under the type (`User.save`), structs, unions, enums, traits, aliases, constants, statics, inline modules and `extern` functions, with the visibility `pub`, `pub(crate)` and the like give and each attribute as a decorator. An enum is `fp:adt:sum`, `fp:adt:product` or `fp:adt:enum`, its variants its signature, so adding one moves its api fingerprint, exported or not; a function whose body is one `match` is `fp:match`, or `fp:match:exhaustive` when its arms name every variant of an enum the module declares or of `Option` or `Result`; an `async fn`, or one returning a `Future` or a `Stream`, is `fp:effect:future` or `fp:effect:stream`. A body's rules are its `if`, `if let`, `let … else`, `match` and each arm, loops, `return` and tail values, `panic!` and the assertion macros; a `match` whose arms name distinct variants is read in variant order, so reordering those arms leaves `logic` where it was. Calls carry the receiver type `self`, a parameter, a struct literal, a constructor, a declared local or a struct field gives, and resolve through `use`, `mod`, `crate::`, `self::`, `super::`, `::` and crate-name paths, across a Cargo workspace's packages, from the root of the target Cargo compiles each file into and as the package's edition reads a bare path, so a dependency's name stays the dependency's where a module of the crate shares it. A comment, a string's escapes or raw form, a number's spelling and parentheses that group nothing leave the `syntax` fingerprint where it was. A Cargo `[workspace]`'s members, or without one every package of the tree, become Components named by their `package.name`, each recording the `axum`, `actix`, `rocket` or `warp` framework it depends on; a `Cargo.toml` the search of the tree finds that Cargo would refuse, TOML that does not parse or a key of the wrong shape, is passed over with a warning, and both that search and the resolver's honour `.gitignore` as `respectGitignore` says. `aburi init` now writes `lang-rust` for a workspace whose sources are Rust.
  
  `@aburi/core` resolves a call through a receiver whose type is an enum to the method the enum declares (a function of a TypeScript namespace merged into the enum is no member of its values), and through a trait to the enum that implements it, as it does for a class; a target whose head an import binds is read through that import even when the head is `super`, which Rust's `super::f()` writes for the module above. LSP enrichment opens `.rs` files under the language id `rust`.

## 0.10.0

### Minor Changes

- ae4b332: Read a Next.js `redirect()`, `permanentRedirect()`, `notFound()`, `forbidden()` or `unauthorized()` as an exit, so `if (!session) redirect("/login")` is a guard and removing it is a logic change, as removing `if (!session) throw …` already was.
  
  A plugin manifest may now declare, under the optional `provides.exitCalls`, functions a module exports that never return to their caller: `{ "module": "next/navigation", "exports": ["redirect", …] }`. `VocabRegistry.isExitCall(module, exported)` answers for every registered manifest. `@aburi/lang-typescript` reads a call through the import that binds its callee (a named, aliased or default import, or a member of a module bound whole by `import * as nav` or `import nav = require(…)`), and an `if` whose consequence makes such a call is a guard. A local of the same name is not one. `@aburi/framework-next` declares the five functions from `next/navigation`.
  
  Whether such an `if` is a guard or a `branch` depends on the plugins a scan loads, so adding or removing `@aburi/framework-next` moves `logic` for the Symbols that make these calls. On a large App Router codebase, dozens of guards appear, most of them in pages. An `aburi diff` against an IR an earlier version wrote reports their logic as changed; one that scans both sides with this version does not.
  
  `@aburi/lang-typescript` now needs a host whose plugin registry has `isExitCall`, so update `@aburi/cli` together with it. Under an older CLI the scan ends as the plugin initializes, with `plugin-init-failed` and exit code 3, rather than withdrawing every file whose body calls an import.
- ca0440b: Leave a call through a local to the local, end the search at a package outside the workspace, and read path aliases wherever a scan reads a file's imports.
  
  - A call whose leading name a local declares no longer links to a declaration of that name in the module or behind an import. That covers a nested function, a `const`, a block's binding, a callback's parameter and a `catch` binding. What a namespace declares, a class's own name in its body and a function expression's own name where the module's `const` of that name holds it are still the module's. `CallCandidate.localHead` marks such a call, and `@aburi/lang-typescript` sets it. The resolver treats a marked call as it treats a call through a parameter: `resolved` stays `null`, bucketed `local-scope`, and the caller takes none of the namesake's effects. A type the local is declared with still resolves the call.
  - A qualified call through a named import or a top-level `require` of a package outside the workspace ends the search there, bucketed `external`. `Logger.log()` through `import { Logger } from "@nestjs/common"` or `const { Logger } = require("winston")` no longer reaches a workspace class `Logger` with a `log`, nor its effects. Component and workspace scope are still searched through a workspace package's name that maps to no file the scan read, as when its manifest names only built output, and through an alias with no package name (`@/lib`). `resolveCallGraph` takes the names as `workspacePackageNames`.
  - A path alias the language cannot read, such as a bundler's alias or `paths` in a tsconfig only `references` reach, reads as a package outside the workspace. `aburi scan` now warns once for each such specifier whose calls a workspace Symbol shares the spelling of, with the number of calls, since `external` is left out of the census rate. `resolveCallGraph` returns them as `foreignNamesakes`.
  - A file's bare specifiers are mapped through the language's import resolver whenever something reads the answer. Before, that happened only for a file that made a call or re-exported. Now it also happens for a file declaring a class's `extends`, a variable's type or a function's return type, and for a file in a Component. So a subclass, an annotated `let` or a typed function in a file that makes no call binds its type through a path alias.
  - An import through a path alias, or a path under `baseUrl`, that maps to a file the scan read draws a `via: "import"` Component edge to the Component holding that file, as a relative import of it does. That holds for a dynamic `import()`, an alias asked for with a query (`?raw`) and a file whose parse ran out of time. In an nx workspace, projects import each other only through such aliases, lazy routes included, so the Component graph now has their edges.
  
  On the pinned `cal-com` checkout, 20 calls stop resolving. 18 of them linked to a namesake the local hides, the caller itself among them. The unresolved buckets move from local-scope 5142, external 76950, dynamic 1787, no-match 16446 to local-scope 29110, external 66013, dynamic 1367, no-match 3855, since a call through a local now buckets as one through a parameter does. No fingerprint moves, and no specifier draws the warning.
- fabdd17: Give the value `export =` makes a module a Symbol. `export = function handler() {}` and `export = class UserService {}` are named by their own names, with the class's members, unless the module binds that name to something else; an anonymous one, or one whose name is taken, is `<default>`; a call handed a function is the `<default>` const `export default` gives it; any other value, such as `export = { find() {} }` or `export = Routes.handler`, is a `<default>` const holding the calls of the functions it holds; and `export = handler` makes `handler` public. Each carries the new `derivedBy` entry `export-assignment`, which `@aburi/types` exports as `EXPORT_ASSIGNMENT_DERIVED_BY` and which names the module's export `export=` for the api fingerprint, so the statement becoming `export default` is an api change. `export = h` of an import gives no Symbol: the import's edge re-exports it as `export=` (`@aburi/core` exports the name as `EXPORT_ASSIGNMENT_NAME`). Before, the statement extracted nothing, so the module's only export was in no Symbol and an edit to it reported nothing.
  
  A call reaches the value through `import h = require("./m")`, `const h = require("./m")`, `import * as h from "./m"` (as TypeScript types it without `esModuleInterop`), a member of any of them (`h.of()`), and a default import, and through a module that re-exports it with `import h = require("./m"); export = h`. A module that writes `export =` is never read by name, so a member the value does not hold is `no-match` rather than a function of that name the module declares beside it, whether the value is dropped, an object literal or a module the scan could not read. An effect plugin is no longer asked about a method of a class behind `export =`, as it is not about one behind `export default`. `export default h as T` of an import now re-exports `h`, as `export default h` does.
  
  What a module exports is now read with its dropped declarations, as an export clause's already was, so two `export *` targets that both export a name disagree on it even where a drop rule removed one of them, and a call through the barrel is `ambiguous` instead of reaching the other.
  
  When an interface or a type alias is written above a function, a binding, an enum or a namespace of its name, that declaration now leads the merged Symbol, as a class already did, and an enum leads a namespace written above it: what exists at run time leads what only adds to it or describes it. `export type User = ReturnType<typeof User>` above `export const User = make(…)` is a `const` that keeps its calls instead of a type alias dropped with them, and `User()` resolves to it. A namespace, though it may hold only types, leads an interface it merges with wherever either is written. `kind` is read by the api fingerprint, so against an IR an earlier version wrote, each Symbol whose lead changes kind reports one api change.
  
  A field holding a function now carries its type annotation and its `=` in its normalized string, so editing the annotation, or rewriting the field as a method of its name, moves the member's `syntax` and not only its class's. Against an IR an earlier version wrote, every field holding a function reports a syntax-only change once.
  
  `export default abstract class { … }` and a `static` index signature in a class body parse clean, with whitespace or comments between the tokens: the grammar refuses both modifiers, so the file is reparsed with them blanked, and the normalized string keeps them. `abstract` with `class` on the next line still reports, as `tsc` reads no modifier there, and so does a `static` index signature outside a class body. Before, the default export lost every Symbol of its file, and the index signature left a parse error in its class.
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
- 776375b: Keep an abstract method and a function or method declared under `declare` instead of dropping it as `empty body`, so a change to the signature it declares is reported under API changes. None of them may be written with a body: the signature is all it declares, and it is what a subclass or a caller is checked against. A function or method whose body is `{}` is still dropped.
  
  A call reaches an abstract method as the type checker binds it: `this.find()` in a member of `abstract class Repo` and `repo.find()` through `repo: Repo` resolve to `Repo.find`, so its callers are listed beside an api change to it. A function or method under `declare` says the value is defined elsewhere, so no call resolves to it: the call goes on to the implementation another file declares, or stays unresolved, as it did while the declaration was dropped.
  
  `@aburi/types` exports the two `derivedBy` entries as `ABSTRACT_DECLARATION_DERIVED_BY` and `AMBIENT_DECLARATION_DERIVED_BY`.
  
  On the pinned `cal-com` checkout, 8 abstract methods are kept that were dropped before. Three calls that ended `dynamic` now resolve to one of them, and no other Symbol's fingerprint moves. An `aburi diff` against an IR an earlier version wrote reports the 8 as no longer dropped.
- df8cbc5: Read the conditions and values a body decides on into its `logic` fingerprint. Three rule types join the IR's `Rule.type`: `branch`, an `if` whose consequence does not leave early, by its condition (`if (user.isAdmin) openVault(user)`); `case`, a `switch` clause by its label, `default` for the default clause; and `value`, what a declaration holds rather than computes: a constant's initializer (`export const TIMEOUT_MS = 5000`), each entry of an object a constant holds that is not a Symbol of its own, and each member of an enum. A `loop` rule now carries its header as `condition`: a `while` or `do` loop's condition, or everything between a `for` statement's parentheses (`let i = 0; i < n; i++`, `const x of xs`). So `if (user.isAdmin)` → `if (!user.isAdmin)`, `i < n` → `i <= n`, `case "admin"` → `case "guest"`, `TIMEOUT_MS = 5000` → `5` and a changed, removed or reordered enum member or object key are logic changes, where before they were syntax-only and passed `--fail-on logic-changed`. A value that holds a function, a call, a `new` or an `await` anywhere in it is no `value` rule: what a call is handed moves `syntax` alone, in a constant as in any body.
  
  The Markdown report writes the new rules as `branch: …`, `case: …`, `value: …` and `loop: … (for)`, and the folded Syntax-only section's summary now says its Symbols were `edited outside the API, rules, effects and middleware` rather than that nothing changed: an operator outside a rule, which function a call outside a rule calls, an `await` and a `break` that lets a `case` fall through still move `syntax` alone.
  
  `logicNamesNothing` reads a `value`, `loop` or `branch` rule as naming nothing, since `true`, `const item of items` or `enabled` recur across unrelated declarations, and the diff groups such a Symbol by its shape, `logicShapeFingerprint`, a new export of `@aburi/core`: its declared values left out and every other rule's text removed. So a constant whose value changed, an enum that gained a member, and a body of branches whose condition changed still pair by name when they move file, while a deleted body of branches no longer pairs with an unrelated one added elsewhere.
  
  The `logic` fingerprint moves once for every Symbol that has one of these rules, with no change to its source: 23% of the kept Symbols on the pinned `cal-com` checkout and 13% on `express`. An `aburi diff` against an IR an earlier version wrote reports them as changed; one that scans both sides with this version does not.
- fd6175a: Reach no value through a type-only import, resolve a call through a non-null assertion, and count a member a module keeps to itself only where its values can be.
  
  - `ImportEdge.typeOnlyLocals` names the locals an import binds as a type alone, and `@aburi/lang-typescript` sets it for `import type { X }`, `import { type X }`, `import type * as ns` and `import type x = require()`. A call through such a name no longer resolves to the declaration the import names, nor to a namesake elsewhere, such as a class `Repo` another module declares when the import names an interface `Repo`: it stays `null`, bucketed `no-match`, or `external` where no declaration the module can hold a value of names the member. A package the import names no longer makes the call `external` by itself, since the import binds no value of it. A type the import binds still types a receiver, so `repo.save()` beside `repo: Repo`, and a call on what `getRepo(): Repo` returns, resolve to `Repo.save`, and a value import beside it (`import { type X, make }`) still binds `make`. The edge is otherwise unchanged, so Component edges and the effect plugins that gate on a file's imports read it as before.
  - The call resolver reads a target without the non-null assertions written after its segments, in every scope, so `helper!()`, `svc!.save()`, `ns!.helper!()`, `Repo!.save()`, `this!.save()` and `this.save!()` resolve as they would without the `!`. The IR's `target` keeps it. `@aburi/lang-typescript` reads a receiver through the assertion too, after the receiver or after the member called: `this.events!.emit()` and `this.events.emit!()` beside `events?: EventEmitter2` carry `receiverType`, `managers!.manager!.stop()` and `manager.stop!()` through an import carry `importedReceiver`, `make()!.run()` and `s!.run()` carry `receiverCall`, and `this!.make()` carries the `thisBinding` that `this.make()` does, so the LSP pass hints both alike.
  - A qualified call whose member is named only by declarations a module keeps to itself is now `external` in a module that cannot be handed a value of them. A member of a top-level declaration its module does not export, and a non-exported top-level name, count toward the reachable calls only in that module, in the modules that import it, and in those that import a module re-exporting from it through any chain of re-exports. `export type { Heap }` exports no value, so `Heap` stays the module's own; `export default Heap` and `export { Heap as H }` export it. A module that marks no export, as one publishing through `module.exports` or `exports.x` does, keeps none of its names to itself, and a member of an exported declaration still counts everywhere, so the estimate still errs both ways, as the census docs now say. One private `push` or `join` used to keep every unresolved `items.push()` and `parts.join()` of the workspace out of `external`.
  
  Against the build before this change, on the pinned `nest` checkout 9 more calls resolve, all through `!` (`this.socket!.on()`, `wrapper!.getInstanceByContextId()`), 6 of them from `dynamic` and 3 from `local-scope`. On `cal-com` resolution does not change, and 77 calls move to `external`, 55 from `dynamic` and 22 from `no-match`, so the reachable rate moves from 42.00% to 42.05%. On `hono` 3 calls move to `external`, 2 from `dynamic` and 1 from `no-match`. On this repository 427 calls move to `external`, 401 from `dynamic` and 26 from `no-match`, and the reachable rate moves from 67.66% to 68.72%. No Symbol's fingerprint moves in any of the four.

## 0.9.0

### Minor Changes

- bf74231: Resolve a call through a barrel's re-exports. `format()` through `import { format } from "./lib"`, where `lib/index.ts` writes `export * from "./format"`, `export { total as format } from "./math"`, `import { format } from "./format"` with `export { format }`, or `export { default as format } from "./format"`, now reaches the declaration at `high` confidence, through any chain of barrels and relative or `tsconfig.json`-mapped specifiers, and so does an alias, a default or a namespace import of the barrel, and `ns.f()` through `export * as ns from`. A name two `export *` disagree on, a namespace among them, is bucketed `ambiguous` with its declarations, a dotted call through it included whichever of them declare the member, and a chain that leaves the workspace through a package's specifier is bucketed `external`. `export type *` and type-only re-exports lead nowhere. A field typed with a class a barrel re-exports resolves its calls the same way.
  
  `ImportEdge` gains `reexportsAll`, which the TypeScript plugin sets on the edge of a value `export * from`. `resolveCallGraph` takes `moduleFiles`, every file the scan read by language, so a specifier that names a barrel holding no Symbol reaches it; the scan passes them, and maps the bare specifiers of a file that re-exports as it maps those of a file that calls.
  
  On the pinned benchmark repositories, checked out without their dependencies installed: `nest` resolves 2,094 more calls (3,708 → 5,802), `tanstack-query` 2,233 (4,874 → 7,107), `zod` 1,179 (3,709 → 4,888), `trpc` 841 (2,225 → 3,066), `hono` 655 (4,371 → 5,026), `zustand` 449 (342 → 791), `cal-com` 207 and `shadcn-ui` 87; `express` is unchanged.
  
  A caller whose calls now resolve picks up its callees' effects as propagated effects, so its `logic` fingerprint moves with no change to its source. An `aburi diff` against an IR an earlier version wrote reports those callers as changed; one that scans both sides with this version does not.
- f5ab13e: `aburi diff <base>..<head>` now reads a `tsconfig` package's path aliases on the base side as it does on the head side. The base is checked out without `node_modules`, so an `extends` entry naming a package, such as `@repo/tsconfig/base.json`, found no config there, and every decorator imported through one of its aliases from a barrel re-exporting `@nestjs/common` read as `confidence: medium → high` although nobody changed it.
  
  The base scan now passes the head's workspace root as `installedRoot`, a new optional field of `ScanInput` and of `ImportResolverContext`. The TypeScript resolver looks a package the base lacks up in the head's `node_modules`. A workspace package the head's install links there is read from the base's own copy, so the base's revision of the shared config applies; a package installed from a registry is read as the head has it installed.
  
  A package entry in `extends` is also read where its links lead, as `tsc` reads it, on either side: the relative `paths` of a linked workspace package's config resolve among that package's sources rather than under `node_modules`, and a broken one is warned about once, by the name of its sources. A relative entry is read where it is written, as `tsc` reads it, so one through `node_modules` resolves its relative values there on both sides alike. The workspace root and the installed root are compared as their links lead, so a root reached through a symlink, a junction or a temporary directory that is itself a link reads the same and names a config in a warning by its path in the checkout. A config whose links cannot be followed for another reason than its absence is read where it is written, with a warning saying so.
- f8f49e2: Name a logic change that only reorders a Symbol's effects. `SymbolDelta` gains `effectsReordered`, true when the locally detected effects both sides hold appear in a different order, each read by its target as the `logic` fingerprint reads it; propagated effects, which the fingerprint reads sorted, are left out. The `logic` fingerprint reads effects in source order, so swapping `await prisma.account.update(…)` and `await prisma.audit.create(…)` moved it while every effect paired and `delta.effects` held nothing: the report said `logic fingerprint changed; no field-level detail was recorded`, and `--fail-on logic-changed` tripped with nothing to say why. The report now writes ``- effects reordered: db.write `prisma.account.update`, db.write `prisma.audit.create` → db.write `prisma.audit.create`, db.write `prisma.account.update` `` after the effect rows. The field is optional in the schema so older diffs stay valid, and this version always writes it, `false` included.
- ea002cd: Let a framework plugin add the calls a framework makes on a Symbol's behalf that its body does not. `SymbolClassification.calls` lists them, each a `target` and the 1-based `line` the reference is written on, and `@aburi/core` appends the winning classification's to the Symbol's `calls[]`, after the body's calls on a line both share. They skip the Category C drop and the effect plugins, since no call is written there with arguments to classify, and resolve as the body's calls do: the callee's effects propagate to the Symbol, the Slice View joins the two when those effects change, and `aburi explain` lists the Symbol under the callee's Called by. A dropped Symbol carries none.
  
  `SyntaxNode` now declares `startPosition`, which `asSyntaxNode` checks, so a framework plugin can read the line a node is written on. A language plugin whose nodes carry no numeric `startPosition.row` now hands framework plugins no node they can read, so its Symbols go unclassified.
- 0d77020: Mark the Symbols of a generated file with `inGeneratedFile: true`, and count their calls apart. A file is generated when one of the comments it opens with says so: the `@generated` tag, `this file` or `this code` said to be (auto-)generated, or a header's `Generated by …` beside `do not edit`. Such a file is scanned as before, its calls resolved and its effects propagated, but `stats.callResolution.generated` holds the census of its calls, and the census line `aburi scan` and `aburi diff` print counts the authored code and ends with the generated files' calls. `@aburi/types` exports the census's type as `CallCensus` and the authored census as `authoredCallCensus(stats)`.
  
  `aburi diff` reports the changes of generated files on one line, in a last `⚙ Generated files` section, instead of in the sections above it: each file with its changes counted by status, an `unknown` change with the skip that made it, and the count of their edges. The Summary line counts them as `· N in generated files`. A generated test file goes there too, so it leaves `🧪 Test files` and `· N in test files`. `--fail-on` still counts every change of a generated file.
  
  The integrity check now refuses a document in which the Symbols of one file disagree on `inTestFile` or on `inGeneratedFile`.
- d332a2e: The IR records the grammar each language plugin parses with, in place of `pending@0.0.0`. A lang manifest declares it as `grammarRevision: "<grammar-package>@<MAJOR.MINOR.PATCH>"`, which the manifest schema, the registry and `scan()` hold to that form. A lang manifest that declares none is recorded as `<name>@<version>`, without build metadata. `@aburi/lang-typescript` declares `@vscode/tree-sitter-wasm@<version>`, the package its build copies the `.wasm` grammars from. `@aburi/types` exports `GRAMMAR_REVISION_PATTERN`. A lang manifest's `version` then stands for its grammar, which holds only while it changes with every grammar change, and `scan()` refuses a plugin whose fallback would be off the form. When `aburi diff --base <ir> --head <ir>` finds a plugin recording another grammar revision on each side, its plugin-set warning now adds that every Symbol parsed by that plugin can read as a syntax-only change under the other grammar.
  
  An IR saved by an earlier release records `pending@0.0.0`, so the first `--base <ir> --head <ir>` diff of it against a new one shows that warning. Rescan the stored side, such as a base IR a CI caches, to compare like with like.
- 8f8e2e1: Resolve a call through a variable another module declares. `onlineManager.setOnline(true)` through `import { onlineManager } from "./onlineManager"`, where that module writes `export const onlineManager = new OnlineManager()` or `export let onlineManager: OnlineManager | null`, now reaches `OnlineManager.setOnline`, or the member a class it extends declares, at `medium` confidence, where the call used to stay unresolved. The variable is reached as an imported name is, under an alias, through a namespace import or a barrel, and its type is bound in the module that declares it, by its declarations and its imports. A local of the name hides the import, so a call through a callback's parameter, a block's `const`, a `for…of` or `catch` binding or a destructured `const` named after it stays unresolved.
  
  `SymbolCandidate` gains `valueType`, which the TypeScript plugin reports for a variable of a module or a namespace that is annotated with a named type or is a `const` constructed from a class, read as it reads the declaration of a name a call goes through. `CallCandidate` gains `importedReceiver`, which it sets where one of the module's imports binds the receiver's leading name and no scope nearer the call declares it again. `resolveCallGraph` takes them as `valueTypes`, keyed by the variable's Symbol id, and `importedReceivers`, keyed by the calling Symbol, the line and the target, reads a `valueType` only for a call so marked, and the scan passes both.
  
  On the pinned benchmark repositories this resolves 381 more calls on `trpc` (3,108 → 3,489), most of them `initTRPC.create()`, 61 on `tanstack-query` (15,464 → 15,525), 57 on `nest` (10,936 → 10,993), 44 on `cal-com` (24,454 → 24,498) and 19 on `zod`, each the member the TypeScript checker reaches wherever it resolves the import.
  
  A caller whose calls now resolve picks up its callees' effects as propagated effects, so its `logic` fingerprint moves with no change to its source. An `aburi diff` against an IR an earlier version wrote reports those callers as changed; one that scans both sides with this version does not.
- 77176f8: Resolve a call of a member a class inherits without LSP. Through a receiver whose class the source names, `this.load()` in `class UserService extends Base`, `repo.find()` beside `repo: AdminRepository` where `AdminRepository extends Repository`, and `this.repo.find()` beside a field of that type, the resolver now walks the classes the receiver's class extends to the nearest one that declares the member, and reaches `Base.load` or `Repository.find` at `medium` confidence, where the call used to stay unresolved. Each class's `extends` is bound in the file that declares that class, by its declarations and its imports, and a class a drop rule removed, such as a subclass that only adds fields, is walked through as a kept one is. A member the class declares itself ends the walk unresolved, since it is the one that runs: a method a drop rule removed, and one that has no Symbol, a field holding data (`find = make()`), a parameter property or a name its code assigns to `this`. A field written only with its type, as a subclass narrows the type of a member it inherits (`subscribe!: Narrowed`), is none, and the walk goes past it. So do an `extends` that binds no class the resolver can see, a mixin call (`extends Mixin(Base)`) and classes that extend one another in a cycle.
  
  `SymbolCandidate` gains `superclass`, the name a class's `extends` writes, type arguments aside, which the TypeScript plugin reports when no scope but the module binds that name, and beside it `instanceMembers`, every instance member the class declares, a Symbol or not, a field written only with its type aside. `resolveCallGraph` takes them as `classHeritages`, keyed by the class's Symbol id, and the scan passes them.
  
  On the pinned benchmark repositories this resolves 520 more calls on `nest` (10,176 → 10,696), 407 on `tanstack-query` (14,967 → 15,374), 212 on `cal-com` (24,036 → 24,248), 84 on `zod` and 3 on `hono`.
  
  A caller whose calls now resolve picks up its callees' effects as propagated effects, so its `logic` fingerprint moves with no change to its source. An `aburi diff` against an IR an earlier version wrote reports those callers as changed; one that scans both sides with this version does not.
- 69e47c7: Bucket as `external` every unresolved call no declaration the scan read can be the callee of, not only one through a package import. That covers a global the runtime or a test runner provides (`setTimeout(…)`, `expect(x).toBe(1)`, `describe(…)`), where nothing around the call declares the leading name and no Symbol's qualified name starts with it, and a member that no Symbol is named and no module exports (`items.map(…)`, `this.emit(…)` in a class extending a package's `EventEmitter`). A function's `call` and `apply` run the function, so they are never counted by name, and a call through CommonJS's `module`, `exports` or what `require(…)` gives back is no global's. The check reads names, not declarations, so a member a workspace file assigns without declaring it as a Symbol counts too. `external` now comes right after `local-scope` in the bucket order, ahead of `dynamic` and `ambiguous`, and a call that moves there from `ambiguous` no longer lists its candidates.
  
  This change alone resolves no call differently; counts move between buckets. On the pinned benchmark repositories, checked out without their dependencies installed, authored `external` grows from 87,659 to 257,249 calls, out of `no-match` (142,754 → 48,227) and `dynamic` (84,889 → 9,826). The resolved share of the calls left, the ones that could reach workspace code, is 57.7% over the nine (92,503 of 160,339): `tanstack-query` 72.2%, `shadcn-ui` 69.8%, `zod` 64.9%, `nest` 64.2%, `zustand` 59.5%, `cal-com` 49.5%, `express` 45.4%, `trpc` 45.0%, `hono` 43.1%.
  
  `CallCandidate` gains `unboundHead`, set where no scope around the call declares the target's leading name; the TypeScript plugin sets it, and now reads a namespace written without `export` and the names `declare global` declares as declarations of the module. `resolveCallGraph` takes `unboundHeads`, which the scan gathers from it.
- f500b3e: Record what a parameter is written with beside its type. A `Signature.inputs` entry gains `modifiers` (`public`, `private`, `protected`, `override`, `readonly`, in source order) for a constructor's parameter property and `decorators` (each as its text after `@` reads on one line, so a formatter breaking its arguments over lines changes nothing) for a decorated parameter, both omitted when there are none. The api fingerprint hashes them, a parameter's decorators sorted as a Symbol's are, so `constructor(private s: S)` turning `public s`, or `@Param("id")` turning `@Query("id")`, is an api change on the member where it used to move only its `syntax`. `aburi diff` names such an input as `modified`, comparing its decorators in any order, refuses an IR whose `modifiers` or `decorators` is not a list of strings, and the report prints the input as written: `@Inject(TOKEN) private readonly repo: Repo`.
  
  A constructor with a parameter property and a method with a decorated parameter get a new `api` fingerprint with no change to their source: 29 of the 5,580 Symbols in this repository, every one a constructor or a NestJS handler, and no `logic` or `syntax` fingerprint moves. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed plugin and is unaffected.
- 6940062: Make `init(ctx)` optional on language, framework and effects plugins, as `cleanup()` already was: a plugin with nothing to open before the scan leaves it out.
- 69e47c7: Resolve a call through what another call gives back. `getRepo().save()`, `builder().with(1).save()` and `repo.save()` beside `const repo = getRepo()` now reach `UserRepository.save` at `medium` confidence where `getRepo` says what it gives back: a return annotation (`: UserRepository`), a body whose every `return` gives back a `new` or a name declared with a type, a body that returns one call whose callee says so, or a `const` holding such a function by name (`export const create = UserRepository.create`). The type is bound in the file that declares the callee. A method annotated `: this`, or whose every `return` gives back `this`, gives back its receiver, so `sub.with(1).save()` reaches the `save` of `sub`'s own class, an override in a subclass included. `new UserRepository().save()` resolves too, and so does a class's own name constructed in its body (`static create() { return new UserRepository() }`).
  
  `SymbolCandidate` gains `returns`, what a call of the Symbol gives back (exactly one of `type`, `call`, `reference` and `self`), and `CallCandidate` gains `receiverCall`, the call whose result the receiver is; the TypeScript plugin sets both. `resolveCallGraph` takes `returnSources` and `receiverCalls`, which the scan gathers from them.
  
  On the pinned benchmark repositories, checked out without their dependencies installed: `zod` resolves 1,748 more calls (15,421 → 17,169), `tanstack-query` 457 (15,531 → 15,988), `nest` 416 (11,133 → 11,549), `cal-com` 223, `trpc` 97 and `hono` 82; `zustand`, `express` and `shadcn-ui` are unchanged.
  
  A caller whose calls now resolve picks up its callees' effects as propagated effects, so its `logic` fingerprint moves with no change to its source. An `aburi diff` against an IR an earlier version wrote reports those callers as changed; one that scans both sides with this version does not.
- 8f8e2e1: Resolve a call through `super` without LSP. In an instance member of `class AdminService extends BaseService`, a constructor's `super(…)` now reaches the class `BaseService` and `super.find()` the `find` it declares, or inherits from the nearest class up its chain that does, at `high` confidence, since `super` names one class and no subclass's override runs in its place. The class is bound in the caller's file, by its declarations and its imports, and a class a drop rule removed is walked through as a kept one is. A member read through `super` is on the prototype, so a `find` a field holds, one a drop rule removed and one that has no Symbol end the walk unresolved, and so do `super.repo.save()`, a static member, and an `extends` the resolver cannot bind, such as a mixin call.
  
  The TypeScript plugin reports the name the class's `extends` writes as the call's `receiverType` on `super(…)` and `super.<member>`, so an effect plugin that classifies by the declared type reads it too: `super.emit(…)` in a class that extends `EventEmitter2` is an `event.publish` to `@aburi/effects-nest`. `FIELD_ASSIGNED_FUNCTION_DERIVED_BY` names the `derivedBy` tag of a member a field's function is.
  
  On the pinned benchmark repositories this resolves 240 more calls on `nest` (10,696 → 10,936), 192 on `cal-com` (24,262 → 24,454), 90 on `tanstack-query` (15,374 → 15,464), 34 on `shadcn-ui`, 10 on `hono` and 5 on `trpc`, each the class or member the TypeScript checker reaches; most of what stays unresolved extends a built-in such as `Error`.
  
  A caller whose calls now resolve picks up its callees' effects as propagated effects, so its `logic` fingerprint moves with no change to its source. An `aburi diff` against an IR an earlier version wrote reports those callers as changed; one that scans both sides with this version does not.

### Patch Changes

- 6e1e180: Declare `engines.node` as `>=24`, the Node.js version the documentation already requires, so a package manager can say so on an older Node instead of the package failing at run time.
- 36383bb: Refuse a decorator the scan traced to another framework's package, instead of classifying it at `medium`. **Behaviour change:** a class decorated `@Controller()` from `routing-controllers` is no longer a `framework:nestjs:controller`, nor is one decorated `@Injectable()` from `@angular/core` a provider. The same holds for every module, controller, provider, filter, route and handler decorator from `tsoa` or a package under `@angular/`, `@decorators/`, `@foal/`, `@inversifyjs/`, `@midwayjs/`, `@overnightjs/`, `@tsed/` or `@tsoa/`, whether it is imported by name, renamed, as a default import, through a namespace import or through a workspace barrel that re-exports it. A NestJS decorator on the same class or method still classifies. Any other decorator that may be NestJS's is graded `medium` as before. That covers one from another package outside the workspace, which may wrap NestJS's as `@nestia/core` does, one a barrel reaches only through `export *`, one from a workspace package imported by its name, and one behind a chain the scan could not follow.
  
  `@aburi/framework-nestjs` API: `resolveDecoratorName` returns `null` for a refused decorator, `ImportedBindings.namespaces` maps a receiver to every namespace edge that binds it, and an entry of `ImportedBindings.names` carries `provenance` in place of `source` and `fromNestjs`.
  
  `ImportEdge.origins` now holds a key only for a name whose chain ended at a package outside the workspace, one that is neither a workspace file nor a workspace package. The key is recorded even when that package is the edge's own specifier, so `import { Controller } from "routing-controllers"` maps `Controller` to `routing-controllers`. A workspace package's name, or a path under it, ends the chain with no key, where a barrel's re-export of it used to be recorded as an origin. So does a specifier that can name no package: a subpath import (`#decorators`), or a bundler alias spelled `@/` or `~/`. The scan reads the package names from `ScanInput.workspacePackages`, and a caller that leaves it out has every package imported by its name, with no `paths` key, recorded as outside the workspace. `ExtractionJob` carries the names to every extractor as `workspacePackageNames`. `aburi scan` now lists every workspace package there, not only those a Component holds. It reads each manifest no Component holds on its own, and reports one it cannot read as a scan incident.
- 6e1e180: The JSON Schema descriptions shipped as JSDoc on the config, IR and plugin manifest types now say what Aburi does: an empty config loads no language plugin, `frameworks` order decides which plugin classifies a Symbol first, `respectGitignore` is decided per file as git decides it, `keep` escapes call drops only, a hint's extKind prefix is unique per vendor, `generatedAt` is written by no producer today, `stats.lspEnrichment` is absent whenever the LSP pass is off, `wasmHeapPerWorkerMB` caps the parser worker count, and a plugin's manifest is checked by the registry at load time rather than by the schema.
- 1f9485d: An entry `"..."` in `testFiles` stands for the default list, so `["...", "examples/**"]` adds one pattern to it instead of replacing it. A config that copied the default to add a pattern can write this instead, and keeps up when a release adds a default pattern, which the copy would not. A `!` pattern takes files out of the combined list, so `["...", "!src/test"]` keeps a production `src/test/` out of the default, and a list without `"..."` still replaces it. `"!..."` is rejected as `config-invalid`, since as a `!` pattern it would take nothing out.
- f957adf: Decline a `query` by its chain instead of by the file's `@trpc/server` import. In a file that imports a tRPC client, a `query` of three or more segments whose chain starts from a name that is `procedure` or ends in `Procedure`, or reads `procedure` straight off its root (`publicProcedure.input(s).query(fn)`, `t.procedure.query(fn)`), is declined as `effects-plugin:trpc:procedure-query`: the naming convention `@aburi/framework-trpc` reads a procedure by, applied after a leading `this` is stripped. Every other `query` of three or more segments is classified as the client call it is shaped like, so `client.user.byId.query({ id })` in a file that also imports `@trpc/server` — a server-side test, a script, a Next.js file beside an adapter import — is now `network.rpc` where it used to be declined. So is a `query` that is not tRPC's in such a file, as it already was in a file that imports only a client: `ctx.db.query(sql)` inside a resolver is `network.rpc` tagged `query:db`. The `effects-plugin:trpc:server-file-query` reason is no longer written. A base procedure bound under another name (`const authed = t.procedure.use(auth)`) and queried in a file that imports a tRPC client reads as a client call, and a router key named `procedure` (`client.procedure.list.query`) is declined.

## 0.8.0

### Minor Changes

- bcafe89: Brand `RelativePath`, so a path nothing checked cannot be written into the IR
  
  `RelativePath` — the type of `symbols[].source.file`, `components[].roots[]` and `workspace.managers[].roots[]` — is now a branded string like `SymbolId` and `ComponentId`: it still reads as a `string`, but a bare `string` no longer satisfies it. `SourceFile.path`, the path a language plugin is handed, carries the brand, so a plugin that writes `ctx.file.path` back as `source.file` needs no change. `toDocumentPath` from `@aburi/core` is the only other way to mint one, and now takes an optional subject to name the value in its refusal.
  
  A language plugin whose candidate carries a `source.file` the path grammar refuses — a backslash, a `..` segment, an absolute path — now withdraws that file, recorded under `extractionFailures` with code `non-posix-path` and a message naming the plugin, instead of failing the whole scan at the integrity check once every file was extracted. The file keeps its recoverable parse errors, as a file withdrawn for a duplicate Symbol id does.
  
  In `@aburi/core`, `DiscoveredFile.path` and `WorkspaceCandidate.relativeRoot` are `RelativePath`. In `@aburi/diff`, the lost-file and rename maps are keyed by `string`, as `stats.skippedFiles[].path` and `GitRenameMap` are.
- ed8231e: Add `--quiet` to `aburi scan` and `aburi diff`, and `--filter` to `aburi diff`
  
  `aburi scan --quiet` prints the two census lines alone, and `aburi diff --quiet` the glyph line alone; stderr, the files written and the exit code are unchanged.
  
  `aburi diff --filter <statuses>` lists only the changes of the statuses named in `diff.md`, with a note under the Summary saying how many it left out. A Slice holding a kept change is drawn whole, and component changes, dependency changes and Not compared are listed in full, except a dependency change from test code whose caller the filter left out, which the note counts. `diff.json`, the glyph line and `--fail-on` still read every change, and when a tripped `--fail-on` clause counted changes the filter leaves out, stderr says how many and of which statuses. An empty value, an empty segment or a word that is no status exits 2. `runDiff` takes the filter as that string or as a list of statuses.
  
  `projectDiff` takes the filter as its `statuses` option, and `@aburi/types` exports every `SymbolChange` status as the frozen `SYMBOL_CHANGE_STATUSES`, with its type `SymbolChangeStatus` and the guard `isSymbolChangeStatus`.
- f74ae9d: An effect plugin can now decline a call it recognises but cannot classify: `classify()` may return `{ declined: reason }` (`EffectDecline`) instead of `null`. A declined call that no later plugin classifies stays in `calls[]`, and the IR names it in the new `stats.declinedCalls` — plugin, owning Symbol, target, line and reason — so a call left unclassified on purpose can be told from one no plugin recognised. An empty or non-string reason, or an answer carrying both `effectId` and `declined`, fails the run with `scan-plugin-misconfigured`, and the integrity check refuses a `stats.declinedCalls` entry whose call its Symbol does not carry.
  
  `@aburi/effects-trpc` declines the `query` terminal in a file that imports `@trpc/server` (`effects-plugin:trpc:server-file-query`), `@aburi/effects-prisma` declines `$queryRaw`, `$executeRaw` and the other raw-query methods (`effects-plugin:prisma:raw-query`), and `@aburi/effects-drizzle` declines `.execute(statement)` on a Drizzle client (`effects-plugin:drizzle:raw-sql`). `aburi explain` lists a Symbol's declines under `## Declined effects`.
- eefcfb3: A language plugin's `LanguageId` is now its manifest's `languageId`, not a field of the plugin object: `LanguagePlugin.languageId` is removed, and `LangManifest` carries `languageId`. The plugin manifest schema adds it as an optional field that only a `lang` manifest may hold, and `VocabRegistry.register` requires it of every `lang` manifest. The registry refuses a token outside `[a-z][a-z0-9]*`, the reserved `slice`, and a token another registered plugin already declared (`duplicate-id`, naming both). The core refuses, with `scan-plugin-misconfigured`, a language plugin handed to `scan` whose manifest carries no string `languageId` (before any file is parsed) and a Symbol id whose prefix is not the minting plugin's `languageId`. `EffectsManifest` and `FrameworkManifest` no longer admit a `languageId`. `LANGUAGE_ID_PATTERN` and `RESERVED_LANGUAGE_IDS` move to `@aburi/types`, beside `LANGUAGE_ID_GRAMMAR`, the unanchored grammar, and `@aburi/core` no longer exports `RESERVED_LANGUAGE_IDS`.
- a61aa54: An owner that no stage could pair by name is paired on its members. `class Invoice { render() }` that moved file without git rename information used to report `added Invoice` and `removed Invoice` beside `moved Invoice.render`, because a class name of one word and a null signature leave stage 3 and stage 4 nothing to read; a class pluralised in place split the same way while each of its methods paired. After stage 4, an unpaired class, namespace or object literal a binding holds is paired with the head owner its member pairs all point into, when every member pair of that head owner comes back from it, the two are of one kind and at one nesting depth, and their names pass the owner gate that stage 4 already asks of a member's owner. Nested owners are settled deepest first, so a namespace pairs on the class inside it. A class split into two, merged with another, or moved into a class of an unrelated name or a scope deeper stays added and removed.
  
  The pair's rationale is `name-signature`, and its `moved` or `moved+changed` entry carries `throughMembers`, the number of member pairs it rests on. The field is optional in `aburi.diff.v1.json` and written only on such a pair: a writer that predates it never paired an owner this way, so its absence means the pairing rests on the rationale alone. Under `--log-level debug`, stage 4 says why it left an owner unpaired although its members paired, and no longer writes its "not compared by name" line for an owner it then paired.
  
  `matchStageNameSignature` takes a `NameSignatureOptions`, `{ paired, logger }`, as its third argument in place of a bare `Logger`, and the argument is required. `paired` is what stages 1 to 3 paired, which says where an owner's members went: pass `{ paired: [], logger }` where a `Logger` was passed, and `{ paired: [] }` where nothing was. A TypeScript caller still passing a `Logger` gets a compile error; a JavaScript one gets a `TypeError` for the missing `paired`. `SymbolMoved` and `SymbolMovedChanged` in `@aburi/types` gain the optional `throughMembers`.

### Patch Changes

- 7cc013b: Write to `.aburi/` by default instead of `out/`
  
  With neither `--output-dir` nor `output.dir` in the config, `aburi scan`, `aburi diff` and `aburi explain` now write their artefacts to `.aburi/`, and that is where `aburi explain` looks for an IR. `out/` is where tsc, Next.js, Electron Forge and VS Code extensions put build output, so Aburi's files landed beside theirs and went with a `clean` step.
  
  When a run creates `.aburi/` directly in the working directory, it writes a `.gitignore` into it that ignores everything there, so the run that creates it leaves `git status` clean with nothing added to your own `.gitignore`. What decides is the place, not the spelling: `--output-dir .aburi`, its absolute path, a path to it through a link and `output.dir: ".aburi"` get the same file. If that `.gitignore` cannot be written, the run fails and removes the directory it created, so the next run starts afresh. A `.aburi/` that was already there is left as it is, as is any other output directory, which may be one you commit.
  
  The GitHub Action's `output-dir` input now defaults to `.aburi` too, and the config schema's `output.dir` default reads `".aburi"`.
  
  To keep the old place, set `"output": { "dir": "out" }` in `aburi.json`, and `output-dir: out` on the action. A workflow that reads `out/diff.md` or uploads `out/` as an artifact has to read `.aburi/` instead, and `actions/upload-artifact` needs `include-hidden-files: true` to upload a dot-directory.

## 0.7.0

### Minor Changes

- 7c14949: `@aburi/types` exports `lastSegment`, the last segment of a qualified Symbol name that the api fingerprint hashes (`InvoiceService.createInvoice` → `createInvoice`, `C::Inner.g` → `g`). The core's `lastQnameSegment`, the diff's name matchers and the Markdown report's name-row check each carried their own copy of it; they now read this one, so the report cannot call a name change explained while the fingerprint disagrees. No fingerprint, pairing or report line moves.
  
  `@aburi/diff` no longer exports `lastSegment`. Import it from `@aburi/types`, which answers the same for every qualified name a language plugin writes and gives `""` for an empty one, as the diff's copy did.
- 3b3d306: Move the documentation site and the JSON Schemas to `aburi.dev`
  
  The four schemas now identify themselves as `https://aburi.dev/schema/...`, and that is the `$schema` an IR, a diff, an `aburi init` config and every bundled plugin manifest carries. The site, including the schemas under `/schema/`, is served from `https://aburi.dev`.
  
  Nothing written before has to change. Each schema's `$schema` now accepts the `aburi.kage1020.com` URL it carried until now beside the `aburi.dev` one, so an existing `aburi.json`, a plugin manifest naming the former host, and a committed IR all stay valid v1: `aburi diff` and `aburi explain` read such an IR, and a base and head that differ only in which host they name are diffed as one schema version. The former host keeps answering, so an editor resolving an old `$schema` line still finds the schema.
  
  `@aburi/types` exports the URLs Aburi writes — `IR_SCHEMA_URL`, `DIFF_SCHEMA_URL`, `CONFIG_SCHEMA_URL`, `PLUGIN_SCHEMA_URL` — and `isIRSchemaURL`, which accepts every `$schema` the IR schema does. The generated `$schema` types widen to the two values each schema accepts.
  
  An earlier `@aburi/cli` accepts only the former host, so it refuses everything this release writes: the `aburi.json` that `aburi init` writes (or one whose `$schema` line follows the docs) fails with `config-invalid` at exit 2, an IR from `aburi scan` is refused by `aburi diff <files>` and `aburi explain`, and a plugin from this release fails to load. Upgrade the CLI first — including a GitHub Action `version:` pinned to an earlier one — and then the configs and plugins.
- 9ecce88: A call through `this` or `super` carries `thisBinding`, what `this` is where the call is written: the class in a static block or a static member, an instance in an instance member. The LSP pass looks a `this.m()` hint's member up on that side, so the class Symbol's calls in static blocks and field initializers no longer guess: a static block's or static field's `this.create()` resolves to `static create()` and an instance field's to the instance `create()` when a class declares both, and an instance field's `this.find(q)` beside a `static find()` and a `find` field with no Symbol is left unresolved instead of pointing at the static.

## 0.6.0

### Minor Changes

- af4b970: `CallCandidate` gains an optional `receiverType`: the named type a call's receiver is declared with, type arguments aside. `@aburi/lang-typescript` sets it for a call through `this.<field>` when the class `this` is bound to declares the field with a named type, as a typed field or a constructor parameter property, so an effect plugin can recognise `this.eventEmitter.emit(…)` beside `constructor(private readonly eventEmitter: EventEmitter2)` by the type rather than by the field's name. A plain name, a field with no annotation and a type that is not a name (a union, an object type) leave it absent. It reaches no IR field, and the field itself moves no fingerprint; a plugin that classifies by it moves `logic` as any new effect does. `@aburi/core` puts it in NFC with the target before any effect plugin sees it, as it does the import edges, so a type compares equal to the name an import binds whichever spelling either was written in.
- dde9172: A NestJS decorator re-exported through a workspace barrel is now graded by the module that declares it, so `import { Controller } from "@app/common"`, where `@app/common` is a `tsconfig.json` path alias to a barrel that re-exports `@nestjs/common`, classifies at `high` confidence rather than `medium`. The same holds for a relative barrel (`../common`), for a chain of barrels, for a decorator renamed on import or read through a namespace import, for a barrel that republishes an import in an export clause or as its default export, and for one that re-exports `@nestjs/common` as a namespace (`export * as nest from`). A barrel that re-exports a competing library, declares the decorator itself, exports `@nestjs/common`'s only under another name, imports it only for its own use, or reaches it only through `export *` still grades `medium`, as does an alias that maps to no file in the workspace.

  The new `ImportEdge.reexports` says what a module exports through an edge: `{ imported, exported }` for each name a re-export or a republished import exports, with `imported: "*"` for a whole module. The TypeScript plugin writes it. Before framework classification the scan follows each name a decorator binds through those entries alone, and records on the new `ImportEdge.origins` the module outside the workspace the name comes from. `origins` is the scan's to write: `ParseResult.imports` is typed without it, and one a language plugin returns is dropped. A bare specifier reaches a barrel through the new optional `LanguagePlugin.createImportResolver`, which the TypeScript plugin implements by reading the nearest `tsconfig.json` (or `jsconfig.json`): `compilerOptions.paths` and `baseUrl`, through `extends` chains, relative or from a package, and `${configDir}`. It reads a config with a byte order mark and an empty one as `tsc` does, and warns once about a config it cannot read or parse, an `extends` entry that names no config, and a `paths` or `baseUrl` value `tsc` refuses. A resolver failure ends the chain without an origin; the first is a warning and a plugin whose resolver failed more than once is warned with the count. Only decorators are followed, and only when a framework plugin is loaded, so a barrel is parsed at most once more per scan, a scan without framework plugins does no extra work, and the time a chain takes does not count against the importing file's `parseTimeoutMs`. A framework plugin that grades provenance reads `edge.origins?.get(importedName) ?? edge.source`. `@aburi/core` exports `decoratorReference`, which reads the name a decorator is looked up by, and `AsyncMemo`, `describeJsonType` and `errorCode`.

  A controller, provider or route that reached its decorator through such a barrel moves from `medium` to `high`, so an IR scanned before this release, compared with one scanned after, reports a `confidence: medium → high` change on each. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed plugins, but it scans the base in a fresh worktree with no `node_modules`, so `paths` that a package's config supplies through `extends` apply only to the head: a decorator reached through one of those aliases reads as moving from `medium` to `high` in every such diff.

- 3b52db9: A call through a default import resolves to the module's default export

  `import connect from "./client"` was read as a named import of `connect`, so `connect()` linked at `high` confidence to the module's named `connect` (and took its effects) when the default export was another function, and a default export that was anonymous (`export default () => …`) or imported under another name than its declaration's was never reached. The language plugin now reports a default binding as `default as <local>`, as `{ default as x }` already was, and call resolution looks it up as the file's `<default>` Symbol or the declaration carrying `export-default`, including a member reached through it (`Svc.run()`). A module with no default export leaves the call unresolved, bucketed `no-match`, and one with two (TS2528) leaves it `ambiguous`. `@aburi/core` exports the `"default"` half of that spelling as `DEFAULT_EXPORT_NAME`. The NestJS plugin reads a default-imported decorator by the name the file gave it, at `high` from `@nestjs/*` and `medium` from anywhere else, and `import { default as Controller }` now classifies the same way instead of being matched as `default`, which no vocabulary lists.

  A default export that is a value (`export default withAuth(Page)`), a member of an anonymous default class and a default re-exported from another module stay unresolved, as they were. A language plugin that reports a default import as a bare name is read as before: nothing checks the spelling.

  A call that resolves differently can change the effects its caller inherits, so with an effect plugin loaded this moves the `logic` fingerprint of every Symbol whose propagated effects change with it. A NestJS class or method whose decorator is imported as `{ default as … }` now classifies, which moves its `api` fingerprint. An IR scanned before this release, compared with one scanned after, reports those Symbols as changed. On this repository, which has no relative default import in its scanned sources and loads no effect plugin, scanning one tree with both versions gives a byte-identical IR. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed plugins and is unaffected.

- dfffac9: A name a destructuring parameter binds now shadows outer names. `function f({ save }) { save() }` used to link `save()` to an imported or file-scope `save` and take on its effects, because the parameter was known only by its pattern text. Each `Signature.inputs` entry for a destructuring parameter now lists the names it binds in a new optional `bindings` field, and the call resolver treats each of them as a parameter, the same as `function f(save) { save() }`. A rest parameter whose binding destructures lists them too (`...[save]` is `{ name: "[save]", type: "", rest: true, bindings: ["save"] }`), while a single-name parameter, `...save` included, has no `bindings`: its `name` is already the binding, and neither has a pattern that binds no name, such as `{}`. Where a syntax error leaves text inside the pattern that the parser could not place, or the pattern holds an expression that is not a binding (`{ a: obj.b, c }`), only the names the parser placed are listed, and the file is scanned as before. A malformed array pattern such as `[a, ?, b]` lists `a` and `b`.

  A function that calls, by its bare name, a Symbol that one of its own destructuring parameters binds, as in `function f({ save }) { save() }` with a `save` declared in or imported into the module, no longer links that call. Its edge leaves `calls[].resolved` and `dependencies[]` and takes the effects it carried with it, and because `logic` is computed after effect propagation, the function and every caller that inherited those effects move `logic` although nobody edited them. An IR scanned before this release, compared with one scanned after, reports them as logic changes and trips `--fail-on logic-changed` or `changed`. No `api` or `syntax` fingerprint moves, since neither reads `bindings`. On this repository, where no destructuring parameter binds a name its own file imports or declares, scanning one tree with both versions keeps all 3,270 Symbol ids and moves no fingerprint, no `calls[].resolved` and no dependency; 7 parameters gain `bindings`. There is no `grammarRevision` counterpart for `logic` to warn you that a stored IR predates this release. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed plugin and is unaffected.

- b2155c1: A changed Symbol's delta says which export names it gained and lost. `SymbolDelta` gains `exportedAs`, an `ArrayDelta` of the names the module exports the Symbol under compared as a set, the Symbol's own name included: `export { handler as GET }` becoming `export { handler as GET, handler as DELETE }` gives `added: ["DELETE"]`, and `export default function Page` becoming `export function Page` gives `added: ["Page"], removed: ["default"]`. `aburi diff` writes it for every changed and moved+changed entry, empty included, so a reader can tell a diff with nothing to report from one written before the field existed. The Markdown report renders it after the decorator rows as `- export name added: …` and `- export name removed: …`, and those rows explain the API flag, so the "no field-level detail was recorded" note no longer follows an API change that only the export names made.
- b7a7148: `@aburi/types` exports `ImportBinding`, an `ImportEdge.symbols` entry split into the name the module exports and the local it binds. `@aburi/core`'s `ImportBinding` is now that type, so its fields are read-only, and `ImportBindingHalves` from `@aburi/plugin-registry/plugin-input` is an alias of it.
- 517eb21: Give what a file does when it is imported a Symbol, `<module>`

  A top-level statement that declares nothing (`await prisma.user.deleteMany({})`, `doThing()`, `process.on("SIGTERM", () => shutdown())`, a top-level `for` or `try`) was in no Symbol, so the effects of a file that empties a table when it is imported were reported nowhere. They are now `<module>`'s. A declaration whose value is such a call is not covered yet (below).

  - **IR.** A file with such statements gets one Symbol for them, `<module>`, with `kind: "module"`, visibility `internal` and `derivedBy: ["module-scope"]`. It holds them in source order, along with the statements of the file's namespace bodies. A callback written in one of them is absorbed into it, as into any parent. Declarations, imports and exports, registrations (their own Symbol) and directives (`"use client"`) stay out. A file with none of them has no `<module>`.
  - **Registrations handed no function.** `app.use(cors())`, `app.get("/x", handler)`, or `await prisma.user.delete({ … })`, whose method is one a router registers through, has the call itself as its body, so the calls it makes on import are its own (`app.use` and `cors`). It had no body before, and those calls, the write included, were in no Symbol.
  - **Qualified names.** `<module>` is the second reserved name beside `<default>`, and `@aburi/core` exports it as `MODULE_SCOPE_QNAME`.
  - **Effects.** `<module>` carries the effects of the calls it makes, and by propagation those of the functions it calls. Nothing calls it and an import is not a call, so a file that imports it inherits none of them.
  - **Functions invoked in place.** A const initialised by an immediately invoked function (`export const h = (() => { q() })()`, or `await (async () => { q() })()`) and a default export written as one (`export default (async () => { await main() })()`) have that function as their body, with `derivedBy` carrying `invoked-function`, which `@aburi/types` exports as `INVOKED_FUNCTION_DERIVED_BY`. The const had no body before and the default export had no Symbol, so the function's calls were in none.
  - **Not covered yet.** A const or a default export whose value is a call handed no function (`const n = await prisma.user.deleteMany({})`, `export const app = express()`, `export default defineConfig({ … })`) still puts that call in no Symbol.

  **Test files get a `<module>`.** Their `describe` and `it` blocks are their top-level code. Scanning this repository goes from about 10,000 calls to about 40,000, and the IR grows by about 60%. Like the file's other Symbols, a test file's `<module>` is test code: `diff.md` folds its changes into the `🧪 Test files` section, and `--fail-on-scope non-test` leaves it out of the gate.

  **Older readers.** An Aburi released before this one refuses a stored IR that holds a `<module>` Symbol, because its qualified-name check does not know the name. `aburi diff <base>..<head>` scans both sides with the running version and is unaffected.

- 36fd72f: A parameter's optional marker, default and rest marker now reach the `api` fingerprint. Each `Signature.inputs` entry can carry two new optional fields, written only when true: `optional` for a parameter written `a?: T` or with a default, and `rest` for `...ids: T[]`. The api fingerprint hashes them beside `type`, which stays the annotation alone; a rest parameter's `name` is now the bare binding (`ids` rather than `...ids`). Making an optional parameter required, dropping a default, or turning `T[]` into `...T[]` used to leave every fingerprint identical, so `aburi diff` reported no change and `--fail-on api-changed` passed. The diff now reports an api change and names the parameter under `signature.inputs modified`. The Markdown output prints the markers where TypeScript writes them (`a?: string`, `...ids: string[]`, and `limit?` for a default), and an untyped parameter as its name alone rather than `x: `. A parameter whose name a recovered parse left missing, such as `f(?: string)`, is named by the text the source wrote rather than by an empty string.

  Functions with an optional, defaulted or rest parameter get a new `api` value once. A parameter with neither carries no new key, so its hash is byte-identical. Scanning this repository, 191 of its 2,714 kept Symbols moved `api`, and none moved `logic`, `syntax`, `calls[].resolved` or `dependencies[]`. Those can move in one narrow case: a function calls, by its bare name, a Symbol that one of its own rest parameters also names, as in `function run(...save) { save() }` with a `save` declared in or imported into the module. The bare name now shadows that Symbol, as any other parameter's name does, so the call no longer resolves to it. The edge and the effects it carried leave the function, and because `logic` is computed after effect propagation, callers that inherited those effects move `logic` too. An IR scanned before this release, compared with one scanned after, reports the affected Symbols as changed; rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides and is unaffected.

- 635be83: Report a registration's middleware as logic, by name

  Removing a middleware from an Express route (`router.get("/users", requireAdmin, h)` → `router.get("/users", h)`) was reported as a syntax-only change: the middleware is an argument, which is neither a rule nor an effect, so the only fingerprint it moved was `syntax`, and a route that lost its authorization check read in the report like a reformat. `--fail-on logic-changed` could not stop it.

  - **IR.** A Symbol carries an optional `middleware`: what a framework registration runs before its handler, by name, in order. It is omitted when the Symbol names none, never `[]`, so every other Symbol is written as before.
  - **Plugins.** `SymbolClassification` takes an optional `middleware`. The scan writes each name in Unicode NFC with every run of whitespace collapsed to one space and the ends trimmed, drops a name left empty, and keeps none on a dropped Symbol. The fingerprint and the delta below read the names as the IR holds them, so the two agree on what counts as one name.
  - **Fingerprint.** The `logic` fingerprint reads `middleware` when it is present, in order, so adding, removing, reordering or renaming one is a logic change. A Symbol without it hashes to the value it had. Middleware is not evidence that two Symbols are one: `logicNamesNothing` does not count it, so a route deleted and an unrelated one added behind the same guard are reported as removed and added rather than paired as a move.
  - **Diff.** A changed Symbol's delta carries `middleware: { added, removed, reordered }` when either side names any, the lists compared as multisets of names, and the report writes ``- middleware removed: `requireAdmin` `` (and `added`, and `reordered: before → after`) under Logic changes. The component page and `aburi explain` show a **Middleware** line.
  - **`@aburi/framework-express`** names a route's middleware as every handler argument but the last, and a `use`'s as every argument after the path, through arrays, spreads of arrays and every registration of a chain. An `all` with a later method in its chain (`app.route("/users").all(requireUser).get(listUsers)`) names every argument it takes, and a `use` path is skipped in every form Express reads as one: a string, a template, a regex, or an array of them. Names are read off the syntax tree, so line breaks, comments and quote style do not reach them: `requireAdmin`, `auth.required`, `requireRole("admin")` however the string is quoted, `rateLimit(…)` for an argument that is not a name or a literal, `...guards`, and `<computed>` for anything no name spells. An inline function is left out, its body being the registration's own.
  - **`@aburi/core`** exports the string-literal readers the TypeScript plugin used (`readStaticString`, `decodeStringLiteral`, `decodeStringLiteralOrRaw`, `decodeEscapeSequence`), so a framework plugin reads a literal's value the same way.

  **Logic values change once** for a route or `use` registration with a path that names middleware: an IR scanned before this release, compared with one scanned after, reports each as a logic change. Rescan the base rather than comparing against a stored IR; `aburi diff <base>..<head>` scans both sides and is unaffected.

- 659f00c: A removal whose body a head Symbol still holds says so. Deduplicating two identical helpers into one pairs one of them with the survivor and leaves the other `removed`, and nothing joined the two for a reader. A `removed` entry now carries `duplicateOf`: the id of the head Symbol, paired or not, with its kind, its logic fingerprint and its syntax fingerprint, when that logic names something and the removed Symbol has no `extKind`; the closest name when several qualify, ties to the lower id; `null` otherwise. The syntax has to agree because unrelated helpers share a logic fingerprint often (one `if (x === null) throw new Error(…)` guard is the whole logic of many), and a duplicate is left out of `--fail-on removed`. A Symbol with an `extKind` is never a duplicate, because a plugin read its role from outside its body: two Next.js `GET` handlers in two route files can share a body, and deleting one still retires an endpoint. `summary.removedDuplicates` counts the entries with a `duplicateOf`, which `summary.removed` still counts too. `aburi diff` writes both on every diff, `null` and `0` included, so a reader can tell "not a duplicate" from a diff written before the field existed. Both fields are additive and optional in `aburi.diff.v1.json`.
- 7830c96: `representativeSymbol` is a new export: the head's Symbol of a pair, and the one Symbol of any other change. The report files a change under it and `--fail-on-scope` judges the change by it, and `@aburi/diff` reads it from here in place of its own copy, so the three cannot drift apart. No output changes.
- 7830c96: The changes of test code are reported apart, and a gate can leave them out. A new config field, `testFiles`, names the files that hold test code: glob patterns in the syntax of `ignore`, defaulting to `**/*.test.*`, `**/*.spec.*`, `**/*.test-d.*`, `**/*.spec-d.*`, `**/__tests__/**`, `**/__mocks__/**`, `**/__fixtures__/**`, `**/test/**`, `**/tests/**` and `**/e2e/**`; a list given replaces the default one, and `[]` marks no file. As in `ignore`, a pattern that does not end in `*` names a directory as well, so `test` marks every file under the root's `test/`. A pattern that starts with `!` takes the files it names out of what the others mark, so `["**/test/**", "!src/test"]` leaves a production `src/test/` reviewed; a list of `!` patterns alone marks nothing. Those files are still scanned, so their calls stay in the dependency graph, and every Symbol of one carries `inTestFile: true` in the IR, an optional key no fingerprint reads.

  `diff.md` lists the changes of those Symbols by name, grouped like the sections of the report, in a folded `## 🧪 Test files` section at the end, and leaves them out of every section above it; the Summary line ends `· N in test files`. The call edges those Symbols gained or lost are listed in the same fold instead of `## 🔗 Dependency changes`. The Slice View leaves out a Slice made of test code alone, and a Slice that reaches beyond test code still draws its test members. A pair is placed by its head Symbol. On a pull request that only edits fixtures the report was a page of `➕ Added` entries for scratch variables; it is now the Summary line and one fold.

  `aburi diff --fail-on-scope non-test` makes every `--fail-on` clause count only the changes outside test files, and the tripped line says so: `--fail-on removed tripped (observed: 1 removed outside test files)`. The default, `all`, counts every change as before. The line naming the removed duplicates a `removed` clause did not count reads the same scope. The GitHub Action forwards a new `fail-on-scope` input. For library users, `evaluateClause` and `evaluateFailOn` take the scope as an optional third argument, `FailOnScope` is a new export, and `TrippedClause` carries a required `scope`, which `formatTriggered` reads.

  Compared with an IR scanned before this release, an IR scanned after it moves no Symbol, as no fingerprint reads the key. A removal is placed by its base Symbol, though, which the older IR does not mark, so a deleted fixture stays in `➖ Removed` and counts under `--fail-on-scope non-test`. `aburi diff <base>..<head>` scans both sides with this release, so neither happens there.

- 47f8ef9: A file git renamed between the revisions and skipped by one scan now leaves its Symbols `unknown` instead of confidently `removed` or `added`. The skip was looked up only under the leftover's own path, while the other scan had recorded the file under its other name, so `src/big.ts → src/billing.ts` with `src/billing.ts` over the size cap at head reported every Symbol of `src/big.ts` as removed and tripped `--fail-on removed`.

  - Such an entry carries the new optional `SymbolUnknown.lostPath` (`aburi.diff.v1`), the path the skipping scan recorded. `diff.md` names that path as this file's head (or base) name, where it used to name the other revision's path as the one skipped.
  - Dependency edges get the same lookup, and their `lostFiles[].path` is the path the skipping scan recorded, not the holder's.
  - A renamed file both scans skipped appears in `notCompared[]` under the head path, with the base path in the new optional `NotComparedFile.basePath`. `diff.md` and the stderr line name it as `base → head`.
  - `diffDependencies` now requires `renames`. `RenameDirections` and `renameDirections` are exported to build it, and a caller with no rename information passes `renameDirections(null)`.

### Patch Changes

- c6ce311: An effect classification that runs past `classifyTimeoutMs` is now kept rather than dropped. `classify()` is synchronous, so its answer has already been computed by the time the clock is read. Dropping it saved no time and made the IR depend on how busy the machine was: the first classification in a process, on a loaded runner, could lose a real `db.write`, and with it the `logic` of its Symbol and of every caller it propagates to. The call is now classified, or handed to the next plugin when the answer was `null`, exactly as a fast call would be. The overrun is still recorded in `stats.effectClassifyTimeouts`, and the scan's warning now reads `N effect classification(s) ran past the per-call budget; their results were kept.` An overrun now changes that record and nothing else in the IR.

  An IR whose stats list no overrun keeps every fingerprint. One that lists overruns gains the effect of each one no later plugin claimed, so those Symbols and their callers get a new `logic` value once. For a plugin that overran on every call, that means effects it never contributed before. An IR scanned before this release, compared with one scanned after, reports those Symbols as logic changes, and there is no `grammarRevision` counterpart for `logic` to warn you that a stored IR predates this release. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed version and is unaffected.

  A kept classification also meets the vocabulary check, which a dropped one skipped. With `strict` on (the default), an effects plugin that emits an effect id its manifest does not declare now fails the scan with `vocab-undeclared` even when that call overran, and with `strict: false` the id is listed in `aburi-vocab-discovered.json`. Before, a slow enough call let such a scan pass. Core effect ids such as `db.write` are exempt, so only plugins with their own vocabulary can meet this.

- b7a7148: The declaration files carry less JSDoc: comments that restated the code, and citations of design documents in the IR, diff, config and plugin schemas' descriptions, are gone. No behaviour changes.
- 7d4dbf9: A default export written as a call handed a function, which `@aburi/lang-typescript` now gives a `<default>` `const` Symbol, can take a framework role. `@aburi/framework-next` gives an App Router file's role (`page`, `layout`, `template`, `loading`, `error`, `not-found`) to a default-exported `const` that carries `call-argument-function`, so `export default withAuth(function Page() { … })` and `const Page = withAuth(() => { … }); export default Page` are pages; a `const` default export whose call is handed no function is still not one. `@aburi/framework-react` reads `export default memo(function Row() { … })` as a `framework:react:memo`, and `forwardRef(…)` as a `framework:react:forward-ref`, as it reads the same call bound to a `const`. It reads the call through `@aburi/core`'s `declaratorValue`, which now returns a default export statement's value, read through `unwrapValue`, when asked for the name `<default>`, and `null` for any other name. `@aburi/types` exports the token as `CALL_ARGUMENT_FUNCTION_DERIVED_BY`; nothing a scan writes changes.

  The `api` fingerprint reads `extKind`, so it moves once for a `const` App Router component bound apart from its default export. One with no role takes `framework:next:<role>`. One that `@aburi/framework-react` classified moves too when `@aburi/framework-next` is listed before it in `frameworks`, since the first framework that answers classifies the Symbol: `const Page = memo(function Page() { … }); export default Page` in `app/**/page.tsx` goes from `framework:react:memo` to `framework:next:page`. Listed the other way round, it stays a memo. An IR scanned before this release, compared with one scanned after, reports those Symbols as api changes, and the Markdown projection's Boundary effect surface, which lists Symbols by a `framework:` extKind, gains or loses those of them that have effects. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed plugins and is unaffected.

- 107c1c6: `@aburi/types` exports the `derivedBy` tokens a language plugin writes for how a declaration is exported: `EXPORT_KEYWORD_DERIVED_BY` (`export-keyword`), `EXPORT_DEFAULT_DERIVED_BY` (`export-default`) and `EXPORT_CLAUSE_DERIVED_BY_PREFIX` (`export-clause:`, followed by the name a clause exports the declaration under). `@aburi/lang-typescript` writes them, and `@aburi/framework-next` and `@aburi/core`'s call resolution read them, so each is spelled once. Nothing a scan writes changes.
- f9d300c: LSP enrichment opens each file under the language id its extension names: `.tsx` as `typescriptreact`, `.jsx` as `javascriptreact`, `.js`, `.mjs` and `.cjs` as `javascript`, and `.ts`, `.mts` and `.cts` as `typescript` as before. All eight used to be opened as `typescript`, so the server read the JSX in a `.tsx`, `.jsx` or `.js` file as type assertions, and a `this.<method>()` call inside a JSX expression hovered as `any` and landed in `hintsRejected.ownerClassNotFound`. Such a call can now resolve like the same call outside JSX, provided the server answers for the document type it is now told. A file whose extension has no known id is still opened under its language's id, and each language and extension that has to be guessed this way is now reported once.

  A configuration that leaves the pass nothing to do is now reported instead of passing in silence: an `lsp.servers` key that names no loaded language plugin, such as `typescript` where the plugin id is `ts`, and a configuration in which no key matches at all, `"servers": {}` and `aburi scan --lsp` over a config with no `lsp` block included. `stats.lspEnrichment.enabled` now keeps its schema's promise: it is `false` when no language the scan found Symbols in has a server configured, and `aburi scan` says so. These lines arrive with the scan's other incidents, labelled with the side under `aburi diff`, rather than through the log. The docs and config schema now give `ts` as the key, and the `@aburi/types` patch carries the regenerated `lsp.servers` descriptions.

  `EnrichmentInput` takes the loaded plugins' language ids as a required `languageIds`, which `scan` fills in; a direct caller of `enrichWithLsp` passes them, or `null` to check no key. The lines come back as `EnrichmentResult.warnings` and `ScanResult.lspWarnings`, and as `ScanReport.lspWarnings` in the CLI. Minor for `@aburi/cli` rather than patch: `ScanReport` gains the required `lspWarnings`.

  Without `lsp.enabled`, which is off by default, or without an effect plugin, no fingerprint moves. With both, a caller in a `.tsx`, `.jsx`, `.js`, `.mjs` or `.cjs` file whose `this.*` call now resolves inherits that callee's effects, which moves its `logic` fingerprint, so an IR scanned before this release, compared with one scanned after, can report such a caller as changed. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed version and is unaffected.

- 1a41bef: LSP enrichment no longer guesses which class a hover means when two files declare a class of that name. A hover gives the owner class by name only (`(method) Repository.save()`), and when the caller's file declared nothing of that name the pass took the first one by Symbol id, so `this.save()` in a class extending `models/repository.ts`'s `Repository` could get a `high` edge into `lib/repository.ts`, a file the caller never imports. It now takes a class of that name in the caller's file, and otherwise the one class of that name elsewhere; when there are several, it writes no hint and counts the hover under `hintsRejected.ownerClassNotFound`. Among several, a dropped class that lacks the member is set aside, while a dropped class that has it still counts. Something of that name in the caller's file that is not a class, such as an interface or a `const` holding an object literal, is passed over; a `const` there used to give the call a `high` edge into the object's member. `@aburi/types` carries the reworded description of that bucket.

  The member is now looked up only in the file that declares the owner class, under that class's id with the member's name appended. The pass used to try the caller's file and then take any Symbol in the language named `Repository.save`, wherever it was, and that search by name is gone. A member that is not where the owner class's id says, or a class in the caller's file that lacks the member while another file's class has it, now leaves the call without a hint and is counted under `hintsRejected.memberNotFound`.

  A call these rules now decline could be resolved before, to a class or member the name alone could not single out, whether or not it was the one meant; and a call that went into a `const`'s member now goes to the class. With an effect plugin loaded, the caller loses that callee's effects or takes another's, and so does every Symbol in its transitive callers' closure, so each one's `logic` fingerprint moves unless it already carries an effect on that target. An IR scanned before this release, compared with one scanned after, can therefore report any of them as changed. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed version and is unaffected.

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

- 664e993: Effect plugins see the receiver a decorator was written through

  `ClassifyContext.owner.decorators` carried only each decorator's `name` and `boundary`, so an
  effect plugin could not tell `@tsed.Post()` from a `@Post()` imported from another library — the
  receiver that framework plugins already resolve against the file's imports never reached it. Each
  entry now carries `qualifier` when the decorator had one (`tsed` here), and omits the key for a
  bare decorator, as `Decorator` does. The field is optional, so existing plugins and code building an
  `OwnerSummary` compile unchanged. The element type is exported as `OwnerDecorator`, for helpers
  that take one decorator.

- 41a75a0: A decorator written in parentheses is named after what it encloses

  `@(Controller)` is legal TypeScript, and the extractor named it after its text, `(Controller)`. That
  name matched no framework's vocabulary, so a class decorated that way stayed unclassified even when
  the file imported `Controller` from `@nestjs/common`. `@(nest\n  .Controller)` also put a line break
  into `Decorator.name`. A name, a member path or a call in parentheses is now read through them:
  `Controller`, `Controller` with qualifier `nest`, and so on, also when only an argument inside
  them is malformed. `raw` still quotes the parentheses.

  TypeScript accepts any expression there, but the grammar does not. `@(x as any)`, `@(x!)` and
  `@(a[b])` reach the extractor only through error recovery, and there is no name to read from them.
  They keep their place in the list under the reserved name `<expression>`, exported as
  `UNNAMED_DECORATOR`, with the text in `raw`. `Decorator.name` is now always an identifier or that
  marker.

- 3dd0dd0: A Symbol's confidence shows on its heading, and the diff reports a change to it

  `Symbol.confidence` was written and validated but never rendered or compared, so a Symbol the
  machine was unsure of looked like any other outside the raw IR. Now:

  - Every Markdown heading that names a Symbol (component pages, `diff.md` entries, `explain`,
    kept or dropped), and the names-only row that replaces one under the size cap, carries
    `⚠ medium` or `⚠ low` after the kind when its confidence is not `high`.
  - `aburi diff` treats a confidence change as a change even when no fingerprint moved: the pair
    is `changed`, and counts toward `--fail-on changed`, or `moved+changed` when it also moved. A
    pair dropped on both sides stays `unchanged`. One edit can move every Symbol in a file, since
    a plugin may read a file-level signal such as an import.
  - `--fail-on confidence-changed` gates on that axis alone and takes a threshold;
    `--fail-on api-changed,logic-changed` ignores it.
  - `SymbolDelta` gains `confidenceChanged`, an optional boolean in `aburi.diff.v1.json` that the
    writer always emits.
  - `diff.md` adds a `- confidence: <base> → <head>` row to the entry, and a new
    "🎚 Confidence changes" section, above Syntax-only changes, holds entries whose API and logic
    did not change. The "no field-level detail" note no longer disappears beside a component or
    confidence row, since neither explains a fingerprint.
  - `symbolTitle` is exported from `@aburi/markdown-projection`.

### Patch Changes

- aedc9fd: A config that names a language or framework id where a plugin belongs (`"languages": ["ts"]`) now stops with exit 2 before any plugin loads, naming the plugin to write (`lang-typescript`), instead of failing the import with exit 3. A `components[].frameworks` value that is a plugin's name (`framework-nestjs`) is kept but reported on stderr with the framework id that plugin provides, or with the advice to remove it when the plugin provides none. A value in neither set (a framework id no plugin provides, or a typo) still passes unchecked, since the detector records framework ids no plugin provides. The v1 schema patterns are unchanged; tightening them is deferred to v2 (`config.md` §14.1). The `@aburi/types` patch carries the regenerated `PluginRef`, `components[].frameworks` and `Component.frameworks` descriptions.
- 5a9ebda: Load a plugin named by absolute path on every platform

  Only refs starting with `./` or `../` became `file:` URLs; everything else went to the ESM
  resolver as a package specifier. On POSIX an absolute path contains `/`, so it passed through
  verbatim and happened to import. On Windows it did not: `C:/plugins/x.mjs` failed with `Received
protocol 'c:'`, and `C:\plugins\x.mjs`, which contains no `/`, was prefixed into
  `@aburi/C:\plugins\x.mjs`. The same `aburi.json` therefore loaded on one platform and exited 3 on
  the other. An absolute path is now normalized and converted to a `file:` URL as well, and points
  at that file whatever the workspace root is; on Windows it may be written with forward slashes or
  backslashes, or name a UNC share.

  The conversion also fixes plugin file names containing `#` or `%` on every platform, POSIX
  included: passed through verbatim, `#` began a URL fragment and `%` a percent-escape, so the file
  was not found. Spaces were already fine.

  Refs that name a Windows drive in a way the platform cannot honour are now a config error, exit 2,
  where they used to reach the ESM resolver and fail as a plugin load at exit 3:

  - On Windows, a path rooted with no drive (`/opt/plugins/x.mjs`, `\plugins\x.mjs`) counts as
    absolute to Node but borrows a drive from elsewhere, and a drive with no root
    (`C:plugins\x.mjs`) resolves against whatever directory is current on that drive. Either could
    name a different file depending on where Aburi runs. The message spells the ref out with the
    workspace root's drive, or from the drive's root.
  - On any other platform, a ref naming a drive (`C:/plugins/x.mjs`, `C:\plugins\x.mjs`) — a
    Windows-authored config read in WSL, a container or CI — is reported as naming a drive this
    platform does not have, instead of as an unknown URL scheme or `@aburi/` package.

  Every ref is resolved before the first plugin is imported, so a refused ref stops the run before
  any plugin code has run, including plugins listed ahead of it.

  Relative paths are unchanged: they still have to start with `./` or `../`, and `.\plugins\x.mjs`
  still resolves as a package name. The `@aburi/types` patch carries the regenerated `PluginRef`
  description, which now names absolute paths.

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

## 0.4.0

### Minor Changes

- be8e2b9: One Symbol per declared entity, however many declarations wrote it

  A getter beside its setter, an overload beside its implementation, and a reopened namespace or
  interface each made `extractSymbols` emit two SymbolCandidates under one id. Integrity invariant 1
  (`ir-schema.md` §14) refuses that, and it is checked once over the finished document rather than
  per file — so `class Box { get value() {} set value(n) {} }` did not cost its own file, it ended
  the run and took every other file's Symbols with it.

  TypeScript models all three the same way: one entity, several declarations. So does extraction
  now. The first declaration claims the Symbol and every scalar on it; later declarations of the
  same id contribute their `derivedBy` and their body instead of becoming a second Symbol. First
  wins because legal source already orders them — TypeScript requires the class or function to
  precede the namespace merged into it, and requires a merge's declarations to agree on whether
  they are exported.

  Two constructs are handled before that rule rather than by it, because it would answer them
  wrongly:

  - **An overload declaration is skipped.** A `method_signature` in a class body declares nothing
    the implementation beside it does not, and it is written _first_ — so folding it as the leading
    declaration would report the member as body-less and give it the overload's parameter types.
    Top-level overloads have always behaved this way (`function_signature` is not in the statement
    switch); a class matches now, so the same source does not answer differently depending on where
    it is written.
  - **An accessor pair is led by the getter.** A property's type is what reading it answers, so
    taking the setter's signature would report the member as `(n) => void`.

  `SymbolCandidate` gains `mergedDeclarations?: MergedDeclaration<TNode>[]`: the further
  declarations, in source order, each carrying both its `bodyNode` and its `fullNode`. Without the
  field, folding a pair would drop the setter's body — a `set password(v)` that hashes the value has
  effects. Without `fullNode` on the entry, a reopened `enum E {}` would fingerprint as though the
  second declaration had never been written, because an enum candidate has no body at all. Only the
  bodies reach `walkBody`, which is what keeps a merged namespace from being walked twice. The key is
  absent, never empty, on a Symbol with one declaration, so the single-declaration path is untouched
  and no existing fingerprint moves.

  `derivedBy` and `decorators` join the same way. A lost `boundary` decorator is not cosmetic:
  `interface P {}` written above `@Controller() class P {}` is legal, so the declaration that claims
  the Symbol is the one carrying none.

  Two drop rules were reading one declaration where they should read all of them, and one was reading
  decorators nowhere. `classifySymbolDropHint` now honours a boundary decorator for every kind rather
  than only for classes — core's `decideSymbolDrop` answers `null` on a boundary and then defers to
  this hint, so an unguarded arm here is the one that decides. `classifyClassBody` reads class bodies
  only, so a merged `interface C {}` does not contribute members the class does not have.

  Two namespace fixes come with it, because folding a reopened namespace requires reaching one.

  An unexported `namespace` at statement position is parented under an `expression_statement`, which
  the statement switch never looked through — so every unexported namespace lost its own Symbol
  _and_ everything declared inside it.

  And a dotted `namespace A.B {}` is sugar for `namespace A { namespace B {} }`. Reading the dotted
  text as one qualified-name segment is what the id builder refuses, and the throw cost the file every
  Symbol it had; it declares one Symbol per segment now, with the body under all of them.

- 3774de6: Free the parse tree the language plugin hands over

  A WASM parse tree is not something the JavaScript garbage collector can reach. `lang-plugin.md`
  §8.1 says so and names the consequence — `RangeError: WebAssembly.Memory()` after some thousands
  of files — but told the plugin to free a tree it had already given away, and nobody on the other
  side picked it up. `@aburi/core` contained no `delete` call at all, so every file that parsed
  successfully left its tree in the WASM heap for the rest of the run.

  `LanguagePlugin` gains an optional `releaseTree(tree)`. `runFilePipeline` calls it once per
  non-null tree, in a `finally` that covers every way out of the file: the success path, a file
  withdrawn by a `recoverable: false` error, a file abandoned on `parseTimeoutMs`, and a throw out
  of `extractSymbols`, `walkBody` or `normalizeAst`. A plugin whose trees are ordinary
  garbage-collected objects omits the method and nothing changes for it.

  The core is the only side that can do this. `parseFile` gives the handle away at step 1 and the
  tree stays live until `normalizeAst` has read the last node out of it — a plugin that deleted
  its own tree on the way out would be handing back something already dead. The one place the
  plugin still frees it is a `parseFile` that fails _after_ parsing, where the caller never
  receives the handle.

  A release that fails is recorded rather than propagated. It runs in a `finally`, so a throw
  there would silently become the file's outcome — replacing the diagnostic a failing file was
  already carrying, and turning a file that produced a perfectly good set of Symbols into an
  extraction failure. The record is structural: `ScanResult.treeReleaseFailures` names the
  plugin, the file and what went wrong, because a leak is silent until the run dies of it, and
  by then it presents as `RangeError: WebAssembly.Memory()` charged to whichever unrelated file
  was being read when the heap ran out. `ScanReport` carries it to the CLI, which prints it
  grouped by plugin with what the leak costs. It moves no exit code: every one of those files is
  in the IR, so the artifact describes the workspace completely.

  A `releaseTree` declared as something other than a function is recorded there too, in its own
  words — a contract violation is deterministic and fixable in a line, and reading it through the
  same `TypeError` catch as a parser failure would describe it as one. A `null` `releaseTree` is
  read as "nothing to free", the way the optional call it replaced did.

  `@aburi/lang-typescript` implements it as `tree.delete()`, and is exported with `satisfies` so
  the method stays required on the exported type.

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

- ba9e505: `stats.lspEnrichment` says how many receiver hints the typed tier produced, used, and threw away

  `stats.lspEnrichment` counted requests and files and nothing about answers, so the one number a
  reader reaches for — did turning LSP on buy anything? — was not in the document. A hover that
  comes back on time carrying nothing this pass can read is a healthy row in every counter there
  was: it lands in `requestsIssued`, in neither failure counter, it resets the consecutive-failure
  tally, and its file still counts in `filesEnriched`. `requestsIssued: 40, requestsFailed: 0`
  described a run that resolved forty extra call sites and a run that resolved none, and §6.2 keeps
  errors out of the IR, so nothing else recorded the difference either.

  Three counters now do. `hintsProduced` is the hovers read all the way to a callee Symbol,
  `hintsConsumed` the call sites the resolver turned into an edge, and `hintsRejected` the five
  places in between where a hint is lost — `unparseableHover`, `ownerClassNotFound`,
  `memberNotFound` on the enrichment side, `kindMismatch` and `targetDropped` on the resolver's.
  Two sums hold and neither crosses the halves: every hover that came back without a failure is
  either produced or in one of the first three buckets, and every call site that found a hint at
  its key is either consumed or in one of the last two. A hint the untyped tier made unnecessary is
  in neither, which is the ordinary shape of a healthy scan rather than a fault.

  The three are additive optional fields on `LspEnrichmentStats` in `aburi.ir.v1`, Class B per
  `ir-schema.md` §1.1: the pipeline writes all of them whenever it writes the record, with
  `hintsRejected` carrying five zeroes rather than being omitted, so absence means the document
  predates the counters. A new `LspHintRejections` definition holds the buckets.

  Neither sum is checkable from the finished document, and §7.2 now says so rather than reading
  like an integrity invariant: `requestsIssued` also carries a `documentSymbol` per file, so the
  hover count the producer identity balances against is not an IR quantity, and the call sites that
  found a hint at their key are recorded nowhere. The tests hold both sums instead.

  The two halves are written by two passes, and the second cannot reach the first: the resolver
  runs after `enrichWithLsp` has returned. `ResolveCallGraphResult` therefore carries a new
  `lspHintUsage` — what the LSP tier consumed and what it declined — rather than the resolver being
  handed a stats builder it would otherwise depend on having, and `withHintUsage` folds the two
  together. `enrichWithLsp` returns the producer half as `LspProducerStats`, whose three counters
  are required where the IR type has them optional, so a caller assembling the passes itself is
  told by the type that `withHintUsage` is what finishes the record. Without that fold
  `hintsConsumed` and the resolver's two buckets stay at `0`.

  `aburi scan` prints the three totals when a run produced or refused a hint, so the question the
  counters answer does not require reading the IR.

### Patch Changes

- 203ea78: Read the three import forms that lost their dependency edge

  `import x = require('./m')`, an `import()` behind a magic comment, and an `import()` whose
  specifier is a template all produced no `ImportEdge` and no diagnostic — a file importing only
  through `require` looked import-free, and the calls through the missing binding fell out of
  relative resolution into the `no-match` bucket with nothing saying why.

  Each missed for its own reason. A require-equals hangs its specifier off an
  `import_require_clause` rather than the statement's `source` field, so the reader found
  nothing. A magic comment is a _named_ node, so the first argument of `import()` was the comment
  rather than the specifier. A template is a `template_string`, not a `string`, so the literal
  reader refused it.

  The require-equals edge is a **namespace** edge — `symbols: "*"` with the binding on
  `namespaceBinding` — and not the default binding it superficially resembles. `x` names the
  module object the way `import * as x from './m'` does, and call resolution acts on the
  difference: the namespace arm strips the head off `x.foo()` and looks for `foo` in the target
  file, where a `symbols: ["x"]` edge would send it looking for `x.foo` there, which the target
  does not have. `dynamic` is false because the field means "written as `import()`" and this
  form is not — and because both loops in `callgraph.ts` that read a file's edges skip a
  dynamic one, the value is also what keeps this import in reach of call resolution.

  A clause that did not parse is not read at all. The grammar admits nothing but a string
  literal for the specifier, so `require("a" + b)` is a syntax error — but error recovery
  leaves the operand it could read as a direct child of the clause with the `source` field
  attached, and reading it would answer `a`. `require('./m', 'y')` would answer the second
  argument.

  A template _with_ a substitution stays computed and stays silent, which is the boundary this
  change is careful about: joining a substituting template's fragments would answer `"./"` for
  `` `./${p}` `` — an edge to a module the author never named, and a worse answer than none.

  An empty specifier written in either new form (`import x = require("")`, `import(`)``) goes
  through the same gate as `import("")` and is reported as the empty specifier it is.
  `firstNonCommentChild` moves to `ast-helpers.ts`, where the decorator reader takes it too;
  `imports.ts` drops its private `findChildByType`, a duplicate of `ast-helpers`' `findChild`.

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

- f73eb46: Name the files neither revision analysed, in the diff rather than only on stderr

  `SymbolChange.status: "unknown"` covers a file **one** scan lost: the other document still holds
  its Symbols, the matcher has leftovers, and each one gets a status saying the answer is missing.
  A file skipped on **both** sides leaves no Symbols anywhere, so there is no leftover, no entry,
  and the diff said nothing at all:

  ```
  base, vendor/bundle.js skipped (over-size) → no Symbols from it
  head, vendor/bundle.js skipped (over-size) → no Symbols from it

  summary:      +0 -0 ~0 ↔0 ⤴0
  diff.json:    nothing
  diff.md:      nothing
  exit:         0
  ```

  Which is indistinguishable from having compared the file and found it unchanged.

  **This is the ordinary case, not the exceptional one.** Most skip reasons are deterministic
  properties of the file rather than of the revision — `over-size` on a generated bundle,
  `unroutable` on a language no loaded plugin claims, `parse-failed` on a file broken since before
  the branch was cut. So a workspace with a standing blind spot got a clean-looking diff on every
  pull request while a whole directory sat outside the comparison.

  `aburi diff` already named those paths on stderr. That is a cover note, not the artifact: a
  `diff.json` handed to a bot, or a `diff.md` pasted into a review, carried no trace — the same gap
  `stats.skippedFiles` closed on the IR side.

  **What was added**

  `DiffResult.notCompared[]`, one entry per path both skip lists hold, carrying `baseReason` and
  `headReason`, sorted by path. `diff.md` gains a `## 🚫 Not compared` section beside Unknown.

  - **A document-level field rather than a new status.** The diff has nothing to say about such a
    file at the Symbol level, because it has no Symbols from it on either side. The honest
    statement is about the run.
  - **The intersection, not the union.** A one-sided loss is already reported as `unknown`;
    listing it here as well would count one loss twice in two vocabularies that mean different
    things.
  - **Both reasons, never one.** They can differ — `parse-timeout` at the base and `over-size` at
    the head is one file that timed out once and is permanently too large — and the pair is what
    tells a reader whether a re-run is enough. The Markdown collapses them to one phrase only when
    they agree.
  - **No summary counter.** `unknown` and `depsUnknown` complete a census: they correct the
    counters beside them, which are undercounts by exactly that much. These files contributed no
    entry to any array on either side, so there is nothing to correct — the field scopes the
    document rather than qualifying a count.

  **Emitted unconditionally, empty array included.** The IR's convention for a field like this is
  Class B — omit the key when empty; the diff's is the opposite, per
  `docs/design/diff-algorithm.md` §10.1. An IR reader can fall back on `totalFiles - parsedFiles`
  to tell "nothing was lost" from "this writer could not say"; a diff reader has nothing to fall
  back on, so the writer says it. Schema-optionality covers only documents written before the field
  existed, and the Markdown section is omitted for those rather than reporting a clean run.

  **Not in scope.** `--fail-on` gains no token. A workspace with a permanent over-size bundle would
  trip a bare one on every pull request, which is an argument for a threshold rather than a flag,
  and the same question is already open for the dependency side.

  Nor does an entry carry a `detail`. Ref mode could supply one — it keeps both `ScanReport`s, and
  each `skipped` entry there has the size, the elapsed or the message a plugin refused the file
  with — but file mode runs no scans and never could, so the field would be present or absent for
  the same workspace depending on how the diff was invoked. It is also what the IR refuses to
  persist for the same reason (`ir-schema.md`, `SkippedFile`): an `unreadable` detail is an OS
  error message carrying an absolute path, and a canonical document whose bytes depend on where
  the repository was checked out is not byte-stable. This field carries exactly what
  `stats.skippedFiles` persists, which is what makes it available from both modes.

  Every `diff.json` gains the key, so a byte-exact or snapshot comparison against one written by an
  older version will differ.

  Verification: 9 cases in `packages/diff/test/not-compared.test.ts`, five ajv instance cases, one
  canonical byte-stability case that reverses both skip lists, five projection cases, and the CLI's
  symmetric-loss case extended to read the artifact it wrote rather than the value it returned. The
  primary fixture skips the same path for _different_ reasons on the two sides, because every
  fixture where they agree is blind to the two being swapped.

- 4c2d5aa: Record what the scan lost, and stop calling it removed API

  A file the scan gave up on left no trace **inside** the IR. `ScanResult.skipped` and
  `ScanResult.extractionFailures` are siblings of `ir`, and `writeCanonicalIR` serialises `ir`
  alone, so `out/aburi.ir.json` said only that `parsedFiles` was below `totalFiles` — which is
  equally true of an over-size file, a timed-out one and a withdrawn one, and names none of
  them.

  The next `aburi diff` then read every Symbol in that file as deliberately deleted API:

  ```
  scan @ main       → 400 symbols
  scan @ PR branch  → src/route.ts withdrawn, 380 symbols
  aburi diff        → 20 symbols "removed"
  --fail-on removed → trips, reporting an API deletion nobody made
  ```

  The scan's exit code was the only signal, and an exit code does not travel with the
  artifact. `parse-timeout` was the sharpest case: whether a file times out depends on how
  loaded the machine was, so the same commit produced the phantom on one run and not the next.

  ## `stats.skippedFiles[]`

  The Document now names them: `{ path, reason }[]`, sorted by path, one entry per file the
  scan stopped working on, whatever stopped it. The name is the one `component-detect.md`,
  `drop-list.md` and `lang-plugin.md` have each pointed at as planned.

  Class B per `ir-schema.md` §1.1 — the key is omitted when nothing was lost, so its presence
  answers "did this run drop anything" on its own, and absence _with_ `totalFiles > parsedFiles`
  identifies a document written before the field rather than a clean run.

  **No `detail`.** The scan carries one per entry — the size, the elapsed, the message a plugin
  refused the file with — but the `unreadable` detail is an OS error message containing the
  **absolute** path, and a canonical document whose bytes depend on where the repository was
  checked out is not the byte-stable artifact everything downstream assumes.

  Integrity **invariant #21**: when present, `skippedFiles.length === totalFiles - parsedFiles`
  and no path appears twice. This is a **read-side** check — inside Aburi's own scan both sides
  reduce to the same sum of the same two counts, so it cannot fire on a document Aburi wrote.
  What it guards is a document arriving through `readIR`, hand-edited or from another generator,
  that `aburi diff` is about to read to decide an absent Symbol is a loss rather than a deletion.
  Conditional on presence, because a document that predates the field cannot satisfy it and its
  absence is itself the answer.

  It does not cover a file that parsed successfully and yielded no Symbols: counted in
  `parsedFiles`, in no array, satisfying the check, and its Symbols still reported as removed.
  Withdrawal takes a plugin saying so, so a plugin that swallows its own error and returns an
  empty Symbol list withdraws nothing.

  `workspace.md` gains a "Files not analysed" section grouping the paths by reason, so a reader
  holding only the Markdown sees the same thing.

  ## `status: "unknown"`

  `aburi diff` reads that list. A leftover Symbol whose `source.file` the _other_ document never
  analysed is no longer `removed` (or `added`) but `unknown`, carrying `absentFrom` — the
  document that lost the file, so `head` reads as "this may still exist" and `base` as "this may
  not be new" — and the skip `reason`, which is what decides the reader's next move.

  Three properties this rests on:

  - **Classified after the five matching stages, never before.** A Symbol that moved _out of_ a
    lost file into a file the other document has is matched by stage 3 or 4 and stays `moved` —
    that document holds real evidence for it. Filtering the base list up front would throw the
    answer away.
  - **Both directions.** A file fine at head and withdrawn at base makes phantom `added` entries
    exactly as the reverse makes phantom `removed` ones.
  - **`dropped` leftovers keep their counters.** They produce no `symbols[]` entry on either
    side today and nothing gates on them, so `droppedAdded` / `droppedRemoved` still count them
    rather than gaining entries where there were none. Stated rather than silently different.

  A status of its own rather than the alternatives: suppression hides a Symbol that may
  genuinely have been deleted, and `removed` plus a flag shows an API deletion to every reader
  that does not know to look — including `--fail-on removed`, which is the whole reason the
  phantom mattered.

  `SymbolChange` gains a member, which is breaking for an exhaustive `switch` over `status`.
  `Summary.unknown` is optional rather than required, so a diff written before the counter stays
  schema-valid; `--fail-on unknown` counts the entries rather than reading it, so the gate
  answers about the document rather than about which writer produced it.

  ## What a reader sees

  ```
  ⚠ head IR reports 3 file(s) it did not parse but has no stats.skippedFiles to name them, …
  ```

  when a document dropped files but predates the field. `buildDiff` cannot invent the list —
  inferring it from `totalFiles > parsedFiles` would attach the doubt to whichever Symbols
  happened to be missing — so it reports what it can see, and the CLI says what it could not
  check. Both sides are examined.

  `diff.md` gains an `❔ Unknown` section directly after Removed, naming the file, the side that
  lost it and why. **Both** summary lines — the word form in `diff.md` and the glyph form on
  stdout — grow `· ?N unknown` when there is one, and neither carries a permanent `?0` when there
  is not. The glyph line matters most: with `stats.skippedFiles` present on both sides the stderr
  warning cannot fire, so it is the only place a run that lost a file says so without
  `--fail-on unknown`. `aburi diff` now renders it through
  `@aburi/markdown-projection`'s `projectDiffSummaryLine` rather than a byte-identical private
  copy, which is how the two came to disagree.

  `workspace.md`'s header reports `parsedFiles` beside `totalFiles` whenever they differ, so a
  document that lost files but predates `stats.skippedFiles` no longer renders byte-identically
  to a clean scan — the projection is a pure function with no stderr to fall back on.

  A file skipped by **both** scans produces no `unknown` entry: neither document holds Symbols
  from it, so the matcher has no leftover to classify. Most skip reasons are deterministic
  properties of the file, which makes symmetric loss the ordinary case rather than the
  exceptional one, and the diff would otherwise look exactly like one that compared the file and
  found it unchanged. `aburi diff` names those paths on stderr, capped. Representing them inside
  `diff.json` is left open: the only thing to say about such a file is that neither side read it,
  which is a statement about the run rather than about a Symbol.

  ## Not closed by this

  `aburi scan` still exits `0` when a plugin refuses every file in the workspace — the document
  now says so, but nothing gates on it.

  `aburi explain` and `aburi diff` still discard the incident report of the scans they run
  themselves, so a Symbol in a file the scan refused is answered with `No matches` rather than
  with a reason.

  `dependencies[]` is projected from the call graph, so a lost file's Symbols take their edges
  with them and `summary.depsRemoved` reports exactly the confidently-wrong deletion this change
  fixed for `symbols[]`. `unknown` is a `symbols[]` status only.

  Each of the three is tracked as its own issue.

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

- cafd4b8: Stop reporting success for a scan that read almost none of the workspace

  `runScan`'s exit code was `extractionFailures.length > 0 ? GATE : SUCCESS` and nothing about
  coverage reached it. A run that discovered 1200 files and withdrew every one of them wrote
  `out/aburi.ir.json`, exited `0`, and diffed against the next one as `+0 -0 ~0` — passing every
  `--fail-on` gate. The one guard that existed, `requireLanguagePlugin`, closes a single route to
  that shape and says in its own docblock why the shape is dangerous: it is a **success**, so the
  run that lost the workspace is the one that looks healthiest.

  **`parsedFiles === 0` now exits `3`**, with the line that accounts for the code printed above
  the census that is its evidence:

  ```
  ⚠ 1200 file(s) discovered, 0 parsed — 1200 as parse-failed. The IR is empty and will diff clean against any other empty IR.
  ⚠ 1200 file(s) contributed no Symbols: parse-failed=1200
  ⚠ parse-failed (1200) — the language plugin refused the source. Deterministic: fix the file, or the plugin.
      src/a.ts: parse reported a non-recoverable error at 1:1 — unexpected token
      …
  ```

  Two wordings from one condition, because the first move differs. Discovering nothing is a
  question about the config — `ignore`, `.gitignore`, `components[].roots`, whether a loaded plugin
  claims any extension here — so that line names those. Discovering files and parsing none is a
  question about whatever withdrew them, so that line names the reason that took the most, ties
  broken by the reason enum's order so the sentence does not depend on the order of the walk.

  **A workspace can set a floor above zero: `minParsedFileRatio` in `aburi.json`.** Absent by
  default. Where the line sits between "lost some files" and "lost the workspace" depends on the
  repository, and a default would red a build for a judgement nobody made. Set it and the scan
  gates when `parsedFiles / totalFiles` falls below it — `<`, not `<=`, the reading `--fail-on`'s
  thresholds already use. A floor of `0` is refused by the schema: nothing can fall below it, so
  the key would be a policy that does nothing.

  `@aburi/config` is released alongside the CLI because the key lives in `aburi.config.v1.json`,
  which that package inlines at build time and validates with `additionalProperties: false` at the
  root. The CLI bundles `@aburi/config` as an external, so a CLI published against the previously
  released config would reject a correct `minParsedFileRatio` with exit 2 — while the monorepo
  suite, which reads the workspace schema, saw nothing wrong.

  **The floor counts every skip reason.** `parse-timeout` is the one whose loss varies by machine,
  and so the one a floor is usually reached for, but it is not the only one that hides a blind
  spot: which reason produced the loss decides the fix, not whether coverage collapsed. Every
  reason is named per file directly below either way.

  **`keptSymbols` plays no part.** A file that parses cleanly and declares nothing is counted as
  parsed, which is correct — a repository of configuration and tests is not a failed scan — so a
  Symbol count says something about the code where `parsedFiles` says what this policy is about.

  **One construction.** `ScanReport` gains `parsedFiles` and `coverageFault`, computed once. The
  exit code derives from it, the incident report renders it, and `aburi diff` names it as the cause
  of its own exit, so the three cannot disagree about whether the run was green.

  **`aburi diff` names it.** `warnOnScanFault` said its wording comes from what the scan reported
  rather than from the gate condition "so a second reason arrives with the code right and the
  message still true", and fell back to `The base scan did not exit clean`. This is that second
  reason, and it now reads `The base scan parsed none of the 1200 file(s) it found`. A plugin
  exception is named first when both apply: a scan that threw on every file has the coverage fault
  as a consequence of it rather than as a second finding.

  The IR is written under both gates, as it already was for a plugin exception — a reviewer gets
  the partial artifact and a non-zero code rather than neither.

- 37715cd: Stop reporting a lost file's dependency edges as deletions

  `SymbolChange.status: "unknown"` stopped `aburi diff` reporting a withdrawn file's Symbols as
  deleted API. `dependencies[]` had the identical defect and was untouched by it.

  `IR.dependencies` is projected from the resolved call graph, so a Symbol that never reached a
  document takes every edge it participated in with it. `diffDependencies` compared the two arrays
  by `(from, to, via)` and reported whatever the head lacked as removed:

  ```
  base                       → gone.ts#gone → kept.ts#kept, kept.ts#kept → gone.ts#gone
  head, src/gone.ts withdrawn → (neither edge)

  summary.removed:     0     ← correct since stats.skippedFiles landed
  summary.depsRemoved: 2     ← two dependencies nobody deleted
  ```

  The second edge is the half that is easiest to miss. `kept` is in both documents, so the edge
  reads as a call the author removed; it disappeared because the _callee's_ file was never read.

  An edge one document holds is now `unknown` when the other never analysed the file an endpoint
  lives in, carrying `absentFrom` on the same reading as the Symbol side and `lostFiles[]` naming
  the files with the reason each was skipped.

  **Where it differs from the Symbol side, and why**

  - **The endpoint's file comes from the document that holds the edge**, read out of
    `symbols[].source.file` rather than out of the id's path segment. That is the same space
    `stats.skippedFiles[].path` is in and the same space Symbols are classified by, so a Symbol
    reported `unknown` and the edges it took with it cannot disagree about which file went
    missing. Parsing the id would have been a second answer to the same question, and nothing in
    the schema forces the two to agree.
  - **`lostFiles` is a list where `SymbolUnknown` carries one `reason`.** An edge has two
    endpoints: they can sit in two files skipped for two different reasons, one saying re-run and
    the other saying fix something. An intra-file edge collapses to the single file it lost.
  - **Component-level edges are never reclassified.** A Component is an aggregate over roots and
    has no file to lose, so a component endpoint is simply absent from the lookup — no special
    case, and now stated in `docs/design/diff-algorithm.md` §6.2.1 rather than left to be
    rediscovered as an asymmetry.

  A direction or effect flip stays an added + removed pair, with no loss check. Not because
  neither document lost an endpoint file — nothing forbids a path from being both a `source.file`
  and a skipped one — but because both documents _hold_ the edge, so neither is silent about it,
  and `unknown` explains silences.

  `dependencies.unknown[]` and `summary.depsUnknown` are schema-optional only so a diff written
  before they existed stays valid. A current writer always emits both, empty array and zero
  included — unlike the IR's `stats.skippedFiles`, no arithmetic elsewhere in the document would
  let a reader tell "nothing was unknown" from "this writer could not say".

  `diff.md` gains an `### Unknown — the other revision never read one end` group under Dependency
  changes, each line naming the file and the reason. It is not split by level the way the added and
  removed groups are, because only a Symbol endpoint has a file to lose.

  **Not in scope.** `--fail-on` has no dependency token — none exists for `depsAdded` or
  `depsRemoved` either — so the harm here was to `diff.json` consumers and to the Dependency
  changes section, not to the CLI gate. Adding a dependency gate family is its own decision. And a
  file **both** revisions skipped still produces nothing: neither document holds an edge from it,
  so there is no leftover to classify, which is the deps-side face of a gap `aburi diff` reports on
  stderr and the artifact does not.

  `diffDependencies`' new `sides` parameter is **required**. Optional, it would have restored the
  defect silently: a two-argument call classifies every edge into a lost file as a deletion again
  while still writing `unknown: []`, which this schema defines as "nothing was unknown" rather than
  "nobody looked". A caller with no skip list says so by passing a side view whose `lostFiles` is
  empty. `dependencySideView(ir)` is exported to build one, and is the single construction site —
  `buildDiff` feeds the same object to its own Symbol classification, so the two cannot drift.

  For a direct caller the classification of any edge is unchanged when the side views carry no
  losses; the returned object gains an always-present `unknown` array it did not have before, which
  a deep-equal or a snapshot will see.

  Verification: 18 tests in `packages/diff/test/unknown-dependencies.test.ts`, four ajv instance
  tests, a canonical byte-stability case that reverses the input order, and four projection tests.
  Two of the diff tests exist because the rest of the file could not see the difference between
  resolving an endpoint through `source.file` and parsing its id: every other fixture has the two
  equal by construction, so they use a Symbol whose id says `src/old.ts` and whose `source.file`
  says `src/actual.ts`, in both directions.

- 14bdb6b: Separate the `LanguageId` and `PluginRef` vocabularies

  `aburi.json` uses the key `languages` at two nesting levels with two different
  vocabularies: the top-level array holds plugin refs the loader resolves as module
  specifiers, while `components[].languages` holds `LanguageId`s constrained to
  `^[a-z][a-z0-9]*$`. Both writers conflated them.

  - `LanguagePlugin` gains a required `languageId` field. `@aburi/core` projects it into
    `IR.workspace.languages`, which previously received `manifest.name` and therefore
    emitted `"lang-typescript"` — a value that fails the frozen `aburi.ir.v1` schema for
    every first-party plugin. Third-party language plugins must add the field.
  - `LanguageId` is now a branded type constructed through `makeLanguageId` (exported from
    `@aburi/core`), so a manifest name can no longer be assigned where a language id belongs.
  - `aburi init` writes plugin manifest names (`lang-typescript`, `framework-nestjs`) in the
    top-level arrays and keeps `LanguageId`s inside `components[]`. It previously wrote
    detector ids, so the loader looked for the non-existent `@aburi/ts` package and the
    documented `init` then `scan` quick start failed on every project.
  - `InitReport` gains `unmappedLanguages` / `unmappedFrameworks`, and the CLI warns about
    them. A detected language with no first-party plugin leaves `languages` empty, which is
    otherwise invisible until the next command stops.
  - `--with-suggestions` names the language plugin first, per `cli-spec.md` §4.6: it is a
    hard requirement for the next `aburi scan`, where a framework plugin only widens
    classification.
  - `aburi scan` refuses to run when no language plugin resolves, instead of writing an IR
    with zero Symbols and an empty `workspace.languages` at exit 0. That document fails the
    schema's `minItems: 1`, and two of them diff to `+0 -0 ~0` — so every `--fail-on` gate
    downstream passed regardless of what changed.
  - New integrity invariant #18: `workspace.languages` is non-empty, every entry satisfies
    the `LanguageId` grammar, and every `Symbol.language` appears in it. It also covers an IR
    read off disk, which `readIR` brands without validating.

### Patch Changes

- 8ce6ed4: Record a filename Aburi cannot build an id from, instead of ending the scan on it

  `discoverFiles` called `toPosixRelative` outside any `try`. That constructor runs the **Symbol
  id** path grammar, which refuses `:` and `#` — both legal POSIX filename characters, and `#`
  legal on Windows and macOS too. One such file anywhere in the tree threw a `CoreError` naming the
  id constructor, and the whole walk died with it. Further down that same loop, a file that cannot
  even be `stat`ed is recorded on `skipped[]` and the walk continues.

  Both are "one file cannot be handled". They now reach the user the same way:

  ```
  ⚠ 1 file(s) contributed no Symbols: unroutable=1
  ⚠ unroutable (1) — no route into the IR exists for them, decided before either was read. …
      src/od#d.ts: its path segment "od#d.ts" contains "#", which a Symbol id is split on, so nothing declared in this file could be given an id
  ```

  **The Document names it.** `stats.skippedFiles[].path` is held to the shared path rule
  (integrity #10), which admits both characters — only the _id_ grammar refuses them. So the file
  is counted in `totalFiles`, excluded from `parsedFiles`, and listed by path, and everything built
  for lost files answers honestly with no change: `aburi explain` says the IR never analysed it, and
  `buildDiff` puts it in `notCompared[]` when both revisions lost it.

  `@aburi/types` is released with it: the reason's description in `aburi.ir.v1.json` is mirrored
  into `packages/types/src/generated/ir.ts` by codegen, and that package is published. Only
  descriptions changed, so the bump is a patch.

  **Reason: `unroutable`, generalized.** Two producers, one meaning — _no route into the Document
  exists for this file, decided before it was read._ The router refusing an extension and the id
  grammar refusing a name are the same answer with different causes; the skip `detail` says which,
  and a reader with only the Document can tell from the path, since the second cause is visible in
  it and `detail` is deliberately not projected. A distinct `unnameable` would be the better model and is not available: `reason` is a
  closed `enum` in `aburi.ir.v1.json` and, by `$ref`, in `aburi.diff.v1.json`, so a document
  carrying a new value is rejected by any validating reader. Recorded as a v2 shape in
  `ir-schema.md` §15.4 with that reasoning.

  **The subject is the offending path segment, not the file.** A separator in a directory name
  disqualifies every file beneath it, and none of those filenames is at fault — `src/v#1/util.ts`
  is fixed by renaming `v#1`, and a line blaming `util.ts` sends the reader to rename the wrong
  thing. When the basename is the offender the two coincide.

  **`toDocumentPath` beside `toPosixRelative`.** The path rule and the id rule are now separate
  entry points, because the two answers call for different responses. A path that is not
  workspace-relative at all is a caller handing over something from outside what the Document
  describes, and there is nothing to record — still fatal. A path that merely cannot host an id is
  one file to skip, and the skip entry names it using exactly the rule that will accept it.
  `symbolIdSeparatorSite` answers the second question without an exception and names the segment
  that holds the separator, and the id grammar enforces the rule through the same helper so the two
  cannot drift. `toPosixRelative` now has no caller inside this workspace — the walk records rather
  than refuses, and `makeSymbolId` runs the rule where the id is minted — but it stays as public
  API for a caller that wants the refusal up front.

  **`aburi explain` stops claiming a `#` argument that is not an id.** `cli-spec.md` §7.2 has always
  said the id arm applies to a string that "matches the `<language>:<path>#<qname>` form"; the
  implementation took any `#` and answered "no such Symbol id" for it. That was invisible while no
  `#`-named file could be in a document — and it would have made the file arm unreachable for
  exactly the files this change adds. The id arm now claims the argument only when it is one, and
  §7.2's file arm loses its "contains no `#`" clause, which the same change falsifies.

- 54881d5: Withdraw a file its language plugin refused to parse

  `ParseError.recoverable` has been documented since the plugin types were written:

  ```ts
  /** false → core skips this file. */
  recoverable: boolean;
  ```

  `lang-plugin.md` §7.1 said the same, in more detail: _"the file is skipped, excluded from
  stats.parsedFiles, warning log"_. No non-test code in `packages/**` read the field — every
  occurrence was a write. What actually withdrew a file was `ParseResult.tree === null`, a
  separate signal a plugin sets independently.

  So a plugin following the documented contract — return the tree you managed to build, mark
  the error `recoverable: false` to say "do not use this file" — got its file extracted
  normally. No error, no warning; the instruction was ignored.

  `@aburi/lang-typescript` never noticed. The only `recoverable: false` it emits is paired
  with a null tree, so the real gate fired anyway, and a plugin reasoning from the type
  doc rather than from that coincidence got different behaviour from the one it asked for.

  ## What happens instead

  The two signals are read as one condition. A file is withdrawn when its parse returned no
  tree **or** reported any error marked non-recoverable:

  - no Symbols reach the IR, and `extractSymbols` / `walkBody` / `normalizeAst` are never
    called for it;
  - `ScanResult.skipped` gains an entry with `reason: "parse-failed"`, whose `detail` quotes
    the refusing error's message and position. With no tree and no such error it quotes the
    first recoverable one instead, because a withdrawn file is excluded from the CLI's
    recoverable-error count and this line is then the only place its errors can be read;
  - `stats.parsedFiles` excludes it while `stats.totalFiles` still counts it;
  - the core logs a warning.

  Its **parse errors are still reported** on `ScanResult.parseErrors`, for the reason a
  timed-out file keeps its own: they are diagnostic rather than IR, and here they are the
  entire account of why the file went. Its **import edges are kept** — a file whose contents
  could not be used still told us truthfully what it imports, the one place this differs from
  a file abandoned on its `parseTimeoutMs` budget, which is being withdrawn deliberately.

  Reading the flag also gives a plugin something it did not have: a way to reject a file it
  _could_ parse — a wrong-dialect source, a generated blob — without fabricating a null tree
  to be heard.

  ## The two other halves of that sentence

  The doc promised three things and the code delivered one, _including for the null-tree case
  it did implement_: a file with no tree was excluded from `parsedFiles` and otherwise
  invisible — no `skipped` entry, no warning. Both now happen for both conditions, so
  `ScanResult.skipped` finally answers "why is this file missing from the IR" exhaustively.

  That makes the count derivable from the list, so the counter beside it is gone. On the public
  surface the identity is now `stats.parsedFiles = stats.totalFiles - ScanResult.skipped.length`:
  one subtraction, where before a withdrawn file was both listed and counted and would have been
  netted out twice, reporting two files lost for one.

  What the length has to mean is _at most one entry per file_, which rests on every branch that
  records a skip ending the file's turn in the loop.

  `SkippedFile.reason` widens by one member, which is breaking for an exhaustive `switch`
  over it. `ScanReport.skipped[].reason` is narrowed from `string` to that union, so the CLI
  report now fails to compile if a member is renamed rather than silently reporting zero.

  `ParseError.recoverable` is read as exactly `false`, not as a falsy value. Plugins arrive as
  plain JavaScript through a `PluginRef`, and a plugin that simply omits the key would otherwise
  have every file it reported any parse error on withdrawn, silently and at exit `0`. Read
  literally, such a plugin is left where it was before the field was read at all.

  ## The CLI stopped calling a refusal recoverable

  `⚠ N file(s) had recoverable parse errors.` counted every file on `ScanResult.parseErrors`,
  which now includes files withdrawn _for an error that said it was not recoverable_. The
  counts are split:

  ```
  ⚠ 3 file(s) had recoverable parse errors.
  ⚠ 1 file(s) could not be parsed and were left out of the IR.
  ```

  `ScanReport.parseErrorCount` counts files whose errors the plugin called recoverable; the new
  `ScanReport.parseFailureCount` counts the ones it refused. The split is by what the plugin
  said rather than by what reached the IR — a file abandoned on its `parseTimeoutMs` budget is
  counted on the first line and is not in the document, because its errors really are all
  recoverable and they are the reason that path keeps them.

  `aburi scan` stays at exit `0`. An unparseable file is a property of the source, like an
  over-size or timed-out one; `extraction-failed` remains the only reason that gates
  (cli-spec.md §5.4). The same row promised exit `1` on a "cascade of unrecoverable parse
  errors", which nothing implemented and which this change contradicts outright; it now
  describes the read failures that really do end the run.

## 0.2.0

### Minor Changes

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

- df2f3ec: Report why calls stay unresolved instead of dropping them silently.

  `docs/design/slice-view.md` §5.4 gives calls with `resolved: null` no `CallEdge`,
  so a Controller → Service pair whose link the resolver could not identify shows
  up as two unrelated singleton Slices. The behaviour is intentional and unchanged
  — what was missing is any way for a reviewer to tell that apart from a genuinely
  disconnected change. This implements the diagnostic surface
  `docs/design/call-resolution.md` §8.1 had specified but left unbuilt, and with it
  the previously unsatisfiable test criteria CR27 / CR28 / CR29 of §10.4.

  `resolveCallGraph` now classifies every unresolved call into one of the five
  §8.1 buckets — `local-scope`, `external`, `dynamic`, `ambiguous`, `no-match` —
  using a fixed precedence so an unchanged workspace always reports the same
  numbers. Which calls resolve, the `CallEdge[]` they produce, and the resulting
  `slices[]` are all byte-identical to before.

  Surfaces:

  - `aburi scan` and `aburi diff` print one stdout line, e.g.
    `calls 1310 · resolved 1203 · unresolved 107 (external 30 · dynamic 60 · no-match 17)`.
    Zero-valued buckets are omitted. When the head IR predates the counter,
    `aburi diff` omits the line rather than printing misleading zeroes, and says so
    on stderr so the absence is not itself silent.
  - The `## 🧵 Slice View` section of `out/diff.md` gains a note when any member
    carries unresolved calls, plus a `⚠ N unresolved calls` marker on the affected
    members and singletons. Computed from the IR Symbols the diff already embeds —
    `aburi.diff.v1.json` is unchanged and `SliceRecord` gains no field.
  - `aburi explain <symbol> --debug-resolution` renders a `## Call resolution`
    table with the per-call bucket and, for `ambiguous`, the competing candidates.
    Per-call reasons are not persisted in the IR (§8.1), so the flag always
    rescans and is rejected alongside `--no-rescan` or `--ir`.

  No CI gate and no tuning knob was added: `--fail-on` is untouched, and
  `--debug-resolution` changes only what is printed
  (`docs/design/overview.md` §2, `slice-view.md` §14.7).

  Schema addition (non-breaking, additive per `ir-schema.md` §15.2): `Stats` grows
  an optional `callResolution` object holding `totalCalls`, `resolvedCalls`, and
  the five `unresolved` bucket counters. It is optional so documents produced
  before the field existed stay valid v1, but the current scan pipeline always
  emits it. New IR integrity invariant #15 re-derives all three numbers from
  `symbols[]`, so the census cannot drift from the document it describes.

  Public API additions:

  - `@aburi/types`: `CallResolutionStats` and `UnresolvedCallBuckets` (generated
    from the schema), plus the non-schema `UnresolvedCallBucket` /
    `UnresolvedCallDiagnostic` records. `CallCandidate` gains an optional
    `dynamicReceiver` flag — language plugins set it when the callee's receiver was
    an expression (`getRepo().save()`), which normalization otherwise collapses
    into something indistinguishable from a qualified name.
  - `@aburi/core`: `resolveCallGraph` returns `stats` and `diagnostics` alongside
    `symbols` / `edges`, accepts an optional `dynamicCallSites` input, and exports
    `makeCallSiteKey`. `ScanResult` gains `unresolvedCalls`.
  - `@aburi/markdown-projection`: `formatCallResolutionLine`, and an optional
    `unresolvedCalls` field on `ProjectSymbolExplainContext`. Explain output is
    byte-identical when it is omitted.
  - `@aburi/cli`: `DiffReport.callResolutionLine`, `ScanReport.callResolutionLine`
    / `ScanReport.unresolvedCalls`, and `ExplainOptions.debugResolution`.
  - `@aburi/lang-typescript`: reports `dynamicReceiver` for call, subscript, and
    parenthesized-expression receivers. Call target strings are unchanged, so no
    fingerprint moves.

- 2c5366d: Add `@aburi/framework-express`, a new framework plugin that classifies Express
  sources into five `framework:express:*` extKinds so Router-based apps and
  plain `app.get(...)` registrations can be scanned by Aburi.

  Recognised shapes (first-match-wins in the order listed):

  - `framework:express:router` — `const r = Router()` / `const r = express.Router()`
  - `framework:express:route` — `receiver.<method>(path, handler)` where `<method>`
    is one of `get` / `post` / `put` / `patch` / `delete` / `all`
  - `framework:express:middleware` — `.use(...)` with an arity-3 inline handler
    (or an identifier reference — flagged with `medium` confidence)
  - `framework:express:error-middleware` — `.use(...)` with an arity-4 handler
  - `framework:express:mount` — `.use(pathLiteral, identifier)` two-arg shape

  Confidence is `high` when the file imports `express` (ESM or CommonJS
  `require('express')`) and `medium` otherwise — the classification survives so
  the workspace projection still surfaces the shape, but consumers can treat
  medium-confidence rows as candidates for review.

  `@aburi/lang-typescript`: extends `extractSymbols` to promote module-level
  member-call expression statements (`app.get('/x', handler)`) into a new
  `kind: "call"` `SymbolCandidate` when the leaf method is in a small
  framework-registration whitelist. Symbol.id qnames are position-independent
  (`receiver__method[__pathSlug]__d<N>`) so IR fingerprints stay stable when
  leading imports or comments shift the source lines below.

  `@aburi/types`: adds `"call"` to the `SymbolKind` union and an optional
  `confidence?` field on `SymbolClassification` so framework plugins can express
  "matches the shape but I can't fully anchor it" (Express `.use(logger)` is
  `medium` unless the file imports `express`). Both fields are additive and
  optional — existing plugins (react / next / nestjs) remain unaffected.

  `@aburi/core`: the scan pipeline now threads `SymbolClassification.confidence`
  through to `Symbol.confidence`. When no framework classifier matches, or the
  winning classifier omits confidence, the value collapses to `"high"` at the
  `mergeFrameworkClassification` boundary so downstream code always sees a
  single, concrete `Confidence` encoding.

- 14bcd59: Settle what "no value" looks like in the IR, and make every writer say it the same way.

  `aburi.ir.v1` had two ways to spell an absent value and no rule for choosing between them. `SourceRange.startColumn` was written as an explicit `null`, `Signature.inferredThrows` had its key dropped entirely, and `Symbol.component` was never written at all — three conventions inside one document, none of them stated anywhere. Consumers absorbed the cost: `Symbol.component` and `Symbol.signature` each forced a `x === null || x === undefined` check at every read site, because a field that can be absent _and_ null has three states standing in for two meanings.

  Those checks stay. Writers are now consistent, but a document written before that cannot be rewritten, and `aburi diff` reads a committed IR as its base — so the reader half of the rule ("an absent Class A key reads as `null`") is what carries compatibility, and every `?? null` in the core, diff and projection packages is that rule's implementation rather than clutter to be cleaned up. A regression test now pins it: an IR with the keys stripped still validates, still passes the integrity check, and still diffs clean against one that has them.

  `ir-schema.md` §1.1 now fixes the rule, and the classification follows mechanically from the declared type rather than from anyone's judgement: a nullable optional is **Class A** — the writer always emits the key, carrying `null` when there is no value, and a reader treats an absent key as `null`. A non-nullable optional is **Class B** — the key's presence is itself the signal, so the writer omits it rather than substituting `[]`, `false`, or `null`. Every optional property in the schema now states its class in its `description`, which reaches plugin authors as JSDoc on the generated types, and a test fails on any future optional that lands without one.

  The writers that disagreed with the rule now follow it. `Symbol.component` and `Component.description` are emitted as explicit `null`, so a detected Component and a configured one have the same shape. Two output changes come with that, both in `@aburi/cli`: every Symbol gains `"component": null` and every Component gains `"description": null`, and a config-declared Component **loses** `publicApi` / `frameworks` when they are empty, where it previously wrote `[]`. Fingerprints, dependencies and stats are byte-identical either way. A config entry that omits `languages` now falls back to `["ts"]` as detection already did, instead of writing an `[]` that the IR schema rejects.

  `SymbolCandidate.source` is typed as the new `WrittenSourceRange`, which requires both column keys. A language plugin that builds a `SourceRange` without them no longer compiles. This is the one breaking change here, and it is deliberate: `serializeCanonical` drops `undefined` properties, so an omitted column is invisible in TypeScript and visible only in the emitted bytes. Plugins that already write `startColumn: null, endColumn: null` — as the in-tree TypeScript plugin does — need no change. The read-side `SourceRange` stays optional on purpose, because an IR loaded off disk may predate the rule and must remain representable.

- f56e21b: Add Slice View clustering to `aburi diff`. Changed Symbols are grouped into
  weakly-connected components over the union of base and head call edges
  (Union-Find WCC), and rendered in `out/diff.md` under a new `## 🧵 Slice View`
  section positioned between `## 🔧 Logic changes` and `## ➕ Added`. Each Slice
  appears as a `### slice:<smallest-member-id>` heading with the member count
  and one bullet per member (short qname, status label, `file:line`, and a `↳`
  delta-axis summary). Singleton Slices collapse into one `<details>` "Standalone
  changes" fold. Empty `slices[]` omits the Markdown section entirely.

  Schema addition (non-breaking, additive per `ir-schema.md` §15.2): the
  `aburi.diff.v1.json` output now carries an optional top-level `slices` array
  whose entries are `{ id: string; members: string[] }`. The array is always
  emitted (empty when no Node-eligible change exists).

  Public API additions:

  - `@aburi/core`: `computeWeaklyConnectedComponents<TNode>` (generic Union-Find
    WCC utility) and `reconstructCallEdgesFromIR` (rebuilds `CallEdge[]` from a
    scanned IR's `Symbol.calls[].resolved` fields).
  - `@aburi/diff`: `computeSlices` + `SliceInput` — pure clustering function
    consumed by `buildDiff`.
  - `@aburi/types`: `SliceRecord` re-exported from the package barrel.

  No CLI flag was added and no `--fail-on` selector was extended, per
  `docs/design/slice-view.md` §11.4 / §14.7. The `slices[]` output is deterministic,
  idempotent, input-order-insensitive, and local under the guarantees enumerated
  in §10 of the same document.

### Patch Changes

- c913783: Enforce the `SliceRecord.id` anchor derivation instead of trusting it.

  `docs/design/slice-view.md` §7.1 defines a Slice id as `"slice:" + members[0]`,
  but `aburi.diff.v1.json` only constrains it with `pattern: "^slice:"`. Neither
  the derivation nor the §8.2 ascending `members[]` order can be written in
  JSON Schema 2020-12 — both compare one property against another — so
  `{ id: "slice:foo", members: ["bar", "baz"] }` validated cleanly, and a reader
  that reconstructed the anchor from the id would name a Symbol the Slice does
  not contain. `computeSlices` also had no post-condition of its own: that
  `members[0]` is the lexicographically smallest member held only because
  `computeWeaklyConnectedComponents` sorts each component, one layer below the
  pass and invisible from it.

  The derivation now lives in exactly one function, and `computeSlices` validates
  every `SliceRecord` it builds before returning it — an empty `members[]`, a
  non-strictly-ascending `members[]`, or an `id` that is not `"slice:" +
members[0]` raises `DiffError` with the new code `slice-invariant-violated`.
  Emitted output is byte-identical to before; the check only fires on a producer
  bug. `docs/design/slice-view.md` gains §7.4 describing the three enforcement
  layers, §8.2 now states that the member order is strictly ascending and why,
  and §13.7 adds the test criteria SV23–SV25.

  Public API additions:

  - `@aburi/diff`: `sliceAnchor(record)` returns `members[0]` — the anchor — and
    never derives it from `id`, so no consumer has a reason to strip the `slice:`
    prefix. `sliceRecordViolation(value)` takes `unknown` and reports which
    clause broke as a `SliceRecordViolation` (`kind` / `subject` / `message`), so
    a validator can classify a verdict without parsing prose and cannot crash on
    the untyped documents it exists to reject.
    `assertSliceRecordInvariant(record)` is its throwing form.
  - `DiffErrorCode` grows `"slice-invariant-violated"` (code additions are
    non-breaking).
  - `@aburi/cli`: `classifyDiffError(error)` maps a `DiffError` onto the exit-code
    table. `slice-invariant-violated` now exits 1 as a `runtime-error` naming
    itself an Aburi bug, instead of exit 2 as a `config-error` that would send the
    reader searching `aburi.json` for a fault that is not there. Every other
    `DiffError` keeps its existing exit 2.

  `@aburi/core` documents the two output-ordering guarantees
  `computeWeaklyConnectedComponents` has always provided — each component sorted
  by ascending key, components sorted by their first element — since Slice View's
  anchor rule depends on the first of them. `@aburi/markdown-projection` replaces
  a `members[0] as string` cast with a real check; it still reads `members[0]`
  directly rather than importing `sliceAnchor`, keeping the renderer free of a
  dependency on the engine that produces what it renders.

  `schema/aburi.diff.v1.json` is unchanged apart from two `description` strings
  recording that `id` is derived and that consumers read `members[0]`; those flow
  into the generated `SliceRecord` doc comments in `@aburi/types`. No keyword was
  added to the schema file: v1 is frozen and published for validators outside
  this repository, and a non-standard keyword there would make every strict-mode
  validator reject the schema itself. The derivation check is instead registered
  as an Ajv keyword by the validating consumer — `packages/diff/test/schema.test.ts`
  layers it onto the shipped schema and rejects a wrong anchor the same way a
  wrong prefix is rejected.

## 0.1.0

### Minor Changes

- 19f2494: Introduce the `@aburi/types` package. Auto-generates TypeScript declarations from the four public JSON Schemas (`aburi.ir.v1`, `aburi.config.v1`, `aburi.diff.v1`, `aburi.plugin.v1`) via `json-schema-to-typescript`, and adds hand-written contracts for `LanguagePlugin`, `EffectPlugin`, `FrameworkPlugin`, `VocabRegistry`, and the supporting `SymbolCandidate` / `CallCandidate` / `ParseResult` / `*Context` graph. Build artifact is `.d.mts` with an empty runtime stub. Regenerate with `pnpm --filter @aburi/types codegen`.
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

- a8882f0: Introduce the `@aburi/plugin-registry` package. Validates plugin manifests via ajv against `aburi.plugin.v1.json`, then registers their owned extKind / effect id / framework / derivedBy namespaces while enforcing reserved-namespace exclusivity (`core` / `aburi` / `_` / `framework:hint`), xPrefix derivation and consistency, type-namespace ownership, prefix-id shadowing, and prefix-prefix overlap in both directions. Surfaces `VocabRegistry`, `RegistryError`, `loadPluginManifest`, `parsePluginManifest`, and the `RESERVED_NAMESPACES` / `TYPE_NAMESPACE_RULES` constants.

  `@aburi/types` patch: `EffectVocab.description` and `ExtKindVocab.{baseKind, description}` are now nullable to model registry resolution through prefix ownership (`findEffect` / `findExtKind` return non-null for prefix-owned ids that the plugin did not enumerate individually).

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
