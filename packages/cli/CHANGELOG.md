# @aburi/cli

## 0.13.0

### Minor Changes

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
- db075e8: **framework-koa** is new: it reads Koa apps, the routers of `@koa/router` and `koa-router`, their routes, middleware and mounts (`routes()`, `koa-mount`, `koa-compose`, `koa-combine-routers`, `koa-route`), and the functions that register on an app or a router they are handed or make. Each route is declared at the path it is served at, through every prefix and mount across files, and names the middleware ahead of its handler.
  
  **framework-astro** is new: it reads the endpoints under `src/pages`, the site's middleware with what `sequence()` composes, and the actions `src/actions` holds, each endpoint and action at the path it is served at, with the functions of the app's own it is wrapped in as its middleware. `.astro` files are not read.
  
  `aburi init` writes them for a package that depends on `koa` or `astro`, with `effects-node` beside both and `effects-fetch` beside Astro's. `aburi diff --fail-on middleware-removed` reads what guarded a route of the two: a Koa app's or router's `use`, an entry of an Astro `sequence(…)`, and the wrapper of an endpoint or an action.
  
  **lang-typescript** makes a Symbol of its own of a top-level `router.del("/users/:id", handler)` and `router.redirect("/old", "/new")`, as it does of a `router.get(…)`. Both were part of `<module>`.
  
  **core** exports `valuesReturnedBy`, what a function's own statements return, `statementsRunBy`, those of the blocks it holds among them, and `isInlineFunction`. What `wrapperName` asks of each argument is told its position too.
  
  **framework-hono** no longer exports `HonoImports` and `honoImportsOf`, which nothing but the plugin read. **framework-sveltekit** shares its reading of `sequence()` and of `actions` with the new plugins; what a scan records of it is unchanged.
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
- eb88990: What a Rust type derives, and the attributes on it and on its fields, are part of its shape. A struct of fields is dropped as a data model, and its attributes with it, so a `#[derive(Clone)]` taken out, or a `#[serde(rename = "id")]` changed, was in no report, though the one breaks whoever clones the value and the other whoever reads the JSON. Each is now a member that `--fail-on shape-changed` counts: `- member     #[derive(Clone)]`, `+ member     #[serde(rename = "id")] pub id: u32`. A tuple struct's field is written with its visibility. Attributes only a tool reads (`doc`, lint levels, `clippy`, `rustfmt`, `rustdoc`) are left out.
  
  The `shape` fingerprint of a Rust type with attributes moves once.
- 347a0d6: Five plugins read what a program asks another service for, where the call was a name with no effect: `@aburi/effects-supabase` (tables, storage, edge functions, users and channels), `@aburi/effects-aws` (the command a client of the AWS SDK is sent, version 2 included), `@aburi/effects-stripe` (any method of any resource), `@aburi/effects-socketio` (what a server, a room or a socket emits) and `@aburi/effects-mail` (Nodemailer, `@nestjs-modules/mailer`, Resend, SendGrid, Postmark and Mailgun). Each records the keys a call is handed, so a `delete` that loses its filter, a charge that loses its idempotency key and a message no longer kept to a room are logic changes. `aburi init` lists each for a workspace that depends on one of those packages, ahead of `effects-drizzle`, `effects-prisma` and `effects-sql`, whose rules would claim some of the same calls.
  
  `@aburi/effects-fetch` reads `got` and `ky`, their method names and the instances they extend, and records `searchParams` beside the query options it already did.
  
  The core vocabulary gains `storage.read`, `storage.write` and `email.send`.
  
  An effects plugin is told what a construction an argument is, or names, is handed (`constructionArgs`): `new PutObjectCommand({ Bucket: "a" })` for `s3.send(command)`. The call that made a receiver now says what it is a member of (`receiverRootType` and `receiverRootCall`), `receiverRootCall` names a call written in place as well, and `receiverRootAwaitedCall` the one whose promise gave what a receiver is a member of, and a model of `@aburi/plugin-registry/library-calls` may say by a function (`unlisted`) what a member it does not list gives back. There a chain that starts from what another package's function gives, or from a name of another package's type, is no longer placed by that name.
  
  A call of what the workspace declares by the path it writes, `billing.charge()` beside `import * as billing from "./billing"`, reaches an effects plugin marked `workspaceMember`, so a function of yours in a module called `stripe` is a call of yours.
- d032b6a: `@aburi/effects-node` reads what a program asks of Node.js itself: files (`fs.read`, `fs.write`), child processes (`process.spawn`), `process.env` and `import.meta.env` (`env.read`, `env.write`), `process.exit` and signals, `node:http` and `node:https`, timers, the clock, random values and WebSockets, also through `fs-extra`, `execa`, `zx`, `cross-spawn`, `dotenv` and `ws`. `aburi init` lists it for a workspace that runs on Node.js. Until now no plugin emitted these ids, so writing a file or running a shell command was an unnamed call in the report, and reading `process.env` was not in it.
  
  `process.spawn`, "Child process started", is a new id of the core vocabulary.
  
  A request made through `http.request` or an options object with a numeric `port` names it: `@aburi/lang-typescript` gives a plugin an object literal's numbers beside its strings.
  
  An effects plugin can now classify a member of the platform that is read or assigned rather than called, through an optional `classifyAccess`. `@aburi/lang-typescript` lists them (`process.env.PORT`, `const { PORT } = process.env`, `delete process.env.PORT`), and `suppress` and `keep` name one as they name a call.

### Patch Changes

- Updated dependencies: `@aburi/config@0.7.1`, `@aburi/core@0.13.0`, `@aburi/diff@0.13.0`, `@aburi/graph-view@0.3.0`, `@aburi/markdown-projection@0.11.0`, `@aburi/plugin-registry@0.12.0`, `@aburi/types@0.13.0`

## 0.12.0

### Minor Changes

- 827589c: `aburi explain create` answers with the Symbol named `create` where `createOrder` and `OrderService.create` exist too. A plain argument was only ever a substring, so a name another name holds was ambiguous (exit 2) and its Symbol was reached by its full id alone. It exits 0 now. When several Symbols have exactly that name, they are the only candidates listed. The candidate list of an ambiguous name stops at 50 ids and counts the rest, so `aburi explain`, and the MCP server's `explain` with it, no longer writes a workspace's worth of them.
- 827589c: `aburi explain root.ts` answers for a file at the workspace root, or beside the directory it is run from, without a `./` in front. An argument was read as a path only where it held a `/`, so the file's name was matched against Symbols and the answer was `No matches`. An argument naming a file the IR has Symbols of is that file now, and so is one the working tree no longer holds. A file the scan skipped is answered that way too: `aburi explain lost.ts` exits 3 and gives the reason, where it said `No matches` and exited 1. A file the IR says nothing about is still matched as a name unless the argument holds a `/`.
- 89a474d: `aburi init` writes `effects-fetch`, and `--with-suggestions` names it, for a workspace on Next.js, Nuxt, Nitro, SvelteKit, Remix or React Router's framework mode. Their server code requests other services through the runtime's `fetch`, which no manifest declares, so such a workspace got no `network.http` and no hint why.
- 9c334e7: A scan passes over a graph view Aburi wrote wherever it stands in the workspace. Only the view under the run's own output directory was, so one written with `--output-dir reports`, left by an `output.dir` the config has moved since, or published under another name was read as JavaScript by the next scan: its `viewer.js` and data chunks became Symbols, and `aburi diff` against a commit reported them as added. A directory that holds an `index.html` carrying Aburi's marker beside a `viewer.js` is now passed over at any depth, with the directories a view is staged in: by `scan`, `watch`, `serve` and both sides of a ref diff, by the components `doctor` resolves, and by the language census `init` takes, which wrote `lang-typescript` into the config of a small Python workspace that held a view. An IR that recorded such a view's scripts loses them once. A directory whose `index.html` cannot be read is scanned as source, and a warning says so.
  
  `ScanOptions` of `@aburi/cli` no longer has `graphViewDir`, which named the one other directory whose view a scan passed over. Leave it out.
  
  `scan`, `detectComponents` and `discoverFiles` of `@aburi/core` take `passesOverDirectory`, asked of each directory the walk lists below the root with the names it holds. A rejection ends the walk, naming the directory.
- 89329bf: `aburi init` without `--output` writes `aburi.json` at the workspace root, whichever directory of the workspace it runs in. Run in a package, it wrote a config of the whole workspace into that package, where no command run at the root or in another package found it. A config that already stands between the working directory and the root is the one it refuses to overwrite, or overwrites under `--force`. A config written below the root, or outside it, draws the warning `aburi scan` gives for one.
- 89329bf: `aburi init` says when `ts` is a default rather than a finding: `languages: ts (none detected; the default)` in a directory with no source. The config it writes is the same.
  
  It also starts a `tsc` it finds and asks it to initialize as a language server. A TypeScript before 7 installs the command without the server, and was reported as found, with no `lsp install:` line under `--with-suggestions`. It is now named with the reason it is no server to turn on, and the line says what to install.
  
  `InitReport` of `@aburi/cli` gains `defaultedLanguages`, and each of its `languageServers` a `refusal`. `detectComponents` of `@aburi/core` answers `withoutLanguage`, the Components that hold no file of a language it knows.
- 49a56c0: `aburi diff <base>..<head>` and `aburi serve` enrich both sides from the same language server. The base is scanned in a checkout with no `node_modules`, so a server installed as a dev dependency was found for the head alone, and calls only a server resolves (`this.save()` in a class that extends a mixin's result) were reported as `logic changed` in code nobody touched, unless the package manager had put `node_modules/.bin` on `PATH`. The GitHub Action and the MCP server always met this.
  
  - The server is looked for and started in the working tree, for every revision that is checked out.
  - While `lsp.enabled` is on, a checkout gets links to the working tree's installed packages, so the server resolves imports in it as it does in the working tree. A workspace package leads to the checkout's own copy.
  - Where one side still loses the server, or its checkout cannot be given the links, the language is left out of both sides and one warning says so, instead of the difference being reported as changes.
  - The links are removed before the checkout is. One that cannot be removed leaves its checkout in place, and a warning says how to remove it, since a git that follows the link would delete the installed package.
  
  `scan()` from `@aburi/core` and `runScan` from `@aburi/cli` take `withoutLspFor` and return `lspAnsweredLanguages`. `enrichWithLsp` takes the same as `withoutLanguages`, with `installedRoot`, and returns `answeredLanguages`. A `ServerFactory`'s third argument is the directory to start the server in: `installedRoot` when the scan has one.
- 0c0cca3: A scan that is stopped leaves no language server running. When `aburi serve` was told to exit, or `aburi diff` gave up on a side, in the middle of LSP enrichment, the scan's thread was ended before it could shut its server down, and a server that does not exit when its stdin closes outlived the run. The thread now shuts the server down first, without waiting for the answers it still owes, and whatever is left running once the thread has ended is killed.
  
  `scan` and `runScan` take `onLspServerProcess`, told of each language server's process as it starts and once it has ended. An aborted `signal` ends enrichment at once rather than before the next file.
- 6d56acb: A route handler whose file moved to another path is an API change. `app/api/orders/route.ts` renamed to `app/api/admin/orders/route.ts` holds the same code, so it was folded under Moved as "no semantic change" while every client of `/api/orders` got a 404. Such a pair is now `moved+changed` with `delta.routesChanged`, listed under API changes with its old route on a `-` line and its new one on a `+` line, and `--fail-on api-changed` counts it. A parameter's new name, a route group's directory or a mount prefix only one scan could read is no change of route, and a base that records no routes is not compared. Neither is a route the other scan may have been unable to place: a Symbol a framework serves at a path the scan could not find, as a tRPC router whose root imports it by an alias the scan cannot follow, carries the new `unplacedRoutes: true` in the IR. A pair that stayed where it was is not compared either: what moved its routes is the mount or the controller above it.
  
  A page (`page.tsx`, SvelteKit's `+page`, a React Router route module) declares no route, so one that moved is still a move. `@aburi/types` exports `changesApiOrRoutes`, which the report and the gate share.
- 32807e6: A Symbol that moves into another Component is said to. A move that changed nothing else was a plain `moved` entry, folded in the report under "no semantic change", so a file moved between two packages was the one responsibility change a diff never named. A `moved` entry now carries `componentChanged`, and the report lists those moves above the fold, under the Component they left and the one they entered. `aburi serve` marks them too.
- 6d56acb: The report of `aburi diff main...HEAD` is titled ``merge base of `main` (0123456)..`HEAD` `` rather than by forty digits nobody typed, and so is the graph view. `diff.json` keeps the full commit as `base.ref` and gains `base.mergeBaseOf`, the ref the merge base was taken with, absent from any other diff. `@aburi/markdown-projection` exports `diffSideName`, which writes a side's name.
- 977833e: Go modules and Cargo packages are Components wherever in the repository they are, unless a `go.work` or a Cargo workspace at the root says which are, and so are Python projects below a root that declares none. They were found only while the workspace root held a `go.mod`, a `Cargo.toml` or a `pyproject.toml`, so a Go service beside an npm workspace had Symbols in no Component, and two Poetry projects under `services/` were one Component named after the checkout. A Python project that belongs to no uv, Hatch or Poetry workspace is a Component too, under the manager `python`, where the root declares neither a Python project nor a uv or Hatch workspace. A `go.mod` below the root that does not parse is passed over with a warning, where it used to end the scan.
  
  Where such a search is all that finds a Component, the workspace root is one as well if it holds source files of its own.
  
  The files no Component holds are no longer passed over in silence. `aburi init` lists the plugins for their languages and says how many files of each there are, `aburi scan` warns when no loaded plugin reads them, and so does `aburi doctor`. Each speaks of a language with at least ten files, and at least 5% of those in no Component.
  
  A diff against a stored IR of such a repository reports the new Components as added once, with the Symbols moving into them. A config that lists `components[]` keeps its list, and a scan names each project the list leaves out.
  
  For plugin authors: a `workspaceDetectors[]` entry may set `search: true` to be asked whatever the root holds, and `DetectedWorkspace` is a union: a `DeclaredWorkspace`, with the `manifest` that declares its members, or a `SearchedWorkspace`, with neither `manifest` nor `patterns`. `UnreadLanguage.component` is `null` for the files no Component holds, and `@aburi/core` exports `languagesInNoComponent`.
- de3b658: A project the scan searches the tree for is no Component when it sits in a directory `ignore` names. With `vendor/**` in `ignore`, as the guide recommends for third-party code a repository commits, every crate under `vendor/` was still a Component of its own, holding no Symbol and read as TypeScript. The nx, Cargo, Go and Python searches now pass over the directories `ignore` names, as they pass over what `.gitignore` excludes. A member that a manifest declares stays one, and a pattern that names files, such as `**/*.toml`, leaves out no project.
  
  `@aburi/types` adds `configIgnore` to `WorkspaceDetectionContext` and `ImportResolverContext`, and `findWorkspaceManifests` of `@aburi/core` takes it, so a language plugin of your own can do the same. `detectManagers` takes the patterns as `ignore`.
  
  A warning a scan repeats word for word is printed once. A `Cargo.toml`, a `go.mod` or a `pyproject.toml` that could not be parsed was warned about twice, by the search for Components and by the one that resolves imports.
- 49a56c0: `aburi serve` no longer asks the language server about every file on every save. With `lsp.enabled` on, each scan started the server again and asked it about the whole workspace, though the scan itself read only what the save touched. The session now keeps what the server answered: a save asks about the file saved and the files whose types rest on it through their imports, a scan with nothing to ask starts no server, and a commit asks nothing about the base. `--no-cache` keeps no answers.
  
  - `aburi serve` takes `--lsp` and `--no-lsp`, as `aburi scan` does.
  - `scan()` from `@aburi/core` and `runScan` from `@aburi/cli` take `lspAnswers`: `noLspAnswers()` from `@aburi/core` the first time, then what the scan before returned under the same name. `enrichWithLsp` takes them in `keeping` and returns them as `answers`. A scan given none asks about every file and returns none, as before.
- 468b345: Source in a directory named `build`, `out`, `target`, `coverage` or `vendor` is scanned. The built-in exclusions named all five at any depth, so `src/build/index.ts` had no Symbol and no place in `stats.totalFiles` or `stats.skippedFiles`, and nothing in the config brought it back. `.gitignore` keeps out what a tool writes there, as it does for git. `lang-go` leaves out the Go files under `vendor`, as the go tool does, and `lang-rust` no longer leaves out a crate's own `target` module.
  
  A workspace whose `.gitignore` does not name its build output, or that commits third-party code under `vendor`, gains those files' Symbols: add the directory to `.gitignore` or to `ignore`. So does a scan with `respectGitignore` off.
  
  A directory `.gitignore` excludes is no longer listed, so a large one costs a scan nothing, and `aburi watch` does not watch below it. An unusable `.gitignore` still ends the run where the scan asks about a file it governs: a source file of any language Aburi knows, a `package.json`, or a manifest a workspace tool searches for. In `@aburi/core`, `WorkspaceFilter.excludes` answers at once rather than with a promise, `neverReaches` tells whether the walk comes to a path at all, and `isRuleFile` whether the path is a `.gitignore` the scan goes by. `@aburi/lang-rust` no longer exports `RUST_FILE_DROP_PATTERNS`.
- 89329bf: `aburi watch` takes `--graph`, as its documentation said it takes every option of `aburi scan`: each scan writes the graph view of its IR to `graph/` again, and the watch starts no scan for it. The flag was refused as unknown.
- 89329bf: `aburi watch --diff` reports a file moved with its text unchanged as moved, as `aburi diff` does from git's renames. A function with a one-word name in a moved file was listed as removed and added.
  
  `scan` of `@aburi/core` answers `contentHashes`, a hash of the text of each file it read, by path.

### Patch Changes

- ff35804: What effect plugins got wrong on a file is reported when a later plugin call throws and withdraws the file. A `classify()` that threw or overran its budget was counted in `stats.effectClassifyFailures` or `stats.effectClassifyTimeouts` only while the file stayed in the IR, so a plugin that failed on every call of a file could go unmentioned beside the one that ended it. This holds for a scan on worker threads too, where a result that cannot be sent back keeps what can.
  
  `@aburi/core` exports `EffectPluginFaults`, the two lists together. `runFilePipeline` takes both in its input and fills them, as it does `treeReleaseFailures`, so a caller has them whether or not the file's result returns.
- 0c0cca3: `aburi serve` names a file whose name the disk holds decomposed (NFD) as the client or the disk spells it. Its diagnostics and call hierarchy items named the composed spelling, which is no file on disk, so they landed on a document the editor did not have open. When the editor opens the file under its other spelling, the diagnostics move there.
- db941f4: Source that nests thousands of levels deep no longer overflows the stack. A union of thousands of members, a string concatenated from thousands of lines, a long `&&` condition and a long `else if` chain each nest one level per term in the syntax tree, and the plugins read them one call per level, so such a file was withdrawn with every Symbol in it and `aburi scan` exited 3. The four language plugins now read a tree of any depth, and so do the Express, Hono, React and React Router plugins that classify what it declares.
  
  A long chain of calls is read once instead of once per call: a chain of 1,000 calls took a Go file 14 seconds, past the default `parseTimeoutMs`, and takes a tenth of a second. Resolving the calls of such a chain neither overflows the stack nor grows with the cube of its length.
  
  `@aburi/core` exports what the plugins read deep source with: `walkNodes`, a walk down a tree of any depth; `Descent`, `descend` and `resultOf`, for a walk that goes on with a level once what is below it is read; and `isStringValue`, whether an expression is a string however many `+` join it.
  
  What the IR holds of a file that was read before is unchanged, but for two things in Rust. A body that ends with a block or a `match`, a comment and then a `;` no longer has its last value read as what the function returns. An `if` whose block returns, panics or exits only from inside the value an inner loop's `break` carries (`break match it.next() { Some(v) => v, None => return 0 }`) is a `guard` rather than a `branch`.
  
  A Python annotation that joins names with an operator other than `|` (`a + b`, `Optional[A & B]`) names no type, where it withdrew the file.
- 6932c81: A framework plugin whose classification gives `derivedBy` entries, none of them under its own `derivedByPrefixes`, is refused as one emitting an undeclared `extKind` is: `aburi scan` ends with `vocab-undeclared` (exit 3) naming the plugin, the entries and the file, and with strict off (`--discover`) it keeps them and records them in `aburi-vocab-discovered.json` as a `derivedBy` item. The plugin guide has always asked for one such entry, but nothing checked it, so a Symbol could name another plugin, even one not loaded, as the one that classified it. A classification with no entry at all still passes.
  
  `VocabRegistry` gains `assertDerivedByDeclared(entries, byPlugin)`. A host that hands `scan` a registry without it is refused with `scan-registry-outdated`: update `@aburi/plugin-registry` together with `@aburi/core`.
- 41fecaa: The warning that `aburi diff --max-bytes` could not be met names what is left in `diff.md`: the note that says the sections were dropped, usually the largest part, is now among it, and the note of `--filter` only where the filter left a change out and so wrote one.
- 32807e6: A diff written before Slices were recorded validates against `aburi.diff.v1.json` again, and the report, the graph view, `aburi serve` and the MCP server read one. The schema required `slices`, which releases before 0.2.0 never wrote. `DiffResult.slices` of `@aburi/types` is optional, and `buildDiff` still always writes it.
- 827589c: The effect surface of `workspace.md` counts, for each effect, the Symbols that perform it themselves, as the graph view does. It counted every entry of every Symbol's `effects`, propagated ones included, so one `fetch` reached through two services and two routes read as `5` where the graph view of the same scan said `1`, and an effect at the bottom of a deep call chain ranked above one performed in many places. A Symbol that performs an effect at several calls counts once, and `components` lists the Components of the Symbols counted. `@aburi/markdown-projection` exports `ownEffectIds`, which both views count with.
- 89329bf: An empty `--ignore` is refused on `aburi scan` and `aburi watch` (exit 2), as an empty pattern in `ignore` of the config is. It was taken and left nothing out, so `--ignore="$PATTERN"` with the variable unset scanned the files it was meant to exclude.
  
  `--base`, `--head` and `--ir` given a JSON file with no `$schema` say so and ask whether it is an Aburi IR, in place of `unexpected $schema "undefined"`.
- 41fecaa: `aburi explain --max-bytes` says `and it alone is over N bytes` only of a first page that exceeds the cap by itself. A page that fits where the line above it does not now reads `and with this note it is over N bytes`, and an answer within the cap is never said to be over it.
- 6932c81: A `frameworkHints` rule whose `derivedBy` holds `;` is a config error (exit 2) naming the hint and the rule. The core splits a classification's `derivedBy` into entries on `;`, so `"acme;x"` reached the IR as `acme` and `x`, neither under the prefix the hint registered.
- 9c334e7: `aburi init` in a directory that holds an `aburi.jsonc` is about that file. It wrote an `aburi.json` beside it and exited 0, while every command went on reading the `.jsonc`, which discovery takes first. It now exits 2 naming the `aburi.jsonc`, overwrites it under `--force`, and refuses `--output aburi.json` there with `--force` or without. The other way round, `aburi init --output aburi.jsonc` beside an `aburi.json` hides the config every command was reading, so it now takes `--force`, and warns that the `aburi.json` is the one to remove. `aburi doctor` warns of an `aburi.json` that stands beside an `aburi.jsonc`. The message for a config that lists no language plugin names the file that was read, where it always said `aburi.json`, and suggests `aburi init` only when no config was found.
  
  `@aburi/config` exports `CONFIG_FILENAMES`, in the order discovery takes them, and `configsIn`, every config one directory holds.
- 7ec3f66: `aburi init --help` says `--with-suggestions` names the plugins the workspace has not installed and the command that installs them, rather than that it writes them as comments.
- 28e1d3e: `diff.md` lists the API changes of a TypeScript or JavaScript Symbol no other module can name apart from the rest. The `api` fingerprint reads any Symbol's signature, so an unexported helper's edited parameter or a `#private` method's return type stood under ⚠ API changes, which asks the reviewer to check every caller, and on many pull requests filled it. Such an entry is now under 🔧 Logic changes when its logic changed too, under 🧬 Type changes when its members did, and otherwise in a section of its own, 🔩 Internal API changes, after them. A `protected` member, a public member of an unexported class, a handler a framework calls, an unexported Symbol of a module that marks no export the scan reads, as a CommonJS one, and every Symbol of another language stay under API changes. An entry of the new section has a row in the Overview and none in `annotations.json`.
  
  This change leaves `diff.json` and what `--fail-on` counts as they were. A projection without the head's Symbols (`projectDiff` with no `head`) lists every API change as before.
  
  `@aburi/types` exports `isReachableByName`, whether code outside a Symbol's module can reach it by name.
- 41d372b: A language plugin's `fileDropPatterns` now drop only the files of the extensions it claims. They were added to the walk's drop globs for every language, so loading `@aburi/lang-go`, whose patterns name every directory starting with `_` or `.` and every `testdata` directory, silently left `__tests__/`, `__mocks__/`, Next.js's `app/_components/`, Python's `_private/` packages and `.storybook/` out of the scan, with no warning, and calls into them unresolved. Go files there are still dropped; every other language's files are scanned again, and a stored IR of such a workspace reports them as added. Component detection's language census drops the same files. A directory only a language's patterns name is now listed, since other files in it are read, so one that cannot be listed ends the run as any other does.
  
  `@aburi/core` exports `languageFileDrops` (each language's patterns with its extensions), which replaces `languageFileDropPatterns`, and `languageDropMatcher`. `DiscoverOptions` and `WorkspaceFilterOptions` take them as `languageDrops` in place of `langDropPatterns`, and `DetectComponentsOptions` gains `languageDrops`; a caller that put the patterns in `ignore` still drops every language's files with them. `@aburi/types` documents `fileDropPatterns` as dropping the plugin's own files alone.
- 0c0cca3: The line about files LSP enrichment fell back for says that some of their values stay at the untyped tier. It said that all of them do, though a file keeps what was enriched before it fell back.
- 0c0cca3: The warning that a language falls back to the untyped tier says why, as `aburi doctor` does: the command, where it was looked for, the server's exit code and the first line of its stderr. A missing command was reported as `server not available`, and a server that exits at once as `enrichment for ts threw (Connection is disposed.)`.
  
  A server that exits in the middle of a scan disables its language at the file it was lost at, with one warning, rather than after four more files that each warned of a failed `didOpen`.
- 6932c81: A plugin whose manifest declares no `type`, or whose `name` or `type` is not a string, is refused with a message naming that field. It was reported as a module with no export carrying a `manifest`.
- db941f4: A member or a statement that opens a line with a name such as `in`, `instanceof`, `in_reply_to_id` or `in_flight` is read in a file written without semicolons. The vendored grammar takes such a name for the `in` or `instanceof` operator and goes on with the line above, so an interface lost that member and the ones after it, gave the member above it the wrong type, and the scan warned of a recoverable parse error. A stored IR of such a file changes once: the lost members and Symbols are added.
- 0c0cca3: `aburi serve` answers a hover or a call hierarchy request inside a class written on one line with the method, not the class. Where LSP enrichment recorded columns, the method nearest to the position answers, and so does each of two methods where one ends on the line the other starts on; without them it is the class's first.
- 353b1ff: A plugin's manifest is now held to `aburi.plugin.v1.json` when it registers, as the docs said it was. Only a few of the schema's rules were checked at load, so `extKindPrefixes: ["framework"]` took the namespace of every framework plugin, a name or version off its pattern was written into an IR that failed its own schema, and `capabilities.wasmHeapPerWorkerMB: "big"` ended the scan with Node's exit 13 and no message. Each is now refused as `manifest-invalid` with the path at fault, or for a whole root such as `framework` with the form to write, and `aburi scan` exits 3 naming the config entry. A plugin that loaded while its manifest lacked `$schema` or `engines`, wrote one prefix twice or carried a key the schema does not know must be corrected.
- 6932c81: A first-party language or effects plugin's name in `components[].frameworks`, such as `effects-prisma`, is reported with the advice to remove it whether or not that plugin is loaded. Only a framework plugin's name was recognized when the plugin was not loaded.
- 6932c81: A `components[].publicApi` entry that holds `#` and is no Symbol id, such as `apps/billing/src/index.ts#Invoice` written without its `ts:`, is a config error (exit 2) naming the component and the entry. It was copied into the IR, where it matches nothing.
- 6932c81: A config value one of the schema's `not` rules refuses is reported with the value and the reason. `"testFiles": ["...", "!..."]` and a component root holding a backslash said only `/testFiles/1 must NOT be valid`.
- 32807e6: The warnings about missing git rename information say what it costs. They said every move would be reported as removed and added, where most are still paired by name and body, and only a Symbol whose name and body both changed is not.
- 0c0cca3: `aburi serve` answers messages out of turn as the Language Server Protocol asks. A request before `initialize`, which was never answered, is refused with `ServerNotInitialized`, and an `initialized` or a change before it starts no scan; a second `initialize`, and any request after `shutdown`, which were answered as usual, are refused with `InvalidRequest`.
- Updated dependencies: `@aburi/config@0.7.0`, `@aburi/core@0.12.0`, `@aburi/diff@0.12.0`, `@aburi/graph-view@0.2.0`, `@aburi/markdown-projection@0.10.0`, `@aburi/plugin-registry@0.11.0`, `@aburi/types@0.12.0`

## 0.11.0

### Minor Changes

- ef638c8: An effects plugin whose `classify` throws, or answers something that is no object (`undefined` from a missing `return null`, a number, a string, a list), no longer withdraws the file it was classifying. Either reads as that plugin's `null`: the next plugin is still asked, a call none claims stays in `calls[]`, and the file keeps its Symbols. The scan warns once per plugin, at its first in file order, `Plugin <name> threw classifying <target> at <file>:<line>: <error>. Read as the plugin's null; the next plugin is asked.` (for an answer, `Plugin <name> classifying <target> at <file>:<line>: classify() answered <what>, not an EffectClassification, an EffectDecline or null. …`), adds `Plugin <name> threw, or answered no object, classifying <n> calls over this run.` for a plugin that did so more than once, and counts them among its incidents, `<n> effect-plugin throw(s) or non-object answer(s) were read as the plugin's null, and the next plugin was asked.`, one line per plugin naming its first. The exit code is unchanged, and the output is the same at any `--concurrency`. A file withdrawn for another fault keeps its own.
  
  The IR records each one in the new `stats.effectClassifyFailures[]` (plugin, Symbol, target, line; `@aburi/types` exports `EffectClassifyFailure`), and `aburi diff --base <ir> --head <ir>` names them per side on stderr, saying an effect can be missing from the diff, without moving the exit code. `ScanResult.classifyFailures` lists every one with its file, whether the plugin threw or answered, and what.
  
  A guard's `PluginInputError` still withdraws the file, and a fault in the plugin set (`scan-plugin-misconfigured`, `vocab-undeclared`, `invalid-language-id`, `plugin-init-failed`) still ends the run, as does an answer object carrying both `effectId` and `declined` or a decline with no reason. A thrown `Error` whose `code` or `message` throws when read is described rather than ending the run. `@aburi/types` exports `PLUGIN_INPUT_ERROR_CODES` and `PluginInputErrorCode`, which `@aburi/plugin-registry` now re-exports from there.
- 61cd3af: `@aburi/lang-typescript` now reads Vue (`.vue`) and Svelte (`.svelte`) components: their top-level `<script>` blocks (`<script setup>` and `<script>` in Vue, `<script>` and `<script module>` or `context="module"` in Svelte) are parsed as one module, each at the component's own lines and columns. The file is read with the TypeScript grammar where a block is TypeScript (`lang` `ts` or `typescript`, or `type="text/typescript"`) and none is TSX or JSX, and with the TSX grammar otherwise. A block's declarations are Symbols under their own names, and Svelte's `export let` props are exported. Every component is its module's default export, `<default>` (`derivedBy` `component-script`), even one whose script runs nothing: it holds what the instance script runs each time the component is created, its statements that declare nothing, Svelte's `$:` among them, and the calls of a declaration no Symbol of its own walks. So `const { count } = useCounter()` is a call from the component into the composable, resolved like any other, and `new Badge({ target })` reaches the component it imports. The module script's statements stay on `<module>`. The template is not read: a handler bound only in markup is not a call, and an edit to markup alone changes no Symbol. Markup the compiler refuses where it hides a script, such as an unclosed comment, tag, expression or attribute value, is a parse error where it is written, and so is a bracket, template literal or comment a block leaves open into the next block, which is closed at the block's end so the next block is read on its own.
  
  `@aburi/core`'s language census counts `.vue` files as `vue` and `.svelte` files as `svelte`, so a component of them names those languages, and LSP enrichment opens such a file under that language id; typescript-language-server answers for one only with `@vue/typescript-plugin` or `typescript-svelte-plugin` listed in `lsp.servers.ts.initializationOptions`. `aburi init` writes `lang-typescript` for either language, and `aburi doctor` reads both as the plugin's.
  
  A third-party language plugin that claims `.vue` or `.svelte` can no longer run beside `@aburi/lang-typescript`: the scan ends with `language-routing-collision`, naming the extension both claim.
- 7dbb751: `diff.md`'s 🔗 Dependency changes no longer repeats a call edge its caller's entry already writes: every call of an Added or Removed Symbol, and each call an API, Logic, Moved + Changed or Confidence entry writes as gained or lost, a call that now resolves elsewhere included where its entry prints what it resolved to before. The section opens with how many it left out, ``_N call edges are left out: each caller's entry writes the call. `diff.json` holds every edge._``, and is not rendered when nothing else is left; when `--max-bytes` shortens one of those entries, the note sends the reader to the full report. It keeps the Component-level edges, every edge that is not a call, and the call edges no entry writes: a caller whose code did not change while its callee did, a Syntax-only change, a caller a `--filter` leaves out, and a call that now resolves elsewhere whose entry does not say what it resolved to before. `diff.json` is unchanged.
- e0f7287: Add `aburi diff --annotations`, which also writes `annotations.json`: every API, logic and type change, each added Symbol a framework calls or that has effects, and each removal that duplicates nothing, at its Symbol's file and lines, with what changed in the words the report notes a changed callee with, the report's diff lines, its callers and entry points as label and text pairs, and the commit each side was read from. The schema is `aburi.annotations.v1.json`; `@aburi/types` exports its types and `ANNOTATIONS_SCHEMA_URL`, and `@aburi/markdown-projection` exports `projectDiffAnnotations`.
  
  The GitHub Action takes `annotations: check | review` to post them beside the code: as a check run's annotations (`Aburi annotations`, followed by the working directory in parentheses when it is not `.`, concluding `neutral`) or as a review's line comments, which each push keeps, rewrites or removes, each `working-directory` among its own. An entry goes on a line only where the pull request's head holds the file the report read, and a review is posted only while that commit is still the pull request's head. `post-annotations: false` places them for a `workflow_run` companion to post with `scripts/post-annotations.mjs`, given the event's head commit as `HEAD_SHA`, as a fork's pull request needs; the outputs `annotations-path` and `annotations-id` say what was placed and posted.
- 2e1943a: Add `aburi diff <base>..<head> --base-config <path>`, which scans the base with a config of its own: a file, or `base` for the base revision's own copy of the config the head reads. A branch's `aburi.json` edits then show in the diff. When the two configs differ, `diff.json` records each side's under `base.config` and `head.config`, `diff.md` notes it under the Summary, each scan's `pluginOptions` warning is labelled by side, and a warning names each plugin only one config lists. A base copy that is missing, is not a file, or does not load is refused before anything is checked out.
  
  The MCP server's `diff` tool takes `baseConfig`, and the GitHub Action takes `base-config`, both forwarded to `--base-config`.
- b80fb7a: `aburi diff <base>...<head>` compares the head with the merge base of the two refs, the last commit both descend from, as a GitHub compare URL and `git diff main...HEAD` do, so a branch is no longer charged with undoing what `main` gained after that commit. The head is read as with two dots, the working tree when it names the commit checked out. `diff.json` names the merge base by its full commit id, and the base's warnings and failures are labelled `merge base <abbreviated id> of "<base>" and "<head>"`, with its paths written `<abbreviated id>:<path>`. Refs with no common history, or with more than one merge base, are refused at exit 2 before any worktree is made, the second naming each merge base. The three-dot form was a syntax error before.
  
  The MCP server's `diff` tool takes the same form in `refspec`.
- bcc3d2a: `diff.md` shows each entry as a `diff` block of what Aburi extracted, and says who each change reaches. A changed Symbol's body is `-` lines for what the base had and `+` lines for what the head has, which GitHub colours red and green: `- returns Promise<Order>` / `+ returns Promise<Receipt>`, `+ guard x > 0  L12`, `- effect db.write prisma.user.delete  L5 [effects-prisma]`, a modified element's base above it where it can be told and `# changed` where it cannot. An Added or Removed entry is the Symbol's every part on lines of one sign. A call line names what the diff did to the function it calls (`+ call arrowAround  # new function`); calls are grouped by target and by what they resolve to, so the unresolved calls of a bucket share one line, each target once with `×N`, with no line numbers. `projectDiff` takes the head's call graph as `head`, which `aburi diff` passes: each changed entry then says `**Callers**: 11 in 5 files · 1 changed here · 2 in tests` and `**Entry points**:`, the handlers a framework calls (a Next.js page, route, server action or middleware, an Express route or middleware registration, a NestJS route, a tRPC procedure, or a non-class Symbol with a boundary decorator) and the public Symbols no resolved call reaches that its callers lead up to. A hook, component, provider or base procedure is walked past, not stopped at; a name other head Symbols share is followed by its file (`` `POST` (`orders/route.ts`) ``); a walk that reaches its limit of 10,000 Symbols says so; and a head with no resolved call adds neither line. A report of three or more API, logic or confidence changes opens with a `## 📋 Overview` table of them, their rule, effect and call counts, callers and entry points, which the size cap leaves out first, naming it in the note. `→` is gone from `diff.md`: Dependency changes writes `` `billing` imports `payments` `` and groups the Symbol-level edges by pair of files, `` from `src/a.ts` into `src/b.ts`: `caller` calls `callee` ``, folded under their count of edges; a move reads `` from `a.ts` to `b.ts` ``; a renamed file not compared reads `` `b.ts` (renamed from `a.ts`) ``; a Component's or a names-only row's value reads `(was …, now …)`; and a signature is spelled `(id: string): Promise<User>` on every page. On one of Aburi's own pull requests the report with the overview and the impact lines came to 57.5 KB against 56.8 KB before.
- 1861b9b: Add `aburi doctor`, which checks what a scan and a ref diff depend on without scanning, and reports every problem it can reach on its own line rather than stopping at the first: the config, each plugin entry loaded and initialized one at a time, an `engines.aburi` range the CLI is outside, a language, framework or dependency of the workspace no listed plugin reads (naming the first-party plugin that would), a framework plugin nothing uses, each language server `lsp.enabled` starts (does it answer `initialize`?), and what `aburi diff <base>..<head>` needs from git. `--json` writes the findings as one object; it exits 1 when a check fails.
  
  `@aburi/core` exports what it uses: `probeLspServer`, which starts a configured language server, sends `initialize` and shuts it down, saying why when it does not answer; `detectDependencyNames`, the manifests' dependency names without the language census, a manifest it cannot read naming none; `languageRouterFor`, the checks `scan` makes of its language plugins before it reads a file; `frameworksSignalledBy`; `languageOfExtension`; and `detectComponents` now lists the Components whose `languages` fell back to `ts` as `languageFallbacks`. A language server that exits while a request to it is pending now settles that request at once, so its timeout no longer keeps the process alive.
- 491e976: New package `@aburi/effects-axios` classifies an axios request as `network.http` at `high`: a method of the default instance (`axios.get(…)`, `http.post(…)` after `import http from "axios"`) and a call of it (`axios(config)`, `axios(url, config)`), a method of an instance `axios.create(…)` makes, in the same module or in a workspace module it is imported from, of a receiver declared as `AxiosInstance`, `AxiosStatic` or `Axios`, and of `@nestjs/axios`'s `HttpService`. The receiver is placed by what the source says it is, never by its name. `derivedBy` is `effects-plugin:axios:<METHOD>:<url>`, spelled as `effects-fetch` spells a request; an instance's `baseURL` is not joined to the URL. `aburi init` now writes `effects-axios` for a workspace that depends on `axios` or `@nestjs/axios`.
  
  An effect plugin can now read what a name imported from a workspace module holds. `SymbolCandidate` gains `valueCall`, the call an unannotated `const` or a module's default export holds the result of, which `@aburi/lang-typescript` fills; `ImportEdge` gains `values`, which the scan fills, for each name a call's receiver imports, with the package export the declaring module's `valueType`, or else its `valueCall`, reaches (`ImportedValue`, `PackageReference`). The scan reads them only where a loaded effect plugin sets `readsImportedValues`, so a scan without one does the same work as before. `CallCandidate` gains `objectTemplateArgs`, the templates an object literal argument's members hold, which `@aburi/lang-typescript` fills. `@aburi/plugin-registry` adds `packagePathOf`, `packagePathOfReference` and `importedReceiverOf`, which read a name back to the package export it reaches, and `spelledArgument`, `spelledMember` and `capSpelling`, which spell a request's URL as `effects-fetch` does.
  
  `effects-fetch` spells its URL through those helpers, unchanged.
- 529253b: New package `@aburi/effects-bullmq` classifies the jobs a BullMQ 5 or 6 (or BullMQ Pro) queue adds as `queue.publish`: a `Queue`'s `add`, `addBulk` and `upsertJobScheduler`, and a `FlowProducer`'s `add` and `addBulk`, on a receiver declared or constructed as one (`@InjectQueue("emails") private emails: Queue`, `const audit = new Queue("audit")`), on a class of the workspace's own that extends one, or imported from a module that constructs it. `new Worker(name, processor)`, a subclass's `super(name, processor)` and a hand-driven worker's `getNextJob` are `queue.consume`. `derivedBy` carries the queue and the job names the call spells, `effects-plugin:bullmq:publish:<queue>:<job>` and `effects-plugin:bullmq:consume:<queue>`, `*` where it spells none. The classes BullMQ 6's `withBackend` gives back, a worker subclass that declares no constructor, and a `super(…)` two classes below `Worker` are not read. `aburi init` now writes `effects-bullmq` for a workspace that depends on `bullmq` or `@taskforcesh/bullmq-pro`.
- ef577dc: New package `@aburi/effects-fetch` classifies a request made through the Fetch API as `network.http` at `high`: the global `fetch(…)`, the same through `globalThis`, `window`, `self` or `global` where nothing around the call declares that name, `undici`'s `fetch` and `request`, and the `node-fetch` and `cross-fetch` default exports. It follows them through a named, default or namespace import, through what `require` binds, and through a workspace module that re-exports them by name, renamed or whole; a namespace import of such a module and its `export * from` a package are not followed. `derivedBy` is `effects-plugin:fetch:<METHOD>:<url>`: the URL from a string literal, or a template's text with each run of substitutions read as `*` (`/api/invoices/*`), and the method from a string `method` in an object-literal init, `GET` when none is stated (`PUT` for undici's `request` with a `body`), and `*` wherever the source does not say. A function that wraps `fetch` carries the effect to its callers by propagation. `aburi init` now writes `effects-fetch` for a workspace that depends on `undici`, `node-fetch` or `cross-fetch`.
  
  `CallCandidate` gains `templateArgs`, a template literal argument's text around its substitutions, and `objectArgs`, an object literal argument's members with each string value, each left out of a call none of whose arguments it describes; `@aburi/lang-typescript` fills both, and now reads `literalArgs` through the wrappers that keep a value (`"/a" as string`). `ImportEdge` gains `originNames`, which the scan sets beside `origins` for a name a re-export renames on its way out of a package. `@aburi/core` exports `readTemplatePieces`, which reads the first from a template node.
- 53b7d66: New package `@aburi/effects-kysely` classifies the statements Kysely builds: `selectFrom` and `selectNoFrom` as `db.read`; `insertInto`, `updateTable`, `deleteFrom`, `replaceInto` and `mergeInto` as `db.write`; `transaction()` and `startTransaction()` as `db.transaction`; the schema module's changes and a `Migrator`'s runs as `db.migration`. Each statement is one effect, at the call that opens its builder, read past `with`, `withSchema` and the other calls that hand the client on, with the table in `derivedBy` (`effects-plugin:kysely:write:person`); the statement a CTE's callback builds is one of its own. A client is placed by a type `kysely` exports, by what the module it is imported from makes (`export const db = new Kysely<DB>(…)`, whatever the name), or by its name, and a transaction only so, since other libraries open theirs with no argument too. Raw SQL the `sql` tag or `sql.raw` runs or compiles in place, and a `CompiledQuery.raw`, is read by its first keyword, past quoted text and `$$` bodies, and a statement the text does not settle, or one run off a `const`, is declined as `effects-plugin:kysely:raw-sql`. `aburi init` now writes it for a workspace that depends on `kysely`.
  
  `@aburi/lang-typescript` hands a tagged template's tag the arguments JavaScript does: the template's strings, then each substitution's value. `` sql`select 1` `` is one argument whose `literalArgs` entry is `"select 1"`, where it was counted by the template's pieces with no text.
  
  `@aburi/plugin-registry` exports `fileImportGate`, `importGate` answered by the file's imports whole, for a call whose leading name a scope inside the module declares and so no import binds.
- 1f83bd6: New package `@aburi/effects-mongoose` classifies what Mongoose 6 to 9 sends to MongoDB as `db.read`, `db.write`, `db.transaction` and `db.migration`: a model's queries, writes and index syncs, a query changed to another operation along its chain, a document's `save`, `deleteOne` and `updateOne`, a connection's `transaction` and a session's `withTransaction`. A receiver is placed by the type it is declared with (`Model<Cat>` injected by `@nestjs/mongoose`, `HydratedDocument`, `Connection`, `ClientSession`, Typegoose's `ReturnModelType` and `DocumentType`), the module (`mongoose.connection`, `mongoose.models.Cat`), the call that made it (`mongoose.model("Cat")`, `mongoose.createConnection(uri)`, Typegoose's `getModelForClass(User)`), or what a name imported from a workspace module holds (`export const User = mongoose.model("User", schema)`), and an instance by the model it is constructed from (`new User(input)`), whether that model is imported or made in the same file. Failing those, a receiver is placed at `medium` by a name that says what it is: `catModel`, `session` or `doc` in a file that imports Mongoose, or imported from a module that does, and `createdCat` beside an import of `Cat` from a module that imports Mongoose. A query changed to another operation further down its chain (`User.find(filter).countDocuments()`) is classified at that operation alone. `aburi init` now writes it for a workspace that depends on `mongoose`, `@nestjs/mongoose` or `@typegoose/typegoose`.
  
  The scan now sets `ImportEdge.values` for the name a call's receiver is declared with (`CallCandidate.receiverType`), so `user.save()` beside `const user = new User(input)` sees what the module `User` is imported from holds in it. A receiver declared with a variable of the file's own gets what that variable holds as `CallCandidate.receiverTypeValue`, which the scan writes and a language plugin's own is dropped from.
  
  `@aburi/lang-typescript` sets `CallCandidate.chainedCalls`, the members called in place on what a call gives back, one after another down its chain, read through parentheses, type assertions, non-null assertions and optional calls.
  
  `@aburi/plugin-registry/plugin-input` exports `importBindingsOf`, the names a named or default import binds beside the names its module exports them under, which gives nothing for a dynamic import, and `DatabaseEffect`, `DatabaseMethod` and `databaseDerivedBy`, which `@aburi/effects-typeorm` and `@aburi/effects-mongoose` now share for their method tables and their `derivedBy` tags.
- b4b3532: New package `@aburi/effects-redis` classifies the commands an ioredis, iovalkey, node-redis (`redis`, `@redis/client`) or Upstash (`@upstash/redis`) client sends as `x-redis:read` or `x-redis:write`, as Redis's own command table flags each, and its Pub/Sub as `event.publish` and `event.subscribe`. A client is placed by the type it is declared with, a class of the workspace's own that extends it, the call that makes it (`createClient()`, `Redis.fromEnv()`), or the module it is imported from, each at `high`; a client an awaited call gives back, or one a type alias of the workspace declares, by its name (`client`, `this.redis`, `redisClient`) at `medium`. A `multi()` or `pipeline()` is classified per command. Method names are read as each client spells them (`hgetall`, `hGetAll`, `HGETALL`, `zRangeWithScores`, `getBuffer`), and ioredis's `call("SET", …)` by its first argument. `derivedBy` carries the command and its key, `effects-plugin:redis:<command>:<key>`. Scripts (`eval`, `evalsha`, `fcall`) and commands the source does not spell, such as `sendCommand([…])` or `pipeline([…])`, are declined on a client its type, the call that makes it or its module places, and left alone on one only its name places. `aburi init` now writes `effects-redis` for a workspace that depends on one of those packages.
- 26f1db3: New package `@aburi/effects-typeorm` classifies what TypeORM 0.2, 0.3 and 1.0 send to the database: a repository's and an entity manager's reads (`find*`, `count*`, `exists*`, `sum`, …) as `db.read` and writes (`save`, `insert`, `update`, `upsert`, `delete`, `remove`, `softDelete`, `restore`, `increment`, …) as `db.write`, `transaction` on a data source or a manager and a query runner's `startTransaction` as `db.transaction`, a query builder's `getMany` / `getOne` / `getCount` / … as `db.read` and the `execute` of an `insert()` / `update()` / `delete()` chain as `db.write`, a migration's schema changes through a query runner (`createTable`, `addColumn`, …) and a data source's `runMigrations` / `synchronize` as `db.migration`, and an Active Record entity's `save` / `remove`. A receiver is placed by its declared type (`@InjectRepository(User) private users: Repository<User>`), by a repository class of the workspace's own that extends one, by the call it is the result of (`dataSource.getRepository(User)`, `createQueryRunner()`, a `createQueryBuilder(…)` chain, and 0.2's `getConnection()`, `getRepository(User)` and `getManager()` with the chains written on them), by what an imported name holds, and otherwise by the names TypeORM's documentation gives it (`usersRepository`, `manager`, `em`, `dataSource`, `queryRunner`, `qb`) where the file reaches TypeORM, a builder so named read through its own calls (`qb.update().set(…).execute()`). Raw `query(sql)` is declined. `aburi init` now writes `effects-typeorm` for a workspace that depends on `typeorm` or `@nestjs/typeorm`.
  
  The calls an effect plugin is handed now carry `inheritedFrom` where the receiver is declared with a workspace class that inherits the member called from a package's class: the package class, as a `PackageReference`, read off the `extends` chain the scan already follows to tell a class's own methods from the library's.
  
  `@aburi/effects-prisma` and `@aburi/effects-drizzle` leave alone a receiver declared with a TypeORM class, or a workspace class inheriting the member from one, and, in a file that reaches TypeORM, a receiver no type is declared for that is named as TypeORM names its own (`this.usersRepository.update(…)`, `this.dataSource.manager.delete(…)`), so which plugin claims such a call no longer depends on the order `effects` lists them in. A receiver declared with their own type, and every name in a file that reaches no TypeORM, stay theirs. The three plugins read these rules from `@aburi/plugin-registry/plugin-input`, which adds `declaredByTypeorm`, `namedForTypeorm`, `typeormReceiverNamed`, `typeormRoleNamed`, `isTypeormModule` and `TYPEORM_MODULES_LIST`, and takes over `namesPrismaClient` and `PRISMA_CLIENT_WORDS` from `@aburi/effects-prisma`, which still exports them.
- 32699ba: A scan joins each request a Symbol sends to the Symbols whose routes serve it, across languages and frameworks. Framework plugins declare `routes` on a classification: endpoints (`{ kind: "endpoint", protocol, method, path }`), mounts of what another Symbol serves under a path (`{ kind: "mount", protocol, path, name }`), and the routers and apps routes are registered on (`{ kind: "scope", protocol, root? }`), with `on` naming the router or app an endpoint or mount is registered on. Effect plugins declare `request` beside an effect (`{ protocol: "http", method, url }` with the whole URL, or `{ protocol: "trpc", method, path }`). The core resolves `on` and each mounted name where the declaring Symbol is written, as it resolves the head of a call, composes the mounts, writes each kept Symbol's endpoints to `Symbol.routes`, records the request on the effect as `Effect.request` with the path its URL asks for, lists the Symbols serving it as `servedBy`, and draws one `via: "http"` Dependency per sender and server. A router no mount the scan reads reaches is served under a prefix no file says (`*/`), never at the root, which only an app, a Next.js route handler and a tRPC root router are served from. A declaration outside the grammar is left out with a warning.
  
  HTTP paths match segment by segment, a `*` from a template matching within a segment and a prefix the source leaves to a substitution matching any leading segments, and a request joins the routes that match it most closely: the most literal segments equal, then the most matched around a substitution, then the most parameters, so a written route is preferred to a parameter and a parameter to a catch-all. tRPC paths match exactly. A URL to a named host, around a substitution or on any port, asks for nothing. A request to a route its sender serves joins no other route, and a test file's route serves only a test file's request. `matchEndpoints: false` in `aburi.json` keeps the routes and requests and matches none. The IR's invariant 26 matches every request again against the routes the Document records and holds `servedBy` and the edges to that answer. The schema leaves an endpoint's `protocol` open to later protocols and checks each protocol's path grammar.
  
  NestJS route methods declare their controller's paths joined with their topmost route decorator's behind `*/`; Express apps and Routers declare scopes, registrations the paths their chain names on the app or router it starts from, and `use` a mount of each handler at its path, at `*/` where the path is one the module does not spell; Next.js route handlers a root scope and the path their `app/` directories spell for each verb they export; tRPC routers each procedure at its key path with the routers they hold or merge as mounts, the root router where its own file writes its type for clients, makes callers of it or hands it to an adapter. A tRPC router's `calls` include each router or procedure it holds by name. `effects-fetch` and `effects-axios` declare the method and the whole URL a request sends, axios's joined to a `baseURL` the call's own config writes, and `effects-trpc` the family and path of a client call. `spelledArgument` and `spelledMember` take `{ whole: true }` for a spelling that is not cut.
  
  `aburi diff` clusters a request's two ends into one Slice where both changed, from a request either revision matched, and the Slice View draws a request under the member that sends it, marked *(request)* or *(request removed)*, with a heading that names the languages of a Slice holding more than one (`(3 symbols in py and ts)`). `aburi explain` lists a Symbol's `## Routes`, its `## Requests` with what serves each, and the Symbols it is `## Requested by`.
- aed9a58: `aburi explain` takes a glob: an argument holding `*` or `?` that is not a Symbol id or a file path answers with every Symbol whose whole qualified name it spells, `*` standing for any run of characters and `?` for one, case-sensitively. `aburi explain '*Service.create*'` prints `InvoiceService.createInvoice` and `OrderService.create` one after another, separated by `---`, and exits 0, where a substring that several Symbols hold still lists them and exits 2. A glob nothing matches is `No matches`, exit 1, as a substring is.
  
  `aburi explain --max-bytes <n>` caps a file's or a glob's answer at n UTF-8 bytes, keeping whole Symbol pages in order under a first line saying how many are shown (`> ⚠ **The first 2 of 40 Symbols that match "*Service*" are shown**, …`); a single Symbol is never cut. `explain --help` now names the glob form.
  
  Library surface: `ExplainOutcome` gains `kind: "glob"`, shaped like `kind: "file"`, and both carry `leftOut`, the number of Symbols `maxBytes` left out after the ones in `symbols`.
  
  The MCP server's `explain` tool takes a glob too, and caps a file's or a glob's answer at `maxBytes`, 65536 unless given, so `*` cannot bring back the page of every Symbol in the workspace. A workspace CLI that does not know `explain --max-bytes` answers uncapped.
- 2239c71: `aburi scan`, and the scans `aburi diff` and `aburi explain` run, keep what extracting each file gave in `cache/extraction/` under the command's output directory, and a later scan takes a file from there instead of parsing and classifying it again, as long as the file, the code that extracts it, the config, and everything its extraction learned from outside the file (the barrels it read through, where the import resolver led its specifiers, the files a relative specifier found) are as they were. The two scans of `aburi diff` share the cache under the command's own output directory, so the base, checked out fresh, takes what an earlier scan of the head kept for the files the two share. What a run writes, prints and exits with is unchanged, at any `--concurrency`, but for what it says about the cache. `--no-cache` on `scan`, `diff` and `explain` neither reads nor writes it. On Aburi's own repository a scan that takes every file runs in 4.5 s, against 11.2 s on one thread and 6.9 s on three workers without it. The GitHub Action's README shows how to keep the cache between runs with `actions/cache`.
  
  The code that extracts is named by the content of the CLI and of each plugin module with every module and asset it loads, packages under `node_modules` by name and version, and never by where it is installed, so a CLI `pnpm dlx` installs afresh on each run takes what the last one kept. A line the import resolver said when an entry was kept is said again only where it still says it. A cache that fails costs time, never the run: a write the file system refuses is said once, `The extraction cache at <directory> could not be written (<code>), so a later scan extracts these files again.`; code that cannot be read to name it, once, `The extraction cache at <directory> is not used: the code that extracts could not be read to identify it (<error>), so every file is extracted.`; an entry that does not read as one is a miss. Entries no scan has used for seven days are removed, at most once a day. At `--log-level debug` a scan says how many files it took from the cache, `scan: <n> of <m> files came from the extraction cache at <directory>`, how many it kept no entry for because the entry would not read back as what extracting the file gave (a log line whose metadata holds a cycle or a BigInt, for one), why it kept no cache, and what pruning removed or could not.
  
  A plugin manifest may declare `capabilities.readsWorkspace: true` when what the plugin gives for a file depends on files it reads by its own means, through `workspaceRoot` or a process that loads the workspace; a scan that loads one keeps no cache. A plugin loaded from no file, such as a `data:` URL, turns the cache off too, since its code cannot be named.
  
  The core's `scan()` takes `cache: { directory, identity }` to keep the cache, and exports `pruneExtractionCache` and `ExtractionCacheSettings`. `FileExtractor` gains the required `settle()`, and `FileExtraction` the optional `fromCache` and `unkept`. The CLI exports `CACHE_DIRNAME` and `extractionCacheDir`, and `LoadedPlugins` gains the required `modules`, the file each plugin was loaded from.
- 4945fc2: `aburi diff --fail-on-scope exported` makes every `--fail-on` clause count only the changes to what another module can reach by name: a Symbol whose `visibility` is `public` and whose every enclosing class or object is too. Deleting an unexported helper, a `private` or `protected` method, or a method of a class its module keeps to itself no longer trips `--fail-on removed`. A pair counts when either revision exports the Symbol, so un-exporting a function still counts as a change. The value may now be a comma-separated list, and `non-test,exported` narrows both ways; the tripped line says `among exported Symbols` and `outside test files` for what it left out. `all` beside another name, an empty name and any other name exit 2. The action's `fail-on-scope` input and the MCP server's `failOnScope` take the new values, and `FailOnScope` in `@aburi/cli`'s API is now `{ nonTest, exported }` rather than a string, with `changeScope` building the `ChangeScope` that `evaluateFailOn` takes.
- 8e48d28: A framework plugin can now extend Component detection: `provides.frameworkDetection` maps an npm dependency to one of the plugin's own frameworks (`{ "dependency": "elysia", "framework": "elysia" }`), and can name the frameworks that one is built on (`"implies": ["react"]`, as `nextjs` implies `react`), so a plugin for those is not ruled out of a package recording it. Where `aburi.json` declares no components, a package that depends on it records the framework in `Component.frameworks[]`, which keeps the plugin out of packages that record other frameworks; a declared component, such as each one `aburi init` writes, records only the frameworks it lists, so the plugin's framework is added there by hand. Aburi's own table, now `CORE_FRAMEWORK_DETECTION` in `@aburi/types`, is read first. A dependency it or another plugin already maps to a different framework is a startup error naming both, and so are a dependency written with a version range, an alias or a subpath and a framework id outside `[a-z][a-z0-9-]*`. `aburi doctor` reads the same table: a plugin it reports unused is reported with the packages detection looks for, and a declared component whose `package.json` records a framework its list leaves out, ruling a loaded plugin out of its files, is a warning.
  
  For hosts that embed the packages: `VocabRegistry` has a new required method, `listFrameworkDetection()`, and `scan` refuses a registry without it (`scan-registry-outdated`) rather than failing on the first lookup. `detectComponents` takes a required `frameworkDetection`, so that its Components and `scan` agree on which plugins a Component rules out: pass `frameworkDetectionTable(registry)` for the registry `scan` is given, or `CORE_FRAMEWORK_DETECTION` where no plugin is registered. `frameworksSignalledBy` takes the table as its second argument. `frameworksRecordedAt` returns the frameworks the `package.json` at a component's roots records.
- 67196dd: Add `@aburi/framework-fastify`. It classifies Fastify instances, routes (the shorthand methods and `route()`), hooks, plugin registrations with their prefixes, error and not-found handlers, and plugin functions. A plugin function is one written in place in a `register`, one wrapped by `fastify-plugin`, one typed `FastifyPluginAsync` / `FastifyPluginCallback`, or one that registers on its first parameter.
  
  A route's middleware names the `onRequest`, `preParsing`, `preValidation` and `preHandler` hooks its context and its options add, in the order Fastify runs them once its plugins have loaded, so a child's own hook runs ahead of one its parent adds after the child's `register`. What a route's options may add and are not read leaves a mark (`...name` for a spread or options held in a name, `<computed>` for a computed key). A plugin names each route it serves as `"<method> <path>" <name>`, the route quoted so that renaming a handler and its path together is no rename, under the full path a prefix written in the same file gives it. A plugin the file declares and registers by name takes the prefix and hooks of where it is registered, a const holding `fastify-plugin`'s wrapper or a function handed to it adding its hooks to its parent's routes, and `fastify-plugin`'s `encapsulate: true` is honoured. Each route calls the hooks and the handler Fastify runs for it, so their effects reach it.
  
  `@aburi/lang-typescript` now reads a top-level `register`, `addHook`, `setErrorHandler` or `setNotFoundHandler` as a registration Symbol of its own, where it used to read it as a statement of `<module>`. A registration's body now holds the functions an object or array argument written in place holds, as well as those it is handed directly, so a hook among a route's options is read where the handler is inline too; and a top-level registration written after `void` is read as one written after `await` is.
  
  `@aburi/core` exports `isHandlerShaped`, the check a framework plugin makes of what may be a route's handler, which `@aburi/framework-express` now uses. `middlewareNames` and `referenceCalls` read a property written as its name alone (`{ handler }`) as that name, and `middlewareNames` leaves a method written among options out as it leaves an inline function out.
  
  The impact walk now stops at a Fastify route, hook, plugin, error handler or not-found handler.
  
  `aburi init` proposes the plugin for a workspace that depends on `fastify`.
- bb2a2c4: New package `@aburi/framework-hono` classifies a Hono app's apps, routes, middleware, sub-app mounts, error and not-found handlers and middleware definitions as `framework:hono:<role>`: a const bound to `new Hono()` (from `hono`, `hono/tiny` or `hono/quick`, under any name or through a namespace), `new OpenAPIHono()` or a factory's `createApp()` is an `app`, through any chain of Hono's methods that hands the app back, and so is a `basePath()` view of one; a top-level `get` / `post` / `put` / `patch` / `delete` / `options` / `all` or `on` registration is a `route`, `use` a `middleware`, `route(path, subApp)` a `mount`, `onError` an `error-handler` and `notFound` a `not-found-handler`, a chain of them one Symbol, read up to the first call that is none of Hono's registrations; a const defined with `createMiddleware` from `hono/factory`, `defineMiddleware` from `hono/handler`, a factory's `createMiddleware` or `defineMiddleware`, or typed `MiddlewareHandler` is a `middleware-definition`. A registration on a name bound by another package's import (`chai.use(x)`), or in a file that imports Express or Fastify, is left alone, as is any file importing neither router in a package that depends on Hono and on one of them.
  
  Each route names the handlers ahead of its last as its middleware and calls every handler it hands Hono, what a spread array, `composeHandlers`, `defineHandler` or a factory's `createHandlers` is handed included, so removing a guard is a logic change and a handler's effects reach the route. A first argument is the path where it is a string or a `const` the module binds to one, a handler where the module binds it to a function or a call, and otherwise a path the module does not spell when more arguments follow it. Where a chain makes more than one registration, each name follows every method and path the registration answers, written as one string literal (`"get /a" requireUser`), so a guard moving between two routes of one chain is a logic change.
  
  Each route declares where Hono serves it, behind every `basePath` and under every `route()` mount the scan reads (under `*/` where the mount's path is not spelled), an optional last parameter as two paths, so a `fetch` or axios request is matched to the route that serves it; an app the module exports by default, writes as its default export's `fetch`, or hands to `serve` or `handle` is served from the root, and an app and its views share their routes wherever either is mounted. The report counts Hono apps, routes, middleware and error and not-found handlers as entry points, and names a Slice after the route or app it starts from, by its methods in code-unit order and the path the scan serves it at (`DELETE /api/orders/{id}`), or, where that is no one path known from the root, the path its registration writes, which a Symbol registering one route at one path records with its methods in `derivedBy`.
  
  `@aburi/lang-typescript` promotes top-level `onError` and `notFound` calls to registration Symbols on any receiver, as it does every other registration method, so such a call on another library's object (`socket.onError(cb)`) gets a Symbol of its own instead of being part of `<module>`. It also promotes `on` where it is handed a path and then a handler: a string starting `/`, `*` alone, a name a module-level `const` binds to one of those, or an array of them. An `on` handed an event and a listener (`process.on("SIGTERM", h)`) stays the module's.
  
  `@aburi/core` exports `packageName` and `isRelativeSpecifier`, and places the scopes inside a ring of mounts through the scope the ring closes at, so what a ring's member mounts is served under the member's prefixes rather than wherever the walk first met the ring.
  
  `aburi init` writes `framework-hono` for a `hono` dependency, and writes `framework-express`, which reads a route call on any receiver, after every other framework plugin but those of the frameworks another detected one is built on, so in a package depending on Hono and Express a Hono app's routes are not taken as Express's.
- 715cd5e: New package `@aburi/framework-nitro` classifies the server routes and server middleware of a Nuxt app or a Nitro project: the default export of each file under `server/api` (served under `/api`) and `server/routes` as `framework:nitro:route`, and under `server/middleware` as `framework:nitro:middleware`. A Nuxt app's local layers (`layers/<name>/server/`) are read too, and a Nitro project's `api/`, `routes/` and `middleware/` at its root as well. `derivedBy` names the method a `.get` / `.post` / … suffix restricts a route to (`framework:nitro:route:POST`), a `.ws` WebSocket handler (`.ws` and `.query` in a Nitro project alone, as the nitropack 2 a Nuxt app runs on reads neither), a `.dev` / `.prod` / `.prerender` build, and the route Nitro registers (`route-path:/api/invoices/:id`, in Nitro 2's spelling, with `[...]` as `**` and groups left out). What an object handler runs ahead of it, `onRequest` in a Nuxt app (h3 1), `middleware` on h3 2's `defineHandler` and `defineValidatedHandler`, and both in a Nitro project, is the Symbol's `middleware`, with a spread in the object, a WebSocket handler's `upgrade` and the app's own wrapper named too, and a call to each function the object, a definer or a wrapper is handed by name, so their effects reach the route and removing one is a logic change. A definer nested in another is read through. The project is the nearest `package.json`'s directory, or the Component's root where the Component is rooted below it. Both roles count as entry points in the report. In a package that records no framework, a handler is classified only when a definer builds it or the file imports `h3`, `nitro` or `nitropack`.
  
  Component detection now records `nuxt` for `nuxt`, implying `vue` and `nitro`, and `nitro` for `nitropack` and `nitro`; `aburi init` writes `framework-nitro` for them. `@aburi/core` exports `projectRoot`, the directory a framework's file conventions are read from. A component that lists `framework-nitro` among its frameworks is told to write `"nuxt"` or `"nitro"`.
- 903957d: New package `@aburi/framework-react-router` classifies the exports of a React Router (framework mode) or Remix route module: `loader`, `action`, `clientLoader`, `clientAction`, `middleware`, `clientMiddleware`, the component, `ErrorBoundary`, `HydrateFallback`, `meta`, `links`, `headers`, `shouldRevalidate`, and the root module's `Layout`, each as `framework:react-router:<role>`. A module is a route module where it is the root module, the route config in `app/routes.ts` names it (`route`, `index`, `layout` and `prefix`, route objects, and `flatRoutes()`, followed through the config's own bindings), it is a file route of the directory `flatRoutes()` reads (`app/routes/` in a Remix app with no config), or it imports its generated `./+types/` types; where the config holds what the plugin cannot read, a module exporting a data function or middleware is one at low confidence. `derivedBy` names that evidence and each `route-path:<path>` the module is routed at. A loader and an action name what the module's `middleware` export holds, and a client loader and action what `clientMiddleware` holds, with a call to each, so a middleware's effects reach them and removing one is a logic change. Every role counts as an entry point in the report. Component detection now records `react-router` for `@react-router/dev` and `remix` for `@remix-run/dev`, each implying `react`, and `aburi init` writes `framework-react-router` for them, ahead of `framework-react`: `init` now writes the plugin of a framework built on another before the other's.
  
  A framework plugin can name other files of the workspace it reads to classify a file, in the new optional `companionFiles(ctx)`. The core parses each once per file with the language that reads it, hands it to every plugin as `FrameworkClassifyContext.companions` (`CompanionFile`, or `null` where no such file is found), releases the trees after classification, and records each one's content, or its absence, as a fact of the file's extraction, so an edit to a route table extracts again the files that read it and the cache keeps the rest; an extraction whose companion did not parse is not kept. Companion paths are workspace-relative POSIX paths normalised as `FileComponent.root` is, and `null` does not prove a file absent (`ignore` and the size limit give it too). `FrameworkFileContext` is the context `companionFiles` is asked with. `FrameworkClassifyContext.companions` is a required member, so a test or tool that builds the context by hand has to add it (an empty map). `@aburi/core` exports `syntaxTreeRoot`, which reads the root node of a parsed tree, `CORE_IMPLIED_FRAMEWORKS` (Aburi's own rule of which framework is built on which), and `projectRoot`, the directory a framework's conventions are read from: the nearest `package.json`'s, or the Component's root where the Component is rooted below it outside those conventions' directories.
- dff03ec: New package `@aburi/framework-sveltekit` classifies the exports of a SvelteKit app's route modules under `src/routes` and of its hooks files, each as `framework:sveltekit:<role>`: a `+server` module's request handlers (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`, `HEAD`, `QUERY` and `fallback`), the `load` of `+page`, `+layout`, `+page.server` and `+layout.server`, a `+page.server` module's `actions` and each of its form actions (`actions.default`, `actions.create`, …), `entries`, the page options (`prerender`, `ssr`, `csr`, `trailingSlash`, `config`), and the hooks `handle`, `handleFetch`, `handleError`, `handleValidationError`, `init`, `reroute` and `transport`. `derivedBy` names each role's export and the `route-path:<path>` a route module serves, with groups dropped and `[x+..]`/`[u+..]` escapes decoded. The actions object is followed through the module's bindings (`actions = acts`, a spread of an object the module declares), and an export initialised with a function by name (`export const DELETE = wipe`) calls it. A `handle` built with `sequence(...)` from `@sveltejs/kit/hooks`, nested ones included, names the handles it runs as middleware, with a call to each, so their effects reach it and removing one is a logic change; an `if` around `error(...)`, `redirect(...)` or `invalid(...)` from `@sveltejs/kit` is a guard. The project is the nearest `package.json`'s directory, or the Component's root where the Component is rooted below it outside `src/`. Every role but a page option counts as an entry point in the report.
  
  Component detection now records `sveltekit` for `@sveltejs/kit`, apart from the `svelte` it implies, and `aburi init` writes `framework-sveltekit` for it, and no longer warns of no plugin for a framework its component records beside one whose plugin builds on it (`svelte` beside `sveltekit`). A component that declares its frameworks in `aburi.json` and lists only `svelte` for a SvelteKit app now rules the SvelteKit plugin out: list `sveltekit` too. `@aburi/core` exports helpers for framework plugins: `parentNode` and `moduleRoot`, which walk up a syntax tree, `topLevelValue`, which reads what a top-level binding is declared with, `moduleExportNames`, which maps a module's local bindings to the names it exports them under at run time (`default` for `export default`, overloads once, type-only exports left out), `propertyKeyName`, which reads the name of an object property's key, `projectRoot`, the directory a framework's file conventions are read from, and `IMPLIED_FRAMEWORKS`. The tRPC, Express and NestJS plugins use them in place of their own copies.
- 21566fe: `aburi --cwd <path>` runs any command as if it were started in `<path>`, written before the command or after it: the config is looked for from there, a relative path in another option or argument, or in `ABURI_CONFIG`, resolves against it, and `aburi diff` reads the git repository that directory is in. A relative `<path>` resolves against the directory the process was started in, and a link is followed as `cd` follows one. One that does not exist, is not a directory, or cannot be read or entered exits 2 before anything is read or written (`--cwd /repo/pkgs/nope does not exist.`, `--cwd /repo/locked cannot be read (EACCES).`), and one the filesystem fails to answer for (`EIO`) exits 1. A script or task runner no longer has to `cd` first.
  
  `directoryFault(path)` is exported: what keeps a run from starting in a directory, as `--cwd` checks it.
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
- de691e7: `aburi init` writes an `lsp` block naming the server for `lang-typescript`, so turning LSP enrichment on is one switch rather than a shape to look up. It stays off whatever is installed. The server fits the TypeScript the workspace resolves: `"ts": { "command": "typescript-language-server", "args": ["--stdio"] }` beside one that ships `lib/tsserver.js`, and TypeScript's own `"ts": { "command": "tsc", "args": ["--lsp", "--stdio"] }` beside TypeScript 7 or later, which ships none, or where there is none. `init` looks for the command where a scan does, and says what it found: `lsp: off (ts: typescript-language-server, found)` or `… not found`. Under `--with-suggestions`, a server whose command was not found gets `lsp install: <command>`, which installs its package (`typescript-language-server`, or `typescript`) with the workspace's package manager.
  
  A scan looks for a server named by its command in the workspace root's `node_modules/.bin`, then on `PATH`, and spawns it from the file found, so a server the workspace installs starts however the CLI is run, the GitHub Action and the MCP server included. On Windows the command is found with one of `PATHEXT`'s endings, and npm's `.cmd` shim runs through the shell, its path quoted. `@aburi/core` exports the search as `commandSearchOf`, `serverCommandSearch` and `findCommand`. A hover's `@throws {@link X}` is read from TypeScript 7's server as it is from typescript-language-server.
- 13c4fff: New package `@aburi/lang-go` reads `.go` files into the IR with the tree-sitter Go grammar `@vscode/tree-sitter-wasm` ships, under the language id `go` (`go:store/db.go#DB.Exec`). It emits a package's functions, methods named by their receiver's type (`Repo.Save`), structs, interfaces, defined types, aliases, constants and variables, exported by an upper-case first letter; the rules a body states (`if`, `for`, `switch`, type switches, `select`, `panic`, `return`), with `os.Exit`, `log.Fatal*`, `log.Panic*`, `runtime.Goexit`, `goto` and a test's `t.Fatal`, `FailNow` or `Skip*` ending a guard; the calls it makes, with the receiver type a parameter, the receiver, a composite literal, `new(T)`, a declared local, a struct field, a type switch's alias or a type assertion gives, and a call through a map or slice element (`handlers[k](w, r)`) read as the element's; and the imports those calls resolve through. An external test package (`package store_test`) is read apart from the package it tests, so its helpers leave the tested package's calls resolved. An `iota` constant's rule holds the value it takes, so inserting a constant shows on each one it shifts. A comment, a string's quotes, a number's spelling and parentheses that group nothing leave the `syntax` fingerprint where it was, while strings that differ in a byte no UTF-8 sequence takes stay apart. A `go.work`'s `use` directories, or without one every `go.mod` of the tree found past what `.gitignore` excludes while `respectGitignore` holds, become Components named by their module path, each recording the `gin`, `echo` or `fiber` framework it requires; an import path resolves to the package directory of the one of those modules whose path is its longest prefix. A `go.work` that uses no module or a directory without a `go.mod`, and a `go.mod` or `go.work` with a quote or a block left open, fail detection naming the file and line. `aburi init` now writes `lang-go` for a workspace whose sources are Go.
  
  `LanguagePlugin`'s `moduleLayout` may declare `directoryPackage: true` in place of a directory module, for a language whose package is a directory: `@aburi/core` then reads the files of the language directly in one directory as one module, so a name another file of the package declares resolves without an import, a method declared apart from its type is the type's member, and a name two files declare is `ambiguous`. `ParseResult.separatePackage` names the package a file declares apart from its directory's, which the call graph keys apart, and a value that is not a non-empty string without NUL withdraws the file with `separate-package-malformed`. A method two declarations give one type is now `ambiguous`, with both recorded, when a call reaches it through its receiver's declared type or an embedding struct, where it was left as `local-scope` or `no-match`. A Component's id is taken from a Go module path's last element, or the one before a major version's `/vN`. `**/*_test.go` joins the default `testFiles`, and LSP enrichment opens `.go` files under the language id `go`.
- a93671b: New package `@aburi/lang-python` reads `.py` files into the IR with the tree-sitter Python grammar `@vscode/tree-sitter-wasm` ships, under the language id `py` (`py:app/models.py#User.save`). It emits modules' functions, classes, methods, module-level assignments and type aliases, with their decorators as written, exported by `__all__` or else by a leading underscore; the rules a body states (`if`/`elif`, `raise`, `return`, loops, `try`, `match`, `assert`), the calls it makes with the receiver type an annotation or a constructor call gives, and the imports, relative and absolute, those calls resolve through. A docstring, a comment and parentheses that group nothing leave the `syntax` fingerprint where it was. An absolute import resolves against the importing package's root, the project's and each workspace member's root and their `src`; uv (`[tool.uv.workspace]`) and Hatch (`[tool.hatch.envs.<env>.workspace]`) workspaces, and a repository holding two or more Poetry projects, become Components through the plugin's workspace detectors, each recording the `django`, `fastapi` or `flask` framework its dependencies name. `aburi init` now writes `lang-python` for a workspace whose sources are Python.
  
  `LanguagePlugin` gains `moduleLayout`, the file extensions (one at least) and directory module (`__init__`, where ECMAScript has `index`) a path-relative import of the language is probed with; one Aburi cannot read ends the scan as `scan-plugin-misconfigured`. `@aburi/core`'s `ResolveCallGraphInput.fileExtensions` is replaced by `moduleLayouts`, a map from language id to layout in which a language left out is laid out as ECMAScript: a caller that passed `fileExtensions` passes the layouts instead. A workspace package's npm name is read only in a file of a language with the ECMAScript layout, so Python's `import config` draws no Component edge to an npm package `config` and is resolved by its own resolver.
  
  An `ImportEdge`'s `namespaceBinding` may be dotted, as Python's `import a.b` binds `a` and reaches `a.b` through it: a call reads the module where its target spells every segment of the binding. A new `bindsIn` names the Symbol an import binds for alone, as Python's import inside a function does, and the edge is read only from inside it. Two edges may bind one local, as Python's `from a import b` writes the name `a` declares and the submodule `a.b`: the named reading holds where `a` declares `b`, and the submodule only where it does not and is a workspace module. Call resolution, the origins and values handed to effect plugins, and `@aburi/plugin-registry`'s `importBindingOf` and `packagePathOf` read the pair so; `isSubmoduleReading` of `@aburi/types` tells the two edges apart, and the new `importBindingOfPath` reads a dotted name through the binding that spells most of it. An edge whose `namespaceBinding` or `bindsIn` is not a string withdraws its file with `import-edge-malformed`, naming the plugin.
  
  `@aburi/core` exports the `findWorkspaceManifests` and `resolveMemberPatterns` its own detectors use; `findWorkspaceManifests` never enters `node_modules`. `WorkspaceDetectionContext` gains `log`, where a detector says what it passes over (`detectManagers` takes a `logger`, and `aburi scan`, `aburi init` and `aburi doctor` report what it says), and `ImportResolverContext` gains `respectGitignore`. A workspace root is found by parsing `pyproject.toml` (a uv or Poetry table, or a Hatch environment's workspace, however its keys are written) and `hatch.toml`. A Component too small for any language to reach the census threshold is given every language it holds, where it was given TypeScript before, and `aburi doctor` does not warn of those. LSP enrichment opens `.py` files under the language id `python`.
- 735c1d5: New package `@aburi/lang-rust` reads `.rs` files into the IR with the tree-sitter Rust grammar `@vscode/tree-sitter-wasm` ships, under the language id `rs` (`rs:src/shapes.rs#Shape.area`), and is the first plugin to write the `fp:` vocabulary. It emits a crate's functions, the methods its `impl` blocks and traits declare, named under the type (`User.save`), structs, unions, enums, traits, aliases, constants, statics, inline modules and `extern` functions, with the visibility `pub`, `pub(crate)` and the like give and each attribute as a decorator. An enum is `fp:adt:sum`, `fp:adt:product` or `fp:adt:enum`, its variants its signature, so adding one moves its api fingerprint, exported or not; a function whose body is one `match` is `fp:match`, or `fp:match:exhaustive` when its arms name every variant of an enum the module declares or of `Option` or `Result`; an `async fn`, or one returning a `Future` or a `Stream`, is `fp:effect:future` or `fp:effect:stream`. A body's rules are its `if`, `if let`, `let … else`, `match` and each arm, loops, `return` and tail values, `panic!` and the assertion macros; a `match` whose arms name distinct variants is read in variant order, so reordering those arms leaves `logic` where it was. Calls carry the receiver type `self`, a parameter, a struct literal, a constructor, a declared local or a struct field gives, and resolve through `use`, `mod`, `crate::`, `self::`, `super::`, `::` and crate-name paths, across a Cargo workspace's packages, from the root of the target Cargo compiles each file into and as the package's edition reads a bare path, so a dependency's name stays the dependency's where a module of the crate shares it. A comment, a string's escapes or raw form, a number's spelling and parentheses that group nothing leave the `syntax` fingerprint where it was. A Cargo `[workspace]`'s members, or without one every package of the tree, become Components named by their `package.name`, each recording the `axum`, `actix`, `rocket` or `warp` framework it depends on; a `Cargo.toml` the search of the tree finds that Cargo would refuse, TOML that does not parse or a key of the wrong shape, is passed over with a warning, and both that search and the resolver's honour `.gitignore` as `respectGitignore` says. `aburi init` now writes `lang-rust` for a workspace whose sources are Rust.
  
  `@aburi/core` resolves a call through a receiver whose type is an enum to the method the enum declares (a function of a TypeScript namespace merged into the enum is no member of its values), and through a trait to the enum that implements it, as it does for a class; a target whose head an import binds is read through that import even when the head is `super`, which Rust's `super::f()` writes for the module above. LSP enrichment opens `.rs` files under the language id `rust`.
- 5786a28: Add `aburi serve`, a language server for editors. Hovers show what `aburi explain` prints for the
  Symbol under the cursor, what changed in it since a base revision (`--base`, `HEAD` by default)
  and the Slice it is in, headed as the report heads it; a code lens names the effects each Symbol
  reaches; the call hierarchy walks Aburi's call graph; and an Information diagnostic marks each
  Symbol the change did more than reformat. It scans as `aburi diff <base>..HEAD` does when the
  editor connects and on each save or watched-file change that reaches a file the scan reads or a
  ref, every side on worker threads, and keeps the base's scan until its commit, the config or the
  code that extracts changes. stdout carries the protocol alone.
  
  `aburi diff` says a config or plugin of the working tree that fails to load as `aburi scan` does,
  without loading the plugins again to tell, and a scan's report carries the identity of the code
  that extracted it (`ScanReport.codeIdentity`).
  
  `@aburi/markdown-projection` exports `projectSymbolChanges`, the summary and `diff` lines the
  report gives each Symbol change, and `projectSliceTitles`, the heading the Slice View writes for
  each Slice.
- 5d9af31: New packages `@aburi/effects-pino`, `@aburi/effects-winston` and `@aburi/effects-otel` drop every call into pino (`pino`, `pino-http`, `nestjs-pino`), winston (`winston`, `logform`, `winston-transport`, `winston-daily-rotate-file`, `nest-winston`) and OpenTelemetry (`@opentelemetry/api`, `@opentelemetry/api-logs`), and every call on a logger, span, meter or instrument they hand out, from `effects[]` and `calls[]`, so a change that only adds logging or tracing leaves a method's calls as they were. A receiver is placed by the type it is declared with, a class of the workspace's own that extends one, the call that made it (`pino().child({ … })`, `logger.startTimer()`, `meter.createCounter("c")`), or what a name imported from a workspace module holds; failing those, by a name that says what it is (`logger`, `auditLog`, `span`, `requestCounter`) beside a method that object has, in a file that imports the library or anything from a workspace module that does. A name an import binds is never placed by its name, so a workspace wrapper imported from a module beside the library, a namespace import and another package's `logger` keep their calls. They classify nothing and declare no effects. `aburi init` now writes each for a workspace that depends on one of those packages.
  
  `EffectPlugin` gains `dropsCall(call, ctx)`: a plugin answers `true` to drop a call as drop-list category C, for a receiver no `dropCallees` prefix can name. It is asked after `config.keep` and the prefixes, before any plugin classifies the call, of every call but one of a workspace method; it is held to `classify`'s contract and budget, and an overrun lands in `stats.effectClassifyTimeouts[]`, whose warning now reads `N effect-plugin classify() or dropsCall() call(s) ran past the per-call budget; their answers were kept.` A Promise fails the scan with `scan-plugin-misconfigured`; a throw, or an answer that is not a boolean, reads as `false`, so the next plugin is asked and a call none drops is classified. The scan warns once per plugin, apart from its `classify` failures, `Plugin <name> threw deciding whether to drop <target> at <file>:<line>: <error>. Read as false; the next plugin is asked.`, counts them among its incidents on a line of their own, and lists each in `ScanResult.classifyFailures`, whose entries now name the `method`, one of `EFFECT_PLUGIN_CALL_METHODS` (`classify` or `dropsCall`). They stay out of `stats.effectClassifyFailures[]`: a drop left undone keeps a call and loses no effect. `@aburi/core` exports `dropsCallWithTimeout`, and `DropCFilter.shouldDropCall` is removed: the scan asks `keeps(call)` before every drop rule, a plugin's `dropsCall` included, and `prefixDrops(call)` after it, so a caller composes the two. `@aburi/plugin-registry/library-calls` exports `isLibraryCall` and `LibraryModel`, which read a call as a library's from a model of the roles its objects play and what each member gives back.
- 9aa8fc0: `diff.nameSignatureThreshold` in `aburi.json` sets the score a renamed or moved Symbol must reach for `aburi diff` to pair it by name and signature, in place of the automatic threshold that follows the member name's length (1 for one token, 0.95 for two, 0.85 for more): `{ "diff": { "nameSignatureThreshold": 0.75 } }`. It takes a number from 0 to 1 in hundredths, and `null`, the default, keeps the automatic threshold; a value with more decimal places is a config error naming `/diff/nameSignatureThreshold` and the two hundredths either side of it. Only that stage moves: a one-word name and a Symbol with no signature are still not paired by name, and logic-fingerprint pairing keeps its own bar. At 0.5 or below the stage compares every pair of Symbols of a kind, since two names sharing no word can then pair, and a configured threshold that leaves more than a million candidate pairs is refused with `name-signature-candidates-exceeded` (exit 2) rather than running out of memory. A diff paired under a configured threshold records it in `diff.json` as `matching.nameSignatureThreshold`, and `diff.md` says so under the Summary. `buildDiff` takes it as `nameSignatureThreshold` and refuses a value it would have to round with `invalid-name-signature-threshold` before any stage runs; `nameSignatureThreshold` in `@aburi/diff` reads it as the fraction `matchStageNameSignature` takes, and `thresholdInHundredths` in `@aburi/types` is the check the config and the diff share. `aburi diff --base/--head` now reads the config even when `--output-dir` is given, so a config that is invalid, does not parse, or that `--config` names and is missing is exit 2 there too.
- ca63901: Add `output.format`, `output.compact`, `output.mermaid` and `output.emoji` to `aburi.json`. `format` and `compact` stand in for `--format` and `--compact` when no flag is given, and the new `--no-compact` overrides a `compact: true` for one run. `mermaid: false` lists the Component dependencies of `workspace.md` without a Mermaid graph, and `emoji: false` names every section of `diff.md` in words alone: its heading, the Overview, the size cap's note, the section named beside an entry written elsewhere and a generated file's count of dropped changes. The ⚠ of a badge or warning stays.
  
  `aburi diff` now reads the config with IR files and `--output-dir` too, since the config decides what the report holds: a config there that does not parse or is invalid fails the run with exit 2. The scans of a ref diff and of `aburi explain` keep their IR whatever `output.format` says, and `aburi explain --no-rescan` names a config's `"md"` format when it finds no IR. The MCP server asks every scan and diff for both formats, so a config that leaves one out does not leave a tool without its answer.
  
  `projectDiff` takes `emoji` and `projectWorkspace` takes `mermaid`, both defaulting to `true`.
- c9ec800: Renaming a class field no longer files every method that reads it as a logic change. `aburi scan` now writes the data members each kept class declares as `Symbol.fields`, each `{ name, text, static? }` with its declaration in canonical text; no fingerprint reads them. A language plugin sets them as `SymbolCandidate.fields`, and `@aburi/lang-typescript` lists a class's properties, auto-accessors and constructor parameter properties. `aburi diff` writes `delta.logicRenames` on every changed pair: the renames that alone account for its logic change, each `{ kind, from, to }`. A `field` is a class's data member read as `this.<name>`, taken where the class declares the old name in the base alone and the new one in the head alone, alike but for the name, no member reads the old name any more or read the new one before, and the members line it up with the new name and with no other. A `symbol` is one the diff paired under another name, read as `this.<name>` by its class's members, or by its bare name where every call by that name resolves to it on both sides and no parameter binds it. A `parameter` is one renamed in place in its signature. The rename has to reproduce the head's rules, effect targets and middleware exactly, names inside strings, templates and regular expressions left as written, so a body that also changed, or that starts reading another field or variable, is still a logic change. `diff.md` lists those changes in a folded `🏷 Rename-only changes` section with the renames on each row, the Slice View reads them as `renames only`, and `--fail-on logic-changed` leaves them to the new `logic-changed:renamed`, printing on stderr the ones it did not count. `logicChangedOnlyByRenames` in `@aburi/types` is the one test the report and the gate share.
- 4008780: `diff.md` says which revision a line number is from, and can link every location. A location read in the base is marked: a removed Symbol's `` `src/a.ts:9` (base) ``, an Unknown one the head skipped and its rule and effect lines, `(base L7)`, a `-` line's `base L12` in a diff block, and the base side of a move within a file, ``from `Repo.save` (base L12) to `UserRepo.save` (L30)``; every other line number is the head's. `projectDiff` takes `sourceUrl`, called with each location's revision, file and line, and writes it as `` [`src/a.ts:9`](…) ``, which `aburi diff --source-url <template>` builds from a URL with `{commit}`, `{path}` and `{line}`, each side's commit filled in (`{commit}` is refused beside `--base`/`--head` IR files, which name none, as is a brace outside a placeholder). The action passes `<server>/<repo>/blob/{commit}/{path}#L{line}` for the repository it runs in, unless its new `source-links` input is `false`, and passes nothing to a CLI without the flag; one `diff --help` now decides both `--max-bytes` and `--source-url`, and a probe that could not run warns naming both. Under a size cap the links go first, all at once, before any section shrinks, and the note opens `**Locations are not linked**` where the report had any. A moved and changed Symbol is written in full once: under API changes or Logic changes, with a **Moved** line under its **File** line, when it lands there, and named in a row after Moved + Changed's own entries, `` · 🔧 Logic changes ``; one whose only change is its confidence is written in Moved + Changed and named under Confidence changes. The Slice View writes a member's file beside a name that does not tell it apart, `` `init.test.ts <module>` ``, in the heading and in the tree.
- 33d9295: Name each Slice in the Slice View after the entry point it holds or is reached from, read from what the framework plugins recorded: `POST /invoices/:id/refund` for an Express, NestJS or Next.js route, `page /invoices/[id]` for a Next.js page, `mutation refund` for a tRPC procedure, `@OnEvent invoice.paid` for a NestJS handler. A Slice reached from one through the head's call graph reads `Reached from …`; several read `2 entry points under /invoices` where their paths share a prefix, or the first and a count. A route whose method or path the IR does not hold whole (a template path with a substitution, a route chained onto another call, a Next.js intercepting route) names nothing rather than a guess, and a Slice with no named entry point keeps the `From …` heading naming the members its calls start from. Two Slices that would read the same heading add `via` and the members that tell them apart. The Slice ids and `slices[]` are unchanged.
- cf72ca1: A field made optional, a union that took one more value, or a DTO that lost a property is now a change `aburi diff` reports, where before every interface, type alias and class of fields was dropped with zero fingerprints and stayed `unchanged` whatever its members became. A language plugin may implement `describeShape`, which `@aburi/lang-typescript` does: the scan records the members of a Symbol's data shapes as `Symbol.shape` (`{ name, text }`, normalized and sorted) and hashes them into `fingerprint.shape`. A dropped data model carries them beside its three zero fingerprints, and so does a kept Symbol an interface is merged into, as `interface Invoice` beside `namespace Invoice { … }` or a class of behaviour, beside its own three. The diff compares that hash, sets `delta.shapeChanged`, and lists the members added, removed or written otherwise in `delta.shape`; the pair is `changed`, or `moved+changed` where it also moved. `diff.md` writes these under a folded `## 🧬 Type changes` after Logic changes, as `- member amount: number` / `+ member amount?: number` lines, each entry with a **Named by** line counting the head's signatures that name the type, and the **Entry points** above them. `--fail-on shape-changed` gates on them alone; they count under `changed` as well, so a gate meant for code alone writes `api-changed,logic-changed`. `aburi explain` lists a Symbol's members and their hash.
  
  A `describeShape` answer that is neither null nor a list of string `name` and `text` pairs withdraws its file with `code: "shape-malformed"`, naming the plugin and the Symbol, and `readIR` refuses a Document whose `fingerprint.shape` is not the hash of its `shape`.
  
  A base IR written before this release carries no shape, so comparing it with a new head reports every Symbol that declares a data shape as changed, each member added, and `diff.md` says so beside them. The canonical spelling of a class field written with `!` loses the space before it (`createdAt!: Date`), which reaches the rule text, and so the `logic` fingerprint, of a function that returns a class expression holding such a field: against an IR stored by an earlier release, that function reports a logic change. A `base..head` diff scans both sides with one release and is unaffected.
- 8f96e00: Add `aburi watch`, which scans as `aburi scan` does and then scans again each time a file in the workspace changes, until a signal stops it. A batch of changes closes 200 ms after its first one and is named on stderr (`↻ 2 file(s) changed: src/a.ts, src/b.ts`); each scan prints, writes and removes what `aburi scan` would, and, unless `--no-cache`, takes every unchanged file from the extraction cache. What the scan's walk passes over starts nothing — what `ignore`, the drop patterns, a nested checkout and `.gitignore` exclude — nor do the files the scans write; any other file does, a README included. A scan that fails is said and the watch goes on. A change to the config starts a scan wherever the file lies, one that failed to load included, and the output directory and `ignore` it sets are followed. `--diff` writes the changes since the scan before as `aburi diff` would, `diff.md` and `diff.json` as `--format` says, and prints their glyph line. Plugins load once: a change on disk to the code of any plugin the watch loaded ends it at exit 1, as a running process cannot load it again, and code that cannot be read to tell fails that scan alone.
  
  `runCli` takes a `signal` that ends `aburi watch`. `@aburi/core` exports `workspaceFilter`, which says of one path at a time whether the scan's walk passes over it: the drop patterns, a `.git` directory, a directory below the root that is a checkout of its own, and `.gitignore` while respected, as the walk itself does.
- 0f3efd6: A language plugin can now detect its language's workspaces. Its manifest declares `provides.workspaceDetectors` (`{ "tool": "cargo", "markers": ["Cargo.toml"] }`), and Component detection asks its new `detectWorkspaces(ctx)` about each declared tool whose marker files the workspace root holds. Each member it answers becomes a Component, named by what the plugin read or else by its directory, with the `publicApi` and `frameworks` it carries; a member at the directory of a package Aburi detects merges with it, and the tool is recorded in `workspace.managers[]`. Aburi's own pnpm, `package.json` workspaces, turbo and nx detectors run through the same contract, and a tool one of them, or another loaded plugin, already detects is refused at startup as a `duplicate-id`. `aburi scan` and `aburi doctor` ask on every run, and `aburi init` asks the catalog's language plugins installed at the workspace root, warning instead when they cannot be loaded. A detector that throws (`workspace-detector-failed`) or answers something Aburi cannot use (`workspace-detector-invalid`) ends either command at exit 3, naming the plugin. `@aburi/types` exports `WorkspaceDetector`, `WorkspaceDetectionContext`, `DetectedWorkspace` and `WorkspaceMember`, and `CORE_WORKSPACE_TOOLS`, the tools Aburi's own detectors record, which `VocabRegistry` refuses a plugin to declare.

### Patch Changes

- 16995d4: When the scan of a revision `aburi diff <base>..<head>` checked out fails, the error is said under that side's label, as its warnings are, followed by its commit's abbreviated id, and every path into its worktree, which is removed by the time the message is read, is written as `<ref>:<path>`, which `git show` opens: `base ref "HEAD~1" (1a2b3c4): Failed to resolve components: Failed to parse JSON at HEAD~1:packages/a/package.json: …`. This holds whether the base scanned on its own thread or on the main one, for a head checked out apart (`head ref "v2" (…)`), for each cause `--log-level debug` traces, and for a failure of the base's thread itself, whose message now leaves the naming to the label. A ref that is itself an abbreviation of the commit's id is not followed by the id again. Exit codes are unchanged, and an error from a scan on the main thread keeps its class and fields. A fault in the working tree's config, or in a plugin it lists, is said as `aburi scan` says it, under no revision's label, with or without `--output-dir`.
- 6e3f029: A scan and a diff use less memory at their peak. `serializeCanonical` writes the document front to back instead of returning each value's text to its parent, which copied it once per level above it, and spells the path to a value only for the error that names it. The bytes it writes are unchanged, except that an array with a hole, which came out as invalid JSON, is now refused as `undefined` inside an array is. Parser workers and the thread `aburi diff` scans its base on run with a 32 MiB young generation, where V8 otherwise sizes it from the machine's memory (192 MiB under Node 24 on 16 GiB and on 64 GiB), and the process keeps a worker's heap pages after the worker ends.
- 770e304: The part of a scan that follows extraction is faster, and every byte it writes is unchanged. On a 5,000-file workspace with 113 Components it takes about 2 s less. `componentPageInputs(ir)` gathers every Component's page input in one pass over the IR, and `aburi scan` renders its pages from it, where filtering the IR's Symbols and dependencies once per Component grew with the number of Components. `serializeCanonical` skips NFC for a key or string with no code unit past U+007F, which NFC leaves unchanged. `serializeCanonical` also writes each member's quoted key, line break and indent from a cache. `checkIRIntegrity` spells a record's path only for a violation that names it.
- 1531c0d: `aburi watch` no longer starts a scan for an event that leaves a file's size, modification time and inode as they were: one that changes a file's access time or mode alone, on Windows from the first event the watch sees for a file, and one macOS reports for the files written just before the watch began, which the first scan had already read. Removing a file still always starts one. When a config edit changes what the watch covers, the watch now watches the new paths before the scan that edit starts reads them, so a save made while that scan runs starts the next one.
- 9b9f263: `aburi scan` writes the IR, and `aburi diff` writes `diff.json`, a chunk at a time as the serializer makes them, instead of building the whole text and its encoded buffer first; the bytes are the same. The chunks go to a file beside the output that takes its place once the last one is written, so a value the serializer refuses, or a write that fails part way, fails the command and leaves the earlier run's file as it was. `aburi diff <base>..<head>` also writes the two IRs it compares unindented, since only it reads them back. On a generated workspace of 100,000 Symbols, the scan's peak RSS went from 2.14 GiB to 1.75 GiB and the diff's from 3.91 GiB to 2.47 GiB. `@aburi/core` exports the chunked writer as `writeCanonical(value, write, options)`, and `@aburi/diff`'s `writeCanonicalDiff(diff, write, options)` hands a diff's text to `write` the same way.
- Updated dependencies: `@aburi/config@0.6.0`, `@aburi/core@0.11.0`, `@aburi/diff@0.11.0`, `@aburi/graph-view@0.1.0`, `@aburi/markdown-projection@0.9.0`, `@aburi/plugin-registry@0.10.0`, `@aburi/types@0.11.0`

## 0.10.0

### Minor Changes

- 06326d4: `aburi diff <base>..<head>` now scans the head it is given. A head that names the commit checked out is still read from the working tree, uncommitted changes included; any other head (`v1.2.0..v1.3.0` with neither tag checked out, or `origin/main..$SHA` in a checkout that is elsewhere) is checked out into a temporary worktree of its own, as the base is, and its warnings are labelled `head ref "<head>"`. Both scans still use the working tree's config, plugins and installed dependencies. A ref that names no commit, such as `HEAD^{tree}` or a tag of a tree, is refused at exit 2 before anything is checked out.
  
  The rename map now describes the trees the scans read. For a working-tree head it is read from the base against the working tree, through a scratch copy of the index that also holds the files git does not track yet, so a file moved with `git mv` or a plain `mv` and not yet committed is reported as moved rather than removed and added, and no longer trips `--fail-on removed`. The caller's index is never written. An untracked file git cannot add to that copy, such as one named `NUL` on Windows, is named in a warning, and the rest of the map is kept. The line-ending notes git prints while reading the working tree are the one thing it says there that is not passed on.
  
  `GitRunner.run` takes an `env` option, typed `GitRunOptions`, for variables set on one command alone, and a runner must apply it: rename detection names its scratch index there, and when git answers with the caller's index instead it leaves the untracked files out, with a warning, rather than add them to that index.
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
- 799daab: `aburi init` now writes `effects`, as it writes `languages` and `frameworks`: `effects-prisma` for a dependency on `@prisma/client`, `effects-drizzle` for `drizzle-orm`, `effects-nest` for `@nestjs/event-emitter`, `eventemitter2` or `@nestjs/cqrs`, and `effects-trpc` for `@trpc/client`, `@trpc/react-query` or `@trpc/next`, in any dependency field of the manifests at the workspace root and at each Component's root, a manifest that opens with a byte order mark included. Its summary gains an `effects:` line, and `--with-suggestions` names the effects plugins that are not installed after the language and framework ones. Following the guides used to leave every effect out of the IR until `effects` was written by hand.
  
  `aburi scan` now warns when the config declares `components` and a workspace package it leaves out gave the IR Symbols, naming each package and how many Symbols count towards no Component, and the three ways out: add it to the list, leave its files out with `ignore`, or remove `components`. A list `aburi init` wrote used to stop covering a package added later without a word. A package whose files `ignore` leaves out is not named, and neither is one a declared root lies inside, since declaring part of it leaves the rest out on purpose.
- fa70efb: `aburi init --with-suggestions` prints the command that installs the suggested plugins for the workspace's package manager on a new `install:` line: `pnpm add -D -w` at a pnpm workspace root, `yarn add -D -W` at a Yarn 1 workspace root, `bun add -d`, `npm install -D`, and so on, where it used to suggest `pnpm add -D` everywhere. The command goes into the config as a comment only when the output is `.jsonc`, so an `aburi.json` stays plain JSON. A plugin counts as installed when a `node_modules` on the walk up from the workspace root holds it with a `package.json`, so an empty directory under `node_modules/@aburi/` no longer silences its suggestion, and a copy that cannot be imported is not suggested again: the scan reports it, with the reason.
- fa70efb: A plugin named by package (`lang-typescript`, `@myorg/aburi-x`) is now imported from the workspace's own `node_modules` first, and from where the CLI is installed only when the workspace has no such package. A CLI run by `pnpm dlx`, installed globally, or started by the MCP server from its own install now loads the plugins the project installed, and the action's `cli: dlx` loads them once the workspace is installed. The workspace's copy is resolved with the conditions Node's own `import` matches, `module-sync` and any `--conditions` given to Node included. A workspace copy that cannot be imported, its entry file or a module it imports missing included, fails the scan instead of falling back to the CLI's copy, and a package neither place holds fails naming both. `aburi diff` imports the base scan's plugins from the head's `node_modules`.
- 90db44e: A scan now names each Component whose files are in a language no loaded plugin reads: `Component "ml" has files no loaded language plugin reads (10 py): none was scanned, and none counts in the IR's stats. Load a plugin for the language, or leave the files out with ignore.` Such files are not counted in `stats.totalFiles` or `stats.skippedFiles`, so in a mixed repository a Python package used to contribute nothing with nothing said. The line names a language whose files the Component holds in the number the census names a language for, at least 10 and at least 5% of the files discovery found in it, counted at every depth and only while `.gitignore` and `ignore` leave them in. So a few `.ts` files in a Component the census falls back to `ts` for warn of nothing, as a few `.py` files do, and `.py` files deeper than the census reads still warn. `ScanResult` gains `unreadLanguages` and `DiscoverResult` gains `unclaimedFiles`.

### Patch Changes

- 2bf2a99: A config kept outside the workspace, such as one named by `--config ../shared.json` or shared from a directory above several repositories, is now said to be outside the workspace root, not below it. A config in a subdirectory still sits below it. Both lines add that the paths inside the config resolve against the root, not against the config's own directory.
- 6b2682e: `diff.md` says which fingerprint moved when nothing it shows explains it. Each row now explains only the axes whose fingerprint reads what it records, and each flagged axis no row explains gets its own `- <axis> fingerprint changed; no field-level detail was recorded`. A logic row beside an API change no row records no longer hides the API one, and a decorator, visibility, return type, `async`, type parameter or name row beside a body edit no longer hides the syntax one: of those, only a parameter is in the syntax fingerprint. An effect row explains logic only where the effect targets logic reads differ, and a `calls modified` row, which says only what a call resolves to, explains nothing. A Symbol whose `kind` or `extKind` changed gets a row for each (``- kind: `function` → `class` ``, ``- extKind: `framework:react:component` → none``).
  
  Under `--max-bytes`, a section of whole Symbols too long to fit even as names is no longer omitted outright: after every other section is placed, it lists as many of its names as the room left holds, in order, under a line saying how many of how many, and ends with `- … and N more`, and the note says it was cut short. A full list below it gives way to its names-only form, as below a names-only section. A diff removing 1,200 functions now names most of them in a 65507-byte comment, where it named none.
- 2bf2a99: `aburi explain` now marks the line it prints when it answers from an IR above the working directory with `⚠`, like every other warning, so a `grep '⚠'` over a CI log finds it.
- 2bf2a99: `FORCE_COLOR` set beside `NO_COLOR` or `NODE_DISABLE_COLORS` no longer puts Node's own warning that the second is ignored on stderr. The CLI and each worker thread it starts make Node's colour check before anything else loads, and drop that warning. Neither variable is removed from the environment, so a process the run starts, such as a plugin's parser, reads both as the user set them.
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
- 6688277: A plugin listed under two spellings, such as `lang-typescript` and `@aburi/lang-typescript`, is routed and run once: `generator.plugins` names it once, and a call it declines is declined once. Two entries that load different modules under one manifest, such as a patched copy listed by path beside the installed package, now exit 3 naming both entries, rather than running the first and dropping the other's code without a word.
- 6b2682e: A removed Symbol from authored code is no longer called a duplicate of a byte-identical Symbol that survives only in a test file or a generated file: `roundCents` deleted from `src/money.ts` while `test/money.test.ts` keeps its own copy now carries `duplicateOf: null`, so `aburi diff --fail-on removed` counts it again. A removal from a test or generated file still names a survivor in authored code or in a file of its own kind, and authored code deleted beside an authored copy and a test copy names the authored one. A test helper removed beside a copy only a generated file keeps, and generated code beside a copy only a test file keeps, are bare too, as is a Symbol of a generated test file beside a copy in a plain test file.
- 6688277: A workspace manifest at fault now gets one exit code whichever component search meets it, after `Failed to resolve components:` (`aburi scan`) or `Failed to detect components:` (`aburi init`).
  
  - Exit 2, the reader's to fix: a `pnpm-workspace.yaml` that does not parse, holds a list or a scalar rather than a mapping, or whose `packages:` is not a list of strings; a root `package.json` that does not parse; and a package either declares outside the workspace root (`workspace-root-outside`). These exited 1, except the list or scalar, which was read as declaring no package, as pnpm does not. The YAML error now names the parser's reason with its line and column.
  - Exit 1, the machine's: a manifest that is there and cannot be read, such as a directory of that name or one the process may not open. Core now raises `workspace-manifest-unreadable` for it, `Manifest at <path> could not be read:` with the errno, for `pnpm-workspace.yaml` and the root `package.json` as for a package's `package.json` or `project.json`. A package's manifest exited 2 under `workspace-manifest-malformed` before, and the other two exited 1 with the bare errno.
  - `aburi init` exits 1 rather than 2 for a detection failure that is no manifest's fault, such as `component-id-collision-unresolved` or an IO error, as `aburi scan` does.
  - A throw from a component search that is neither a core error nor an IO one is reported as a bug in Aburi, `Internal error while resolving components:` or `Internal error while detecting components:`, exit 1.
- Updated dependencies: `@aburi/config@0.5.3`, `@aburi/core@0.10.0`, `@aburi/diff@0.10.0`, `@aburi/markdown-projection@0.8.0`, `@aburi/plugin-registry@0.9.0`, `@aburi/types@0.10.0`

## 0.9.0

### Minor Changes

- 6940062: Call every plugin's `init(ctx)` before the scan's first file and its `cleanup()` after the last plugin call, newest first, as the plugin contract has always described. An `init` that throws ends the scan with the plugin-set fault `plugin-init-failed`, so `aburi scan` exits `3` naming the plugin; a `cleanup` that throws is a warning. A plugin without either still loads; one that sets either to something other than a function is refused as `scan-plugin-misconfigured` before any `init` runs, and an object listed more than once is initialized and cleaned up once. A scan extracting on parser workers initializes and cleans up the plugins each worker loaded, on that worker, says what they log doing so once, and ends as one thread does when an `init` fails.
- 8a9e38b: `aburi diff` stops the head scan when the base scan fails while both run at once, instead of waiting out the whole head scan in silence before it reports the base's error. The head stops at its next file while it extracts or enriches through LSP, and otherwise at its next phase boundary up to resolving its calls; a head already past that finishes and writes its IR first. `scan()` takes an optional `signal: AbortSignal`, checked before each file it extracts or enriches and before each phase up to call resolution, and rejects with the signal's reason once it is aborted. `runScan()` takes the same option, checks it before it loads the config, and hands it to `scan()`.

### Patch Changes

- f5ab13e: `aburi diff <base>..<head>` now reads a `tsconfig` package's path aliases on the base side as it does on the head side. The base is checked out without `node_modules`, so an `extends` entry naming a package, such as `@repo/tsconfig/base.json`, found no config there, and every decorator imported through one of its aliases from a barrel re-exporting `@nestjs/common` read as `confidence: medium → high` although nobody changed it.
  
  The base scan now passes the head's workspace root as `installedRoot`, a new optional field of `ScanInput` and of `ImportResolverContext`. The TypeScript resolver looks a package the base lacks up in the head's `node_modules`. A workspace package the head's install links there is read from the base's own copy, so the base's revision of the shared config applies; a package installed from a registry is read as the head has it installed.
  
  A package entry in `extends` is also read where its links lead, as `tsc` reads it, on either side: the relative `paths` of a linked workspace package's config resolve among that package's sources rather than under `node_modules`, and a broken one is warned about once, by the name of its sources. A relative entry is read where it is written, as `tsc` reads it, so one through `node_modules` resolves its relative values there on both sides alike. The workspace root and the installed root are compared as their links lead, so a root reached through a symlink, a junction or a temporary directory that is itself a link reads the same and names a config in a warning by its path in the checkout. A config whose links cannot be followed for another reason than its absence is read where it is written, with a warning saying so.
- 6e1e180: Open the "produced no IR file" errors of `aburi diff <base>..<head>` with a capital letter, as the CLI's other errors do.
- 6e1e180: Declare `engines.node` as `>=24`, the Node.js version the documentation already requires, so a package manager can say so on an older Node instead of the package failing at run time.
- 36383bb: Refuse a decorator the scan traced to another framework's package, instead of classifying it at `medium`. **Behaviour change:** a class decorated `@Controller()` from `routing-controllers` is no longer a `framework:nestjs:controller`, nor is one decorated `@Injectable()` from `@angular/core` a provider. The same holds for every module, controller, provider, filter, route and handler decorator from `tsoa` or a package under `@angular/`, `@decorators/`, `@foal/`, `@inversifyjs/`, `@midwayjs/`, `@overnightjs/`, `@tsed/` or `@tsoa/`, whether it is imported by name, renamed, as a default import, through a namespace import or through a workspace barrel that re-exports it. A NestJS decorator on the same class or method still classifies. Any other decorator that may be NestJS's is graded `medium` as before. That covers one from another package outside the workspace, which may wrap NestJS's as `@nestia/core` does, one a barrel reaches only through `export *`, one from a workspace package imported by its name, and one behind a chain the scan could not follow.
  
  `@aburi/framework-nestjs` API: `resolveDecoratorName` returns `null` for a refused decorator, `ImportedBindings.namespaces` maps a receiver to every namespace edge that binds it, and an entry of `ImportedBindings.names` carries `provenance` in place of `source` and `fromNestjs`.
  
  `ImportEdge.origins` now holds a key only for a name whose chain ended at a package outside the workspace, one that is neither a workspace file nor a workspace package. The key is recorded even when that package is the edge's own specifier, so `import { Controller } from "routing-controllers"` maps `Controller` to `routing-controllers`. A workspace package's name, or a path under it, ends the chain with no key, where a barrel's re-export of it used to be recorded as an origin. So does a specifier that can name no package: a subpath import (`#decorators`), or a bundler alias spelled `@/` or `~/`. The scan reads the package names from `ScanInput.workspacePackages`, and a caller that leaves it out has every package imported by its name, with no `paths` key, recorded as outside the workspace. `ExtractionJob` carries the names to every extractor as `workspacePackageNames`. `aburi scan` now lists every workspace package there, not only those a Component holds. It reads each manifest no Component holds on its own, and reports one it cannot read as a scan incident.
- d332a2e: The IR records the grammar each language plugin parses with, in place of `pending@0.0.0`. A lang manifest declares it as `grammarRevision: "<grammar-package>@<MAJOR.MINOR.PATCH>"`, which the manifest schema, the registry and `scan()` hold to that form. A lang manifest that declares none is recorded as `<name>@<version>`, without build metadata. `@aburi/lang-typescript` declares `@vscode/tree-sitter-wasm@<version>`, the package its build copies the `.wasm` grammars from. `@aburi/types` exports `GRAMMAR_REVISION_PATTERN`. A lang manifest's `version` then stands for its grammar, which holds only while it changes with every grammar change, and `scan()` refuses a plugin whose fallback would be off the form. When `aburi diff --base <ir> --head <ir>` finds a plugin recording another grammar revision on each side, its plugin-set warning now adds that every Symbol parsed by that plugin can read as a syntax-only change under the other grammar.
  
  An IR saved by an earlier release records `pending@0.0.0`, so the first `--base <ir> --head <ir>` diff of it against a new one shows that warning. Rescan the stored side, such as a base IR a CI caches, to compare like with like.
- Updated dependencies: `@aburi/config@0.5.2`, `@aburi/core@0.9.0`, `@aburi/diff@0.9.0`, `@aburi/markdown-projection@0.7.0`, `@aburi/plugin-registry@0.8.0`, `@aburi/types@0.9.0`

## 0.8.0

### Minor Changes

- 68b9a7a: `aburi vocab list | effects | extkinds | plugins | who-owns <value>` lists the vocabulary a scan holds the configured plugins to: the core effect ids, and every effect id, extKind, framework name and derivedBy prefix the plugins and `frameworkHints` entries declare, each with the plugin that owns it; `plugins` and `who-owns` also name the config entry that loaded each plugin. It loads and registers the plugins as `aburi scan` does, but scans nothing and calls no plugin's `init`, so it needs no language plugin. `who-owns` answers for each vocabulary a value is in, as the registry resolves it during a scan, and exits 1 when nothing owns it; `--json` writes one JSON object keyed as a manifest's `provides` is. `runVocab` drives it programmatically, and `loadPlugins` now reports the config entry each plugin came from as `listedIn`.
  
  `@aburi/core` exports the core effect vocabulary with a description for each id as `CORE_EFFECTS`, its ids as the `CoreEffectId` union, and `isCoreEffectId` now narrows to it. `@aburi/plugin-registry` exports `isUnderPrefix`, the test a prefix declaration covers a value by, and refuses a manifest whose `version` is not a string, which used to register and print as `undefined`; `aburi scan` and `aburi vocab` exit 3 for it, naming the config entry.
- 7cc013b: Write to `.aburi/` by default instead of `out/`
  
  With neither `--output-dir` nor `output.dir` in the config, `aburi scan`, `aburi diff` and `aburi explain` now write their artefacts to `.aburi/`, and that is where `aburi explain` looks for an IR. `out/` is where tsc, Next.js, Electron Forge and VS Code extensions put build output, so Aburi's files landed beside theirs and went with a `clean` step.
  
  When a run creates `.aburi/` directly in the working directory, it writes a `.gitignore` into it that ignores everything there, so the run that creates it leaves `git status` clean with nothing added to your own `.gitignore`. What decides is the place, not the spelling: `--output-dir .aburi`, its absolute path, a path to it through a link and `output.dir: ".aburi"` get the same file. If that `.gitignore` cannot be written, the run fails and removes the directory it created, so the next run starts afresh. A `.aburi/` that was already there is left as it is, as is any other output directory, which may be one you commit.
  
  The GitHub Action's `output-dir` input now defaults to `.aburi` too, and the config schema's `output.dir` default reads `".aburi"`.
  
  To keep the old place, set `"output": { "dir": "out" }` in `aburi.json`, and `output-dir: out` on the action. A workflow that reads `out/diff.md` or uploads `out/` as an artifact has to read `.aburi/` instead, and `actions/upload-artifact` needs `include-hidden-files: true` to upload a dot-directory.
- ed8231e: Add `--quiet` to `aburi scan` and `aburi diff`, and `--filter` to `aburi diff`
  
  `aburi scan --quiet` prints the two census lines alone, and `aburi diff --quiet` the glyph line alone; stderr, the files written and the exit code are unchanged.
  
  `aburi diff --filter <statuses>` lists only the changes of the statuses named in `diff.md`, with a note under the Summary saying how many it left out. A Slice holding a kept change is drawn whole, and component changes, dependency changes and Not compared are listed in full, except a dependency change from test code whose caller the filter left out, which the note counts. `diff.json`, the glyph line and `--fail-on` still read every change, and when a tripped `--fail-on` clause counted changes the filter leaves out, stderr says how many and of which statuses. An empty value, an empty segment or a word that is no status exits 2. `runDiff` takes the filter as that string or as a list of statuses.
  
  `projectDiff` takes the filter as its `statuses` option, and `@aburi/types` exports every `SymbolChange` status as the frozen `SYMBOL_CHANGE_STATUSES`, with its type `SymbolChangeStatus` and the guard `isSymbolChangeStatus`.
- f74ae9d: An effect plugin can now decline a call it recognises but cannot classify: `classify()` may return `{ declined: reason }` (`EffectDecline`) instead of `null`. A declined call that no later plugin classifies stays in `calls[]`, and the IR names it in the new `stats.declinedCalls` — plugin, owning Symbol, target, line and reason — so a call left unclassified on purpose can be told from one no plugin recognised. An empty or non-string reason, or an answer carrying both `effectId` and `declined`, fails the run with `scan-plugin-misconfigured`, and the integrity check refuses a `stats.declinedCalls` entry whose call its Symbol does not carry.
  
  `@aburi/effects-trpc` declines the `query` terminal in a file that imports `@trpc/server` (`effects-plugin:trpc:server-file-query`), `@aburi/effects-prisma` declines `$queryRaw`, `$executeRaw` and the other raw-query methods (`effects-plugin:prisma:raw-query`), and `@aburi/effects-drizzle` declines `.execute(statement)` on a Drizzle client (`effects-plugin:drizzle:raw-sql`). `aburi explain` lists a Symbol's declines under `## Declined effects`.
- eefcfb3: `aburi scan` exits 3 before extraction, naming the config entry that loaded the plugin, for a language plugin whose manifest declares no `languageId`, one outside `[a-z][a-z0-9]*`, the reserved `slice`, or a token another configured plugin declared. A language plugin that sets `languageId` on the plugin object, and not in its manifest, has to move it there.
- 31efaf1: Extract files on a pool of parser worker threads, sized by `--concurrency`
  
  `aburi scan`, and the scans `aburi diff` and `aburi explain` run, now extract their files on worker threads: one fewer than the processors by default, fewer when the free memory cannot hold each worker's declared `wasmHeapPerWorkerMB`, none below 256 KiB of source for each worker, where starting one costs more than it saves, and never more than there are files. `--concurrency <n>` sets the count, and `--concurrency 1` keeps every file on the main thread. The two scans of `aburi diff` that run at once each have half the free memory, and by default half the processors. On four processors a scan of Aburi's own 878 files goes from 6.0 s to 3.9 s.
  
  The IR, the pages, the discovered-vocabulary record, the report, stdout, the exit code and stderr are byte for byte those of `--concurrency 1`, but for one `debug:` line naming the pool and the frames of a debug run's stack traces. A worker's stack is sized to the main thread's, and so now is that of the thread `aburi diff` scans its base on, which had four times the depth: only a file nested within 2% of the limit extracts on the main thread and not on another. An error from a worker, or from the base scan's thread in `aburi diff`, keeps the class name and code of each error it was caused by. Each file's log is said in file order, a scan that stops at a file stops there as one thread does, and the progress line counts each file as a worker finishes it.
  
  A worker that ends under a file — a plugin calling `process.exit()`, an error or any other value thrown from a timer, a worker out of memory, an answer the main thread cannot read — withdraws that file as a throw does (`extraction-failed`, code `extraction-thread-ended`) and the rest are extracted, whatever order the worker's error and its earlier answers arrive in; the third worker to end ends the run with exit 1, and so does a worker that cannot load the scan's plugins or cannot be started. Each names `--concurrency 1`, and so does a file whose extraction holds a value that cannot leave its worker, withdrawn as a throw is with the code `extraction-uncloneable`. Anything but a positive integer for `--concurrency`, or for `concurrency` passed to `runScan`, `runDiff` or `runExplain`, is refused at exit 2 before anything is read.
  
  An import resolver's log lines are now said once per scan: the same line twice, from one resolver or from the one each worker creates, is said once.
  
  `@aburi/core` exports what a pool is built from: `createFileExtractor`, which extracts any file of a scan by its index and answers with the file's outcome and what its extraction said, and `ScanInput.parsePool`, a `ParsePoolFactory` the scan hands its job to and folds the answers of in file order, extracting on its own thread when there is none or it answers `null`.
- 996ee31: Colour and a progress line on a terminal, `--no-color` and `--ci`
  
  On a terminal, stderr colours warnings yellow, errors and tripped gates red and the log dim, and draws a progress line naming the phase of each scan (`discovering files…`, `extracting 412/5002 files`, `resolving calls…`; `base: … · head: …` and then `comparing…` under `aburi diff`). The line is redrawn in place, every other stderr line is written above it, and it is erased before the results are printed, so the terminal is left with what a pipe gets. stdout is never coloured.
  
  Colour follows `--no-color`, then `FORCE_COLOR` (read as Node reads it: on for the empty value, `1`, `true`, `2` and `3`, off for any other), then `NO_COLOR`, then CI mode, then whether stderr is a terminal and `TERM` is not `dumb`. CI mode — `CI` set, or the new global `--ci` — draws no progress line, writes no colour unless `FORCE_COLOR` asks for it, and implies `aburi scan --no-timestamp`.
  
  At `--log-level debug`, an error that ends the run with exit 1 or 3 is followed by its stack trace and those of its causes. The run's log now reaches the stderr `runCli` is given, as every other stderr line does.
  
  For embedders: `runScan`'s `log` callback now receives each line's level as its second argument, `runDiff` and `runExplain` take `log` too, and all three take a `progress` callback; `LogWrite` and `DiffProgress` name their types. In the exported `AburiEnv`, `forceColor` is now `boolean | null` (`null` when `FORCE_COLOR` is not set), and `dumbTerminal` is a new field.
  
  `scan` in `@aburi/core` takes an `onProgress` callback, called with each `ScanProgress`: `discovering`, `extracting` with the files done and in all, then `resolving`.

### Patch Changes

- bcafe89: Brand `RelativePath`, so a path nothing checked cannot be written into the IR
  
  `RelativePath` — the type of `symbols[].source.file`, `components[].roots[]` and `workspace.managers[].roots[]` — is now a branded string like `SymbolId` and `ComponentId`: it still reads as a `string`, but a bare `string` no longer satisfies it. `SourceFile.path`, the path a language plugin is handed, carries the brand, so a plugin that writes `ctx.file.path` back as `source.file` needs no change. `toDocumentPath` from `@aburi/core` is the only other way to mint one, and now takes an optional subject to name the value in its refusal.
  
  A language plugin whose candidate carries a `source.file` the path grammar refuses — a backslash, a `..` segment, an absolute path — now withdraws that file, recorded under `extractionFailures` with code `non-posix-path` and a message naming the plugin, instead of failing the whole scan at the integrity check once every file was extracted. The file keeps its recoverable parse errors, as a file withdrawn for a duplicate Symbol id does.
  
  In `@aburi/core`, `DiscoveredFile.path` and `WorkspaceCandidate.relativeRoot` are `RelativePath`. In `@aburi/diff`, the lost-file and rename maps are keyed by `string`, as `stats.skippedFiles[].path` and `GitRenameMap` are.
- Updated dependencies: `@aburi/config@0.5.1`, `@aburi/core@0.8.0`, `@aburi/diff@0.8.0`, `@aburi/markdown-projection@0.6.0`, `@aburi/plugin-registry@0.7.0`, `@aburi/types@0.8.0`

## 0.7.0

### Minor Changes

- 0558bb0: `aburi diff --base <ir> --head <ir>` now warns when the two IRs were made with different plugins. Each IR records `generator.plugins[]`, and the two lists were never compared, so two IRs scanned with `effects-prisma` enabled on one side only diffed as a wave of `changed` Symbols whose `db.write` effects appeared or vanished, with nothing saying why. One stderr line now names every difference, ordered by plugin name — a plugin only one side loaded, with its version and type, and one both loaded under another type, version or grammar revision:
  
  ```
  ⚠ The base and head IRs were made with different plugins: effects-prisma 0.6.0 (effects) only in base; lang-typescript version 0.6.0 → 0.7.0. A Symbol whose effects, kind or role a plugin decides can be reported as changed for that alone. Rescan both sides with one plugin set, or diff the two revisions (`aburi diff <base>..<head>`), which scans both with the head's plugins.
  ```
  
  The line is a warning: the exit code and `diff.json` are those of the same run without it. `aburi diff <base>..<head>` never prints it, since both scans load the head's plugins.
- 4bf1c03: A detected component's `publicApi` entries are now written from the workspace root, like `roots[]` and every Symbol id. `"exports": { ".": "./src/index.ts" }` in `packages/a/package.json` now gives `packages/a/src/index.ts` rather than `src/index.ts`. A diff against an IR scanned before this release reports each such component's `publicApi` as changed. A package at the workspace root keeps its entries as they were.
  
  `aburi scan` now writes one line on stderr for each string `package.json` value that gives no entry: a directory, the package directory, an absolute path, a first segment that reads as a drive, a `..` segment, or a backslash. The line names the component, its manifest, the field and the value, in the order the manifest holds them. For example: `⚠ Component "demo": package.json#main is "./lib/", a directory rather than a file, so it gives no publicApi entry.` Only detected components get these lines; a component declared in `aburi.json`'s `components` has none. `aburi diff` writes the same lines for each of its scans, labelled with that scan (`⚠ base ref "main": Component …`).
  
  `detectComponents` now returns `{ components, ignoredPublicApi }` in place of the `Component[]` it returned before. `@aburi/core` exports the new `DetectComponentsResult`, `IgnoredPublicApi` and `IgnoredPublicApiReason` types. `ScanReport` gains the required `ignoredPublicApi`, so a caller that builds a `ScanReport` itself has to supply it.
- 3b3d306: Move the documentation site and the JSON Schemas to `aburi.dev`
  
  The four schemas now identify themselves as `https://aburi.dev/schema/...`, and that is the `$schema` an IR, a diff, an `aburi init` config and every bundled plugin manifest carries. The site, including the schemas under `/schema/`, is served from `https://aburi.dev`.
  
  Nothing written before has to change. Each schema's `$schema` now accepts the `aburi.kage1020.com` URL it carried until now beside the `aburi.dev` one, so an existing `aburi.json`, a plugin manifest naming the former host, and a committed IR all stay valid v1: `aburi diff` and `aburi explain` read such an IR, and a base and head that differ only in which host they name are diffed as one schema version. The former host keeps answering, so an editor resolving an old `$schema` line still finds the schema.
  
  `@aburi/types` exports the URLs Aburi writes — `IR_SCHEMA_URL`, `DIFF_SCHEMA_URL`, `CONFIG_SCHEMA_URL`, `PLUGIN_SCHEMA_URL` — and `isIRSchemaURL`, which accepts every `$schema` the IR schema does. The generated `$schema` types widen to the two values each schema accepts.
  
  An earlier `@aburi/cli` accepts only the former host, so it refuses everything this release writes: the `aburi.json` that `aburi init` writes (or one whose `$schema` line follows the docs) fails with `config-invalid` at exit 2, an IR from `aburi scan` is refused by `aburi diff <files>` and `aburi explain`, and a plugin from this release fails to load. Upgrade the CLI first — including a GitHub Action `version:` pinned to an earlier one — and then the configs and plugins.

### Patch Changes

- 91e25b7: The workspace root now honours a working tree whose repository is kept elsewhere. While `GIT_DIR` or `GIT_WORK_TREE` is set, the CLI asks git for the top of the working tree (`git rev-parse --show-toplevel`) and roots there: at the top `GIT_WORK_TREE` or `core.worktree` names, or, with neither set, at the directory it runs in, as git does, unless a `.git` lies above it. A bare repository, which has no working tree, leaves the walk as it was. `detectWorkspaceRoot` takes git's answer as the new `workTree` option (`GitWorkTree`: `{ top }` or `"start"`) and stops at that top the way it stops at a `.git`, meeting it as the ancestor of the start with the same real path. So `aburi diff <base>..<head>` on such a working tree, with a workspace marker above it, no longer roots the head above the base worktree and reports every Symbol as moved under the work tree's name.
- cdb5b31: `aburi diff <base>..<head>` now warns, for each side, about symbolic links that git checked out as plain files and that the scan then read as source. Discovery passes over a link, but git writes a link as a plain file holding its target while `core.symlinks` is false, and that is the usual setting on Windows. Changing the setting later leaves the files already checked out as they are. The check looks at what each checkout holds: the base worktree, and the head's working tree, which covers links the head adds and links checked out before the setting changed. It names only links that put a Symbol into that side's IR, so a link like `AGENTS.md -> CLAUDE.md`, or one to a directory, never triggers it. The warning also gives the remedy for that side. Previously the spec listed this check, but nothing ran it.
- 53fb422: A write that stdout or stderr refuses for any reason but a reader that left (a descriptor opened read-only, a full disk) no longer ends `aburi` at the write with Node's stack. The run finishes and cleans up, so `aburi diff` removes its base worktree and temporary directory, then exits 1 with one line on the other stream naming the stream and the error, such as `aburi: could not write to stderr: EBADF: bad file descriptor, write`.
- Updated dependencies: `@aburi/config@0.5.0`, `@aburi/core@0.7.0`, `@aburi/diff@0.7.0`, `@aburi/markdown-projection@0.5.1`, `@aburi/plugin-registry@0.6.0`, `@aburi/types@0.7.0`

## 0.6.0

### Minor Changes

- f2a6916: `aburi scan` now writes the edges between Components. Before this release, `dependencies[]` held only Symbol-to-Symbol `via: "call"` edges, so the Component dependencies graph in every `workspace.md` drew its nodes and no arrow, its fallback list read `_No Component edges recorded._`, and a diff never had a `Component-level added` or `Component-level removed` group.

  For each ordered pair of distinct Components where a file in the first imports a module of the second, the IR now carries one `{ from, to, via: "import", direction: "outbound", effect: null }`. In a pnpm workspace, `packages/web/src/app.ts` writing `import { format } from "@acme/shared"` gives `acme-web` → `acme-shared`:

  ```
  Fallback list:

  - `acme-web` → `acme-shared` (via `import`)
  ```

  Static imports, dynamic `import()`, re-exports, side-effect imports, `import x = require(…)` and type-only imports all count, and a bundler query such as `?raw` is dropped before the specifier is read. A relative specifier names the Component its joined path lies in, whether or not that path is a file the scan read; one that climbs exactly to the workspace root names the Component rooted at `.`. A bare specifier names a workspace package by its `package.json#name`, a subpath such as `@acme/shared/format` included. A package belongs to the Component that holds its `package.json`. A registry dependency, a Node built-in, a path alias, a CommonJS `require()` call, an import inside one Component, and the imports of a file the scan left out produce no edge. A package name the manifests of two Components declare names neither, and the scan warns once for each such name an import uses. A resolved call between Components adds no edge of its own: a call matched only by a globally unique name is not evidence of a dependency.

  Every IR of a workspace where one Component imports another changes, and so does its `workspace.md`. A diff against an IR scanned before this release reports every Component edge as `Component-level added`. No fingerprint moves.

  The scan now reads `package.json` at each workspace package root and each root a config's `components[]` declares, wherever a Component holds it; a root no Component holds is not read. A manifest it reads that cannot be read or parsed stops the scan with exit 2 (`Failed to resolve components: …`). Before this release a config that declared its Components never read those manifests, so the same tree scanned with exit 0. A malformed `package.json` at the workspace root still stops workspace detection first, with exit 1, as before.

  A diff now reads a Component edge one side lacks as `unknown` when that side skipped a file of the Component the edge leaves, since any of those files could have held the import, and lists every such file in `lostFiles`. Before, a `parse-timeout` on one file put a `Component-level removed` line in the report for a dependency that still existed.

  `@aburi/core`: `ScanInput` takes an optional `workspacePackages` (`{ name, root }[]`), which `readWorkspacePackages(workspaceRoot, roots)` reads; `NPM_MANIFEST` is exported beside it. A caller that passes none gets edges from relative imports alone. `@aburi/diff`: `DependencySideView` carries `componentLostFiles`, the skipped files of each Component, which `dependencySideView` fills in.

- 113622f: `aburi diff <base>..<head>` runs its two scans at the same time: the base on a worker thread, the
  head on the main thread. On a 4-CPU machine a diff of the last 50 commits of `nest` (1,828
  TypeScript files) took 4.4 s instead of 6.9 s, where one scan of the head takes 3.4 s, and peak RSS
  rose from 362 MiB to 498 MiB. stdout, stderr, the exit code and the report stay byte-identical to a
  run with one scan at a time. That includes which failure ends a run where a scan fails: the base
  scan's error still comes first, and the head's log and incidents still follow the base's. A plugin
  that ends the base's thread itself, by calling `process.exit()` or throwing from a timer, ends the
  run with exit 1 and a message naming the base ref.

  The new `--no-parallel-scans` option (`DiffOptions.parallelScans: false`) runs the base and then the
  head, as before, which uses less memory. Without it, both scans run together when
  `os.availableParallelism()` reports two or more CPUs; `--parallel-scans` runs them together on one.

- 1a56ce7: A top-level file or directory whose name opens with one ASCII letter and a colon (`a:notes.ts`, `d:data/x.ts`) no longer ends the scan. A Document path reads that opening as a Windows drive, on every platform, so such a name has no spelling in the IR, and discovery handed it to the path rule anyway: `aburi scan` stopped with `path "a:notes.ts" is absolute; only workspace-relative paths are allowed`, exit 1, and wrote no IR. The file is now reported the way a name holding a backslash is: it is left out of the IR and of `stats.totalFiles`, the rest of the workspace is scanned and the IR written, and the run names it on stderr and exits 3.

  ```
  ⚠ 3 file(s) were left out of the IR and out of its counts, under 2 top-level name(s) a Document path reads as a Windows drive: a path opening with one ASCII letter and ":" names a drive there, and a Document means the same on every platform, so no workspace-relative path can open that way. Rename each one below, or leave it out with ignore, which matches the name as printed.
      a:notes.ts
      d:data — a directory, and the 2 file(s) under it
  ```

  A colon anywhere else (`ab:notes.ts`, `src/x:y.ts`) is still an `unroutable` skip, as before. `ScanResult.unrepresentableFiles` (and `ScanReport.unrepresentableFiles`) can now hold `reason: "drive-shaped-name"`, with the top-level name in `unnameablePrefix`, beside `"unspellable-name"` and `"colliding-spelling"`; code that switches over that reason needs a case for it. `@aburi/core` exports `unnameableSite`, which says whether a path has no Document spelling, because of a backslash or a drive, and which prefix to rename. It no longer exports `backslashSite` or `BackslashSite`: `unnameableSite` answers the backslash case with the same prefix.

  A workspace package in such a directory, or in one whose name holds a backslash, no longer ends the scan either: `pnpm-workspace.yaml` `packages: ["*"]` beside an `a:pkg/package.json`, or an nx `a:pkg/project.json`, stopped every `aburi scan` and `aburi init` with `pnpm workspace root "a:pkg" is absolute; … A package outside the workspace root cannot be described by this IR`, even with `components` declared in the config. That package is now not a Component and not on `workspace.managers[].roots`, and the other packages are detected as before. Both commands name it on stderr, whether or not it holds a source file, and `aburi scan` exits 3 for it, so an `aburi diff` whose scan found one exits 3 too:

  ```
  ⚠ pnpm package "a:pkg" (pnpm-workspace.yaml) is not a component and not on workspace.managers[].roots, and none of its files can be scanned: "a:pkg" opens with one ASCII letter and ":", which a Document path reads as a Windows drive, so no IR can name it. Rename it.
  ```

  `aburi init` still writes the config and exits 0. Where that package was the only one, both commands follow the line with `No other workspace package was found, so the whole repository is described as one component.` `detectManagers` returns these packages as `unnameableRoots`, and `ScanReport` and `InitReport` carry them under the same name. A package under `..` is still refused as outside the workspace, whatever its name.

  `aburi explain d:data/x.ts` and `aburi explain ./a:notes.ts`, and `aburi explain a:notes.ts` when that file exists, now answer, as a path holding a backslash does, that no IR can name the file and why, with exit 3, instead of `No matches` with exit 1. A bare argument that names no file, such as `A::create`, is still matched against qualified names.

  Only a workspace holding such a name sees a difference, and it could not be scanned before, so there is no earlier IR of it to compare against. Every other IR is unchanged.

- 659f00c: `--fail-on removed` no longer trips on a removed duplicate of a head Symbol, and a tripped gate names the Symbols that tripped it. Deduplicating two identical helpers into one always left one of them `removed`, so the gate the docs recommend starting with failed every such refactor. `removed` now counts the removals whose `duplicateOf` is `null` or absent, and the new `removed:duplicate` counts the others: `--fail-on removed,removed:duplicate` trips on every removal, as `removed` did before. A threshold does not carry over: `removed:>N` counted every removal and now counts only those that are not duplicates, and no combination of clauses holds the two to one threshold. When the clauses hold `removed` and no `removed:duplicate`, `aburi diff` names on stderr the duplicates it did not count, so a gate kept across the upgrade does not narrow without a word.

  The stderr line a tripped clause prints is followed by the id of each Symbol it counted, indented, ten at most and then `… and N more`, so a red check says which removal it was. Every clause now counts `symbols[]` entries rather than the `summary` counters, so the count and the ids are one list.

  For library users: `FailOnToken` and `FailOnStatusToken` gain `removed:duplicate`, so an exhaustive `switch` over them needs the case. `runDiff`'s `triggered` and `evaluateFailOn`'s `firstTriggered` are a `TrippedClause`, whose `symbols` is required, so a caller that builds `{ clause, observed }` for `formatFailOnMessage` must add it. `evaluateClause` returns a `ClauseOutcome`, which carries the same `symbols`. `ClauseOutcome` and `TrippedClause` are new exports. `formatTriggered` takes a `TrippedClause` in place of a clause and a count, and `formatFailOnMessage` is now the same function under its earlier name.

- bb90fea: New package `@aburi/framework-trpc` classifies the server side of tRPC as Boundaries: the `initTRPC` instance (`framework:trpc:instance`), routers and merged routers (`framework:trpc:router`), `query` / `mutation` / `subscription` procedures (`framework:trpc:procedure`), base procedures such as `t.procedure.use(isAuthed)` (`framework:trpc:base-procedure`) and middleware (`framework:trpc:middleware`), each a `const` whose own declarator holds the shape. A procedure's resolver is a function, an async generator, a name for one, or a call that returns one, and the bare `t.procedure` is a base procedure only off a plain name in a file that imports `@trpc/server`. Confidence is `high` in a file that imports `@trpc/server` and `medium` elsewhere. `aburi init` now writes `framework-trpc` for a workspace that depends on `@trpc/server`, where it used to report the framework as unmapped. The `@aburi/effects-trpc` README names the new package as the one that covers server-side routers.

  `@aburi/core` exports `receiverChain`, the receiver walk `calleeName` names a call by, with each property and method on the way, and `writtenChildren`, a node's named children without comments. `@aburi/framework-express` reads its arguments through the latter.

- af663a2: `ABURI_LOG_LEVEL` now governs the scans `aburi diff` and `aburi explain` run, as it already governed `aburi scan`'s. Both commands built their scans without it, so those scans logged at `warn` whatever the variable said: `ABURI_LOG_LEVEL=error aburi diff main..HEAD` still printed a `warn: Skipped src/legacy.ts: parse reported a non-recoverable error at 12:4 — …` line from each side, and `ABURI_LOG_LEVEL=debug` reached neither command's per-file `debug:` lines. `runDiff` and `runExplain` take the level as `logLevel`, as `runScan` does.

  The level can also be set with `--log-level debug|info|warn|error`, on any command and before or after it, and the flag wins over the variable. A value other than those four exits 2, where the variable still ignores one. The default stays `warn`. Every command's `--help` lists the flag among its global options.

  The level decides only which `debug:`, `info:`, `warn:` and `error:` lines reach stderr. The `⚠` warnings, the IR, `diff.json` and `diff.md` are the same at every level, so nothing produced before this release compares differently with what is produced after.

  Minor rather than patch: the CLI gains a flag, and `DiffOptions` and `ExplainOptions` gain `logLevel`.

- f9d300c: LSP enrichment opens each file under the language id its extension names: `.tsx` as `typescriptreact`, `.jsx` as `javascriptreact`, `.js`, `.mjs` and `.cjs` as `javascript`, and `.ts`, `.mts` and `.cts` as `typescript` as before. All eight used to be opened as `typescript`, so the server read the JSX in a `.tsx`, `.jsx` or `.js` file as type assertions, and a `this.<method>()` call inside a JSX expression hovered as `any` and landed in `hintsRejected.ownerClassNotFound`. Such a call can now resolve like the same call outside JSX, provided the server answers for the document type it is now told. A file whose extension has no known id is still opened under its language's id, and each language and extension that has to be guessed this way is now reported once.

  A configuration that leaves the pass nothing to do is now reported instead of passing in silence: an `lsp.servers` key that names no loaded language plugin, such as `typescript` where the plugin id is `ts`, and a configuration in which no key matches at all, `"servers": {}` and `aburi scan --lsp` over a config with no `lsp` block included. `stats.lspEnrichment.enabled` now keeps its schema's promise: it is `false` when no language the scan found Symbols in has a server configured, and `aburi scan` says so. These lines arrive with the scan's other incidents, labelled with the side under `aburi diff`, rather than through the log. The docs and config schema now give `ts` as the key, and the `@aburi/types` patch carries the regenerated `lsp.servers` descriptions.

  `EnrichmentInput` takes the loaded plugins' language ids as a required `languageIds`, which `scan` fills in; a direct caller of `enrichWithLsp` passes them, or `null` to check no key. The lines come back as `EnrichmentResult.warnings` and `ScanResult.lspWarnings`, and as `ScanReport.lspWarnings` in the CLI. Minor for `@aburi/cli` rather than patch: `ScanReport` gains the required `lspWarnings`.

  Without `lsp.enabled`, which is off by default, or without an effect plugin, no fingerprint moves. With both, a caller in a `.tsx`, `.jsx`, `.js`, `.mjs` or `.cjs` file whose `this.*` call now resolves inherits that callee's effects, which moves its `logic` fingerprint, so an IR scanned before this release, compared with one scanned after, can report such a caller as changed. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed version and is unaffected.

- 61dd8a8: A `pluginOptions` key that names no loaded plugin is now reported instead of being ignored in silence. With `"languages": ["lang-typescript"]`, `"effects": ["effects-prisma"]` and options under the misspelled `"effects-prsima"`, or options for a plugin that `languages`, `frameworks` and `effects` do not enable, `aburi scan` used to exit 0 with nothing on stderr; it now warns once per such key, naming the plugins that did load:

  ```
  ⚠ pluginOptions["effects-prsima"] names no loaded plugin (loaded: lang-typescript, effects-prisma).
  ```

  A key matches a plugin by its manifest name, and a plugin loaded by package id or path matches only under its manifest name. The `hint-<name>` plugin a `frameworkHints` entry is loaded as counts as loaded, but Aburi builds it from the entry and it reads no options, so a key for it gets a line of its own:

  ```
  ⚠ pluginOptions["hint-acme"] names the plugin built from the frameworkHints entry "acme", which takes no options; write its rules in that entry.
  ```

  The lines follow the keys' config order. `aburi explain` says them when it rescans, and `aburi diff` says each once, without a side label, since both of its scans load the head's config and plugins. The warnings do not change the exit code.

  No plugin that ships with Aburi reads `pluginOptions`, and the documentation no longer shows options for `effects-prisma` and `framework-nestjs`: `treatExtendsAsTx` and `considerHttpExceptionAsThrow` never existed. The field is for third-party plugins, which read their own key from `ctx.config` in their extraction and classification hooks.

  Minor for `@aburi/cli` rather than patch: `ScanReport` gains the required `loadedPlugins` and `strayPluginOptions`, one `StrayPluginOptions` (`{ key, hintEntry }`, `hintEntry` null for a key that names no loaded plugin) per reported key. `ScanOptions.incidents` takes an optional `said` set that the scans of one command share, and the exported `reportScanIncidents` takes the same set as an optional fourth argument.

  Nothing is written to the IR or the diff, so no fingerprint moves: an IR scanned before this release compares with one scanned after exactly as before.

- d4fca12: Component detection now writes a `publicApi` entry only for a `package.json` value that names a file inside the package. `"main": "./"`, a legal npm value, and the folder-mapping form of `exports`, `"./": "./"`, used to give `publicApi: [""]`: `aburi scan` exited 0 having written an IR that fails its own schema. They now give no entry. Neither do `"."`, a directory value whose last segment is empty or `.` (`"./lib/"`, `"./lib/."`), an absolute path, one whose first segment reads as a Windows drive (`"a:index.js"`) or one with a `..` segment, which used to be written as `"."`, `"lib/"`, `"lib/."`, `"/dist/index.js"`, `"a:index.js"` or `"../shared/index.js"`. A value spelled with repeated or inner `.` segments or a doubled slash (`"././dist/index.js"`, `"dist//index.js"`) is written as the one path it names, `"dist/index.js"`, where it used to keep the extra `./` or slash. The integrity check now holds every `publicApi` entry to what the schema states for one, non-empty and free of backslashes, so a scan stops rather than write a Document that breaks it. A `publicApi` entry in `aburi.json` holding a backslash is refused with exit 2 naming the component; it used to be copied into an IR that failed its schema. `@aburi/core` exports `posixSpellingViolation`, the check `aburi scan` applies to such an entry.

  Only a package whose manifest spells one of those values sees a difference, and no Symbol does. A stored IR from before this release that holds an empty or backslashed `publicApi` entry is refused with exit 2 by `aburi diff` and `aburi explain`. One with any other affected value still reads, and compared with an IR scanned after this release reports that component's `publicApi` as changed. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with this release and is unaffected.

- ed3edd3: `aburi diff` kept only the last `--fail-on`, so `--fail-on changed --fail-on removed` gated on `removed` alone and exited 0 over a changed Symbol, without the gate line on stderr. Each occurrence now adds its clauses after the earlier ones', exactly as the comma form does: that run exits 3 with `--fail-on changed tripped (observed: 1 changed)`, as `--fail-on changed,removed` does. Each occurrence is read as a value of its own, so `--fail-on bogus --fail-on changed`, which used to gate on `changed` alone, exits 2 with `--fail-on value "bogus" is invalid: unknown token "bogus"`. `runDiff` takes a list of `--fail-on` values as well as one, and refuses an empty list as it refuses an empty value, with the same `FailOnParseError` before anything is written.

  Every other option that takes a value kept its last one too and dropped the earlier ones without a word: `--config`, `--output-dir`, `--format`, `--max-bytes`, `--base`, `--head`, `--ir` and the `--output` of `init` and `explain`. A second occurrence now exits 2 before anything is read or written, naming the option and both values: `--config is given more than once ("a.json", then "b.json"): pass one`. The new global `--log-level` takes one value the same way, whether both occurrences come before the command, after it, or one on each side. That holds when the second value is one the option refuses on its own, too: `--format json --format bogus` names the repeat, where it used to report only that `bogus` is invalid. `--ignore` still adds up, and a flag, which takes no value, or either half of a `--x` / `--no-x` pair, can still be repeated, the last one written applying. A CI script that repeats `--fail-on` now gates on every clause it names, and can turn red on a change the last clause alone let through; one that repeats any other option that takes a value exits 2 until it passes it once.

  An option that takes a path now exits 2 on an empty value, before anything is read or written: `error: option '--config <path>' argument '' is invalid. a path must not be empty`. `--config ""` used to fall back to `ABURI_CONFIG` or a discovered `aburi.json`, `--output-dir ""` wrote into the working directory, where `aburi diff` first removed any `diff.json`, `diff.md` and `diff.full.md` it found, and `aburi diff main..HEAD --head ""` ran as if `--head` were absent. `init --output ""`, `explain --ir ""`, `explain --output ""` and `diff --base ""` exited 2 already, with a message about a directory or a missing input instead. A script that builds a path option from a variable that can be empty exits 2 until it leaves the option out in that case. `aburi diff main..HEAD --head h.json` ran the ref diff and ignored `--head` whatever its value; it now exits 2 with `--head cannot be combined with a ref spec argument. Use one or the other.`, as `--base` beside a ref spec already did.

  Only argument handling changes. Nothing a scan or a diff writes is different, so an IR scanned before this release, compared with one scanned after, shows no change the release caused.

- 7830c96: The changes of test code are reported apart, and a gate can leave them out. A new config field, `testFiles`, names the files that hold test code: glob patterns in the syntax of `ignore`, defaulting to `**/*.test.*`, `**/*.spec.*`, `**/*.test-d.*`, `**/*.spec-d.*`, `**/__tests__/**`, `**/__mocks__/**`, `**/__fixtures__/**`, `**/test/**`, `**/tests/**` and `**/e2e/**`; a list given replaces the default one, and `[]` marks no file. As in `ignore`, a pattern that does not end in `*` names a directory as well, so `test` marks every file under the root's `test/`. A pattern that starts with `!` takes the files it names out of what the others mark, so `["**/test/**", "!src/test"]` leaves a production `src/test/` reviewed; a list of `!` patterns alone marks nothing. Those files are still scanned, so their calls stay in the dependency graph, and every Symbol of one carries `inTestFile: true` in the IR, an optional key no fingerprint reads.

  `diff.md` lists the changes of those Symbols by name, grouped like the sections of the report, in a folded `## 🧪 Test files` section at the end, and leaves them out of every section above it; the Summary line ends `· N in test files`. The call edges those Symbols gained or lost are listed in the same fold instead of `## 🔗 Dependency changes`. The Slice View leaves out a Slice made of test code alone, and a Slice that reaches beyond test code still draws its test members. A pair is placed by its head Symbol. On a pull request that only edits fixtures the report was a page of `➕ Added` entries for scratch variables; it is now the Summary line and one fold.

  `aburi diff --fail-on-scope non-test` makes every `--fail-on` clause count only the changes outside test files, and the tripped line says so: `--fail-on removed tripped (observed: 1 removed outside test files)`. The default, `all`, counts every change as before. The line naming the removed duplicates a `removed` clause did not count reads the same scope. The GitHub Action forwards a new `fail-on-scope` input. For library users, `evaluateClause` and `evaluateFailOn` take the scope as an optional third argument, `FailOnScope` is a new export, and `TrippedClause` carries a required `scope`, which `formatTriggered` reads.

  Compared with an IR scanned before this release, an IR scanned after it moves no Symbol, as no fingerprint reads the key. A removal is placed by its base Symbol, though, which the older IR does not mark, so a deleted fixture stays in `➖ Removed` and counts under `--fail-on-scope non-test`. `aburi diff <base>..<head>` scans both sides with this release, so neither happens there.

- 65c758f: A directory the scan cannot list now ends the run at exit 1 and names it, as a file the scan cannot open already did. The walk took a failed listing for an empty directory, so a permission, an exhausted descriptor table or failing storage removed every file under it from `symbols`, `stats.totalFiles` and `stats.skippedFiles` alike, and `aburi scan` exited 0: with `src/locked` unreadable beside `src/a.ts`, the IR held `src/a.ts` alone and nothing mentioned `src/locked/b.ts`. The same scan now stops with `Failed to resolve components: Directory "<workspace>/src/locked" could not be listed: EACCES: permission denied, scandir …. Exclude it in .gitignore, or let this process read it`, since the component census meets it first. A directory that is gone by the time it is listed is still passed over, and so is one that `.gitignore` excludes while `.gitignore` is honoured: git never lists it and none of its files can reach the IR, so a data directory a container owns does not stop a scan. With `respectGitignore` off its files are scanned, and failing to list it ends the run too.

  Component detection follows the same rule in its language census, in the nx detector's search for `project.json` and in the resolution of `pnpm-workspace.yaml` and `workspaces` patterns, where a directory that cannot be listed hides every package below it. That resolution follows links, as pnpm does, and a link it cannot resolve ends the run the same way, naming the link; one that dangles or loops is passed over. It never reads `.gitignore`, as pnpm and npm do not, so a git-ignored directory a pattern names ends the run when it cannot be listed. `aburi init` reports any of these at exit 1 rather than 2, after `Failed to detect components: `, since no edit to a config fixes it, and `aburi scan` reports them after `Failed to resolve components: ` whichever search meets them. `detectManagers` takes `{ respectGitignore }`.

  While `respectGitignore` holds, the nx detector no longer takes a `project.json` that `.gitignore` excludes for a project, as nx itself does not. An nx workspace holding one loses the Component rooted there and its entry in `managers[].roots`, and when it was the only project the workspace becomes one Component, as with no nx project. `aburi diff` against an IR scanned before this release reports that change; rescan the base.

  Otherwise a workspace whose directories can all be listed scans as before: `aburi diff` between an IR scanned before this release and one scanned after reports no change. An IR written before this release on a machine that could not list a directory lacks the Symbols under it, and `aburi diff` against it reports them as added; that machine's run now ends instead of writing it. Rescan the base where every directory can be listed rather than comparing against the stored IR.

### Patch Changes

- c6ce311: An effect classification that runs past `classifyTimeoutMs` is now kept rather than dropped. `classify()` is synchronous, so its answer has already been computed by the time the clock is read. Dropping it saved no time and made the IR depend on how busy the machine was: the first classification in a process, on a loaded runner, could lose a real `db.write`, and with it the `logic` of its Symbol and of every caller it propagates to. The call is now classified, or handed to the next plugin when the answer was `null`, exactly as a fast call would be. The overrun is still recorded in `stats.effectClassifyTimeouts`, and the scan's warning now reads `N effect classification(s) ran past the per-call budget; their results were kept.` An overrun now changes that record and nothing else in the IR.

  An IR whose stats list no overrun keeps every fingerprint. One that lists overruns gains the effect of each one no later plugin claimed, so those Symbols and their callers get a new `logic` value once. For a plugin that overran on every call, that means effects it never contributed before. An IR scanned before this release, compared with one scanned after, reports those Symbols as logic changes, and there is no `grammarRevision` counterpart for `logic` to warn you that a stored IR predates this release. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed version and is unaffected.

  A kept classification also meets the vocabulary check, which a dropped one skipped. With `strict` on (the default), an effects plugin that emits an effect id its manifest does not declare now fails the scan with `vocab-undeclared` even when that call overran, and with `strict: false` the id is listed in `aburi-vocab-discovered.json`. Before, a slow enough call let such a scan pass. Core effect ids such as `db.write` are exempt, so only plugins with their own vocabulary can meet this.

- b7a7148: Warnings and refusals no longer cite design-doc files: the call-resolution warning of `aburi diff`, the two strict-vocabulary messages of `aburi scan`, and the two refusals of `aburi explain --debug-resolution`, which now say the IR does not keep the per-call buckets.

  The README now says a CLI entry point should assign `process.exitCode`, as the `aburi` bin does, because `process.exit()` can truncate output still being written to a pipe.

- 963b505: `aburi` now exits with its command's own code when the reader of its stdout or stderr stops early. `aburi diff main..HEAD | head -1` used to exit 1 on a clean diff and on a tripped gate alike, with `Error: write EPIPE` on stderr: Node reports the closed pipe as an `error` event on the stream, and the bin had no listener for it. Under `set -o pipefail`, which GitHub Actions uses for `shell: bash`, that failed the step. The same pipe now exits 0 or 3, as without it; `aburi scan 2>&1 | head -1` exits 0 on a workspace with recoverable parse errors, and `aburi explain` listing candidates into a closed pipe exits 2 rather than the 1 that means "not found". A run whose stderr reader has left no longer dies at its next warning either: for `aburi diff` that was the base scan's incident report, and the run ended there with the base worktree and the temporary directory holding it left behind. Any other failure to write a stream, such as stdout redirected to a full disk, still ends the process at that write with exit 1 and Node's own report of the error, and runs no cleanup.

  `runScan` no longer swallows an exception thrown by its `incidents.warn` sink. The catch was meant for a closed pipe, which never arrives as a throw from a stream's `write()`; all it could still catch was a sink that throws or a fault in the report itself, and it hid both. `runScan` now rejects with that exception, unless the scan was already ending with an error of its own: that error still wins, and the sink's failure is logged.

- e4487a5: `aburi diff <base>..<head>` leaves submodules out of the file scans and refuses a sparse checkout

  Submodules are now left out of both file scans, with the warning `Submodules detected: <list>. Submodule-aware diff is not yet supported, so their files are left out of both file scans. Component detection still walks them, so a workspace package inside one can still be reported as a Component added or removed.` The base worktree has no submodules checked out while the head working tree does, so every Symbol of an unchanged submodule used to be reported as added, tripping `--fail-on added` on every pull request from a clone with initialised submodules.

  A sparse checkout (`core.sparseCheckout` set to `true`, `1`, `yes` or `on`) now stops the run with exit 1 and `Sparse-checkout detected. aburi diff requires full file tree. Disable with: git sparse-checkout disable`, as `cli-spec.md` §6.4.1 already required, instead of diffing a partial tree whose missing files read as removed.

- a090f5b: `aburi init --force` now says on stderr when it replaced an existing config (`⚠ Overwrote <path>; the config that was there is gone.`). It used to replace the file without a word, so a hand-written `components` or `ignore` list could vanish unnoticed.

  `aburi init --with-suggestions` names only the plugins the workspace has not installed. It used to suggest every plugin it mapped a detected language or framework to, installed or not. A plugin counts as installed when a `node_modules/@aburi/<name>` directory sits in the workspace root or above it, the directories an ESM import from there searches.

  The help text of `scan --no-timestamp` says what it drops, `discoveredAt` from `aburi-vocab-discovered.json`: the IR never carries a timestamp. The help of `init --respect-gitignore` / `--no-respect-gitignore` names the nx project search beside the language census.

- 8c2ad99: Interrupting `aburi diff` with Ctrl-C, a cancelled CI job or a closed terminal (`SIGINT`, `SIGTERM`, `SIGHUP`) now removes the base worktree and its temporary checkout before the process exits. It used to end without running that cleanup, so every interrupted run left a `(detached HEAD)` entry in `git worktree list` and a full checkout of the base revision under the temp directory. The run still ends on the signal rather than reporting success: on POSIX with the signal's own 128+N status, and on Windows with an exit code of that same 128+N. Collecting git renames now happens before the temporary directory is created, so a failure there no longer leaves that directory behind either.
- ad21560: A JSON file that opens with a UTF-8 byte order mark is now read as it would be without one. PowerShell 5's `Out-File` and `Set-Content` write that mark under `-Encoding utf8`, and Node's `require()`, npm and pnpm read past it, but Aburi handed it to the parser: a `package.json` that opened with one stopped `aburi scan` and `aburi init` with `Failed to parse JSON at <workspace>/package.json`, exit 1, and an `aburi.json` that did stopped `aburi scan` with `Failed to load Aburi config: Config at <path> is not valid JSONC: InvalidSymbol at offset 0 (len 1)`, exit 2. One leading mark is now read past by component detection in a package's `package.json` or `project.json`, and in the root `package.json`, whether detection or the workspace-root walk reads it (`pnpm-workspace.yaml`, `Cargo.toml` and `pyproject.toml` already were); by the config loader in `aburi.json` and `aburi.jsonc`, which reports a repeated key at the column the editor shows; by `parsePluginManifest` and `loadPluginManifest`; and by `aburi diff --base/--head` and `aburi explain --ir` in an IR file. A second mark, or one anywhere but the start, is refused with the same error code as before. A `package.json` or `project.json` detection cannot parse is now reported with the parser's own detail after the path, or, when the file opens with more than one mark, with `it opens with more than one byte order mark (U+FEFF), and only one is read past`, which an editor that hides the marks gives no other way to find. `@aburi/core` exports the `stripUtf8Bom` it reads them with, which is why it is `minor`, and `@aburi/framework-next` now finds a module's `"use client"` through it, with no change in what it finds.

  A repository with such a manifest could not be scanned before, so no stored IR of it changes. The one layout whose output moves is a tree with no `.git` below a `package.json` that declares `workspaces` and opens with a byte order mark: the root walk passed over that manifest, so the workspace root was the inner directory, and it is now the outer one, as it is without the mark. Every Symbol id and component root there gains the path between the two, so an IR scanned before this release, compared with one scanned after, reports those Symbols under new ids. That earlier root was wrong rather than previously correct output, so the other packages stay `patch`, as for the line-terminator fix. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with this release and is unaffected.

- 6afef8b: A fault in the plugin set now exits 3 whichever error class carries it, and a refused plugin manifest names the `aburi.json` entry that loaded it.

  `aburi scan`, `aburi diff` and `aburi explain` exited 3 for an undeclared value only when the core's own vocabulary check found it. A plugin that refused a value through the registry it is handed (`ctx.registry.assertEffectDeclared` or `assertExtKindDeclared`) raised the registry's error under the same `vocab-undeclared` code, and the run exited 1, the code for a failure of the machine. So did the other two faults the core lets end the run, an effect plugin returning a Promise from `classify` and a language plugin stamping Symbol ids with no valid language prefix. All three now exit 3, recognised by code as the core recognises them; the registry's refusal does so under `--discover` too, since the registry does not read `strict`. `@aburi/core` exports the predicate it uses for this, `isPluginSetFault`, and `describeThrown`, which the CLI now prints the fault with: a plugin that throws a plain object carrying one of those codes is reported by what the object holds, not as `[object Object]`.

  A manifest the registry refuses at load already exited 3, with the registry's message alone, which names plugins by manifest name: `extKind prefix "framework:acme" is already declared by plugin "framework-one".` It now leads with the config entry, `Plugin "./plugins/framework-two.mjs" cannot be registered: …`, which also says which plugin is meant when the registry's message names none (a manifest value JSON cannot carry) or names the colliding manifest only (two entries loading plugins under one name).

  Nothing changes in an IR or a report: these runs write neither.

- cf6aeb1: `aburi diff` now removes the `diff.json` and `diff.md` an earlier run left in the output directory before it compares anything, as it already did `diff.full.md`. A run that stops first — a plugin that fails to load, a strict scan's undeclared value — leaves no report behind, instead of one describing some other diff.

  The GitHub Action sets `diff-json-path` and `diff-md-path` only for a file this run wrote, and as absolute paths. The comment step used to run on every exit 3, including a plugin error's, and then failed on a missing `diff.md` or posted the one an earlier run left; it also prefixed the path with `working-directory`, so an absolute `output-dir` failed the upsert with ENOENT on a diff that had succeeded. An empty `output-dir` is now refused with exit 2, since the CLI would read it as the directory it runs in.

- 6068bca: `aburi scan` now removes what an earlier run left in the output directory and this run does not write. A Component renamed or removed since loses its `components/<id>.md`; the old page used to stay beside the current ones, so anything reading `components/*.md` read a Component the IR no longer held. `--format json` (or `--no-md`) removes `workspace.md` and the component pages, and `--format md` (or `--no-json`) removes `aburi.ir.json`, which `aburi explain --no-rescan` used to answer from, finding a Symbol under the name it had before a rename. `aburi.ir.json` and `workspace.md` are recognised by name alone, so a file of your own under either name goes too. In `components/` only Aburi's pages go: a page is a file named after a Component id whose first line is its `# Component: <id>` heading, so a README, notes or a subdirectory there stays.

  Every removal comes after the run's last write, so a scan that stops before it has written everything removes nothing, and a `--format md` run that cannot write `workspace.md` keeps the earlier `aburi.ir.json`. A removal that fails ends the run with the files before it already removed; the next scan that completes removes the rest. A path that cannot be removed, a `components/` that cannot be listed and a page whose first line cannot be read are refused like a path that cannot be written, and the message names the step: `aburi scan could not list the components directory at …`, `could not read the Markdown for component "beta" at …`. A directory standing where an earlier run's file would be is described that way, by `aburi diff` too, rather than as one standing where the file would go. Only `aburi scan` removes anything: the scan `aburi explain` runs when it finds no IR, and `runScan` called with another `command`, remove nothing. `--log-level info` prints an `info: Removed <artefact> at <path>` line for each file removed, the discovered-vocabulary record a strict scan removes included.

  `@aburi/markdown-projection` exports `componentHeading`, the line a component page opens with.

  The IR and the pages are unchanged, so an IR scanned before this release, compared with one scanned after, reports nothing it did not before.

- dd28468: `buildDiff` takes an optional `logger`, and `matchStageNameSignature` takes one as an optional third argument. Given one, the name-and-signature stage of the matcher writes a `debug` line for each Symbol it will not compare by name, because its name says too little to pair on or it has no signature. Once it has chosen its pairings, it also writes one for each pair whose base and head both stay unpaired, that cleared its threshold, and whose owners do not correspond. A Symbol line stands for one `added`, `removed` or `unknown` entry, and a pair line for two Symbols the report lists separately, where the report itself gives no reason. The diff result is the same with and without a logger. `aburi diff` passes one at `--log-level debug` or `ABURI_LOG_LEVEL=debug`, which prints the lines on stderr, and the `--log-level` help now says so.
- 47f8ef9: A file git renamed between the revisions and skipped by one scan now leaves its Symbols `unknown` instead of confidently `removed` or `added`. The skip was looked up only under the leftover's own path, while the other scan had recorded the file under its other name, so `src/big.ts → src/billing.ts` with `src/billing.ts` over the size cap at head reported every Symbol of `src/big.ts` as removed and tripped `--fail-on removed`.

  - Such an entry carries the new optional `SymbolUnknown.lostPath` (`aburi.diff.v1`), the path the skipping scan recorded. `diff.md` names that path as this file's head (or base) name, where it used to name the other revision's path as the one skipped.
  - Dependency edges get the same lookup, and their `lostFiles[].path` is the path the skipping scan recorded, not the holder's.
  - A renamed file both scans skipped appears in `notCompared[]` under the head path, with the base path in the new optional `NotComparedFile.basePath`. `diff.md` and the stderr line name it as `base → head`.
  - `diffDependencies` now requires `renames`. `RenameDirections` and `renameDirections` are exported to build it, and a caller with no rename information passes `renameDirections(null)`.

- Updated dependencies [19ead65]
- Updated dependencies [af4b970]
- Updated dependencies [c6ce311]
- Updated dependencies [b7a7148]
- Updated dependencies [f2a6916]
- Updated dependencies [50ea5bb]
- Updated dependencies [90fa1cb]
- Updated dependencies [b7a7148]
- Updated dependencies [9c21737]
- Updated dependencies [dde9172]
- Updated dependencies [7d4dbf9]
- Updated dependencies [3b52db9]
- Updated dependencies [b4e6a5f]
- Updated dependencies [b4e6a5f]
- Updated dependencies [dfffac9]
- Updated dependencies [ad04fff]
- Updated dependencies [13f8ba9]
- Updated dependencies [1a56ce7]
- Updated dependencies [b7a7148]
- Updated dependencies [38317cb]
- Updated dependencies [107c1c6]
- Updated dependencies [b2155c1]
- Updated dependencies [b2155c1]
- Updated dependencies [b4e6a5f]
- Updated dependencies [bb90fea]
- Updated dependencies [f32e45b]
- Updated dependencies [b4e6a5f]
- Updated dependencies [b7a7148]
- Updated dependencies [80be216]
- Updated dependencies [50c0bd2]
- Updated dependencies [a6cd1ac]
- Updated dependencies [f9d300c]
- Updated dependencies [1a41bef]
- Updated dependencies [6be7d2e]
- Updated dependencies [ad21560]
- Updated dependencies [b7a7148]
- Updated dependencies [3499bce]
- Updated dependencies [18d4a87]
- Updated dependencies [517eb21]
- Updated dependencies [a143dc9]
- Updated dependencies [b4e6a5f]
- Updated dependencies [b4e6a5f]
- Updated dependencies [36fd72f]
- Updated dependencies [6afef8b]
- Updated dependencies [eb4ab00]
- Updated dependencies [d4fca12]
- Updated dependencies [a090f5b]
- Updated dependencies [635be83]
- Updated dependencies [659f00c]
- Updated dependencies [3b60893]
- Updated dependencies [659f00c]
- Updated dependencies [7494e52]
- Updated dependencies [7830c96]
- Updated dependencies [463d616]
- Updated dependencies [6068bca]
- Updated dependencies [1739845]
- Updated dependencies [ad101d5]
- Updated dependencies [b4e6a5f]
- Updated dependencies [dd28468]
- Updated dependencies [7830c96]
- Updated dependencies [47f8ef9]
- Updated dependencies [65c758f]
- Updated dependencies [b4e6a5f]
  - @aburi/core@0.6.0
  - @aburi/types@0.6.0
  - @aburi/config@0.4.1
  - @aburi/diff@0.6.0
  - @aburi/markdown-projection@0.5.0
  - @aburi/plugin-registry@0.5.1

## 0.5.0

### Minor Changes

- aedc9fd: A config that names a language or framework id where a plugin belongs (`"languages": ["ts"]`) now stops with exit 2 before any plugin loads, naming the plugin to write (`lang-typescript`), instead of failing the import with exit 3. A `components[].frameworks` value that is a plugin's name (`framework-nestjs`) is kept but reported on stderr with the framework id that plugin provides, or with the advice to remove it when the plugin provides none. A value in neither set (a framework id no plugin provides, or a typo) still passes unchecked, since the detector records framework ids no plugin provides. The v1 schema patterns are unchanged; tightening them is deferred to v2 (`config.md` §14.1). The `@aburi/types` patch carries the regenerated `PluginRef`, `components[].frameworks` and `Component.frameworks` descriptions.
- bc816a6: Say which command and which output failed to write, and why a ref did not resolve

  Two gaps in error surfacing, both in `aburi diff` and one shared with `aburi scan`.

  **Output writes.** Config and IR reads were wrapped, but the write path was not: `aburi scan
--output-dir notadir` where `notadir` is a file answered `EEXIST: file already exists, mkdir
'…/notadir'` at exit 1, and a read-only output directory answered a bare `EPERM … open
'…/workspace.md'`. Nothing said which command was running or which of its outputs did not land.
  Every artefact `init`, `scan`, `diff` and `explain` write — the output directory, the IR, the
  workspace and per-component Markdown, the diff JSON and Markdown, the config, the explain
  Markdown — now goes through one path that reports `aburi <command> could not write <artefact> to
<path>: …`, and the command named is the one the reader typed: the two scans `aburi diff` runs
  report as `aburi diff`, and the rescan `aburi explain` runs as `aburi explain`. The exit code
  follows who has to act: a path that cannot hold the output (a file where the directory would go,
  a directory where the file would go) is exit 2 with the flag to point elsewhere named —
  `--output-dir` or the config's `output.dir` for the two directory-writing commands, `--output` for
  the other two — and the errno kept after the sentence; a permission, a read-only mount or a full
  disk stays exit 1, now with the command and artefact in front of Node's message rather than
  instead of it. `aburi init` and `aburi explain` previously rethrew that second kind raw; they now
  report it the same way. Both directory-writing commands create the directory before they scan or
  compare, so an unusable destination is refused before anything is computed for it. A refusal by
  the serializer itself (a document with two keys differing only in Unicode composition) is still
  exit 2 and now says `serialize` rather than `write`, since the disk was never asked — for the
  diff JSON as well, which previously escaped as a bare exception at exit 1.

  **Ref resolution.** `aburi diff main..HEAD` in a directory that is not a git repository, and
  `HEAD~1..HEAD` in a repository with no commits, both answered `Base ref 'main' could not be
resolved. If this is a CI shallow clone, run: git fetch --deepen=50 origin main` — advice that
  cannot help either — at exit 1, which `cli-spec.md` reserves for the machine's failures. Git's own
  stderr does not distinguish the cases (`Needed a single revision` for both a mistyped ref and an
  empty repository), so once a ref fails the command asks git two more questions and says which it
  was: `<cwd> is not inside a git repository` (with `--base/--head` as the way to compare without
  one), `the repository at <cwd> has no commits yet`, or `no such revision in this repository.
Check the spelling, or fetch the branch first`. All three are exit 2: what was typed, or where it
  was typed, is the reader's to fix. Every message ends with what git itself reported. The
  `--deepen` advice is gone rather than kept for shallow clones, because the shallow check that
  follows refuses the clone it would produce.

  Only an answer becomes a diagnosis. A question git refuses — dubious ownership of the repository
  is the everyday case — ends the run at exit 1 with git's own report, which carries the
  `safe.directory` remedy that no guess of ours could; "not inside a git repository" is claimed only
  when nothing git would open stands at the directory or above it. The probes run only after a ref
  has failed, so a run whose refs resolve makes no extra git calls. A missing `git` executable is
  still exit 1 with its own message.

  Minor rather than patch: a documented exit code moves from 1 to 2 for a ref that does not
  resolve, and `ScanOptions` gains `command`.

- 56b6538: Make the recoverable-parse-error warning worth reading: stop counting the tsx grammar's `&`, and name the files

  Two halves of one complaint. The warning that says a scan read files it could not fully parse
  reported a bare count, and on a React codebase most of that count was the grammar rather than the
  workspace.

  **The grammar's `&`.** `@vscode/tree-sitter-wasm`'s tsx grammar reads `&` inside JSX as the
  opening of an HTML character reference and raises an ERROR when no `;` closes it. So
  `<CardTitle>Subscription & Billing</CardTitle>` and `href="/x?utm_source=a&utm_medium=b"` —
  ordinary prose and a tracking URL — were parse errors, while `&amp;`, `&nbsp;`, an attribute whose
  `&` stands alone and `{"a & b"}` were not. Measured on `shadcn-ui`, 110 of 3,912 `.tsx` files
  carried a recoverable parse error and every one of them was this. No published grammar has fixed
  it as of 2026-09, and the dependency is a `^0.3.1` range, so a fix would arrive on its own if one
  ever shipped.

  Nothing was lost by it and nothing is lost by dropping it: the same component written with `&` and
  with `&amp;` extracts the same Symbols, the same signature and the same `calls[]`, including a call
  written below the ampersand. What it cost was the signal — a warning that fires on 3% of files as a
  matter of course stops being read — so `collectParseErrors` no longer reports that one shape
  (`lang-plugin.md` LP27a).

  The shape is narrow so a file that really was truncated is not dropped with it. The run the grammar
  could not place has to open with an ampersand-led token, sit among a JSX element's children or
  inside a JSX attribute's string value, and — among children — hold none of `{`, `}`, `<`, `>`,
  which JSX text cannot contain. That last rule matters because tree-sitter merges an adjacent
  unparseable stretch into one ERROR node: without it, an `&` earlier in the same children swallowed
  everything after it, and `<div>a & } b</div>` went quiet. The four characters are ordinary inside
  an attribute's string, so the rule does not reach there.

  A truncation whose ERROR sits outside both positions still reports, including in a file that
  carries one of each: `export const U = () => <div><p>a & b</p>` reports the unterminated `<div>`
  and nothing else.

  **The files behind the count.** `⚠ N file(s) had recoverable parse errors.` was the whole warning,
  and mostly these files are in the IR, so `stats.skippedFiles[]` does not hold them and no per-file
  log line is written for them either — there was nowhere to look up which files they were. `aburi
scan` now lists them under that line, each with the first error reported for it and a count when
  there was more than one.

  The listing is **uncapped**, unlike the skip census below it, and sits up with the other sections
  whose entries exist nowhere else. Capping the only account of something is the loss rather than
  the shape of it. `aburi diff` is unchanged here on purpose: it runs both scans, each report names
  its own files with the side in the header, so the diff-level line stays a count and a consequence
  rather than a third printing of every doubtful path.

  Minor for `@aburi/cli` rather than patch: `ScanReport` gains a required `parseErrorFiles`.
  `parseErrorCount` is kept, set from that list's length where the report is built.

- a17994c: A capped diff report lists a section's names before it drops the section

  `projectDiff`'s `maxBytes` used to drop whole sections from the bottom, so the largest pull
  requests got the emptiest reports: #290's kept only API changes and named none of its 302 removed
  symbols. Sections are now kept most important first at their smallest — a section whose entries
  are whole Symbols as one `name` _(kind)_ — `file:line` row per Symbol — and one is dropped only
  when it cannot fit even beside every more important one cut that far; the lists then get their
  full entries back from the top as the budget allows. A section too large to fit even as names no
  longer takes the smaller ones below it with it. The note tells the short sections apart from the
  omitted ones, and says a budget was missed even when there was no section to drop.

  `projectDiff` takes a `fullReportLocation` option naming where the uncapped report is; a line
  break in it throws `RangeError`, and `maxBytes` is now checked before anything is rendered.
  `aburi diff --max-bytes` writes that report as `diff.full.md`, before `diff.md`, whenever the cap
  changed anything, and every other run — whatever its `--format` — removes one an earlier run left.
  A path there that cannot be removed fails like one that cannot be written, with the artefact
  named. `runDiff`'s report gains `diffFullMdPath`.

- fd0aced: A config key named twice, contradictory `scan` format flags, and an empty `--fail-on` clause are refused

  Existing configs and CI arguments that relied on any of these now exit 2. Each was settled rather
  than reported. `{ "ignore": ["a/**"], "ignore": ["b/**"] }` kept the second list and dropped
  `a/**`; it is now `config-invalid`, naming the key, the object and the line of the second, and so
  is a `__proto__` key, which the schema could not see. `aburi scan --no-md --no-json` wrote the IR
  anyway, and `--format md --no-md` wrote JSON. A combination that drops everything, or drops an
  output `--format` includes, now exits 2 and writes nothing. `--fail-on 'added,'` and
  `'added,,removed'` skipped the empty clause; they now exit 2 like an empty value does. A
  `--fail-on` error names the whole value as typed and which clause failed.

- 82b66e5: Render the report to the size a comment can hold, instead of learning it from a 422

  `projectDiff` emitted whatever the diff was worth, and the document it produces exists to be
  posted as a pull request comment — where GitHub's limit is 65536 bytes, enforced by rejecting
  the whole body with a 422 and posting nothing. A minimal symbol renders at roughly 210 bytes, so
  a branch adding about 310 symbols crossed it. The run that lost its report was the large refactor,
  which is the one the report was for, and the failure named a status code rather than a size.

  `projectDiff(diff, { maxBytes })` caps the document. It is met section by section, never by
  cutting the string: the sections are `<details>` blocks and fenced code, and a cut inside either
  renders as an unclosed element swallowing the rest — a report that looks broken rather than
  shortened, and says nothing about what is missing. Sections give way in ascending order of
  importance, which is the emission order read from the bottom (Syntax-only, then Dropped changes,
  then Dependency changes, …), so an API change is never lost while an implementation refactor
  stays; a section of whole symbols is cut to its names and locations before it goes. The title and
  the Summary line are never dropped. A capped document says so directly under the Summary, naming
  the sections in the order the reader looked for them:

  ```md
  > ⚠ **2 sections were omitted** to keep this report within 65507 bytes: 💧 Dropped changes, 🎨 Syntax-only changes. The full report is the same diff rendered without a size cap.
  ```

  One budget cannot be met — smaller than the title, the Summary line and that note together — and
  the document that comes back over it says so in as many words rather than claiming a size it does
  not have. `aburi diff` warns on stderr in the same case, and again when `--format json` leaves the
  flag nothing to cap.

  `aburi diff --max-bytes <n>` is the CLI spelling, and it caps `diff.md` alone — `diff.json` is
  unabridged, so nothing is lost from the artefact a tool reads.

  The action passes `--max-bytes 65507` by default: the 65536-byte ceiling less the 29-byte marker
  line the upsert prepends, kept in step with `ABURI_COMMENT_MARKER` by a test rather than spelled
  twice. The decision is `scripts/resolve-max-bytes.mjs`, a committed script beside the CLI resolver
  and for the same reason — a `run:` block is never executed by a test, so a guard dropped from one
  leaves CI green and breaks every run. Four things it settles. The cap applies under
  `comment: false` as well, because that is the mode a fork's pull request runs in, where the
  Markdown travels as an artefact for the `workflow_run` companion to post; a cap keyed on `comment`
  would simply move the 422 onto the one pull request whose author cannot see the companion's log.
  The flag is probed for with `aburi diff --help` rather than assumed, because `version` pins the CLI
  while the action is referenced by ref: against an older CLI it warns — naming both upgrade routes,
  since `version` means nothing under `cli: workspace` — and renders uncapped, which is what that CLI
  did anyway. A probe that could not run at all is reported as itself rather than as a missing flag,
  because a registry outage read as "this CLI has no `--max-bytes`" is a green job publishing an
  oversized artefact with a log that explains it wrongly. And `format: json` caps nothing, since that
  run writes no `diff.md`.

  Both ends of the upsert now measure before they write — `scripts/upsert-comment.mjs` exits 2 with a
  one-line annotation, `upsertPullRequestComment` throws — and say which file is how large and which
  flag renders a smaller one. Neither can re-render a finished document, but neither relays a 422
  that never mentions size. `GITHUB_COMMENT_MAX_BYTES` and `ABURI_COMMENT_BODY_MAX_BYTES` are
  exported for callers posting Aburi reports themselves.

  A section is the smallest unit the cap drops, so a branch that adds two thousand symbols gets
  their names rather than their first few hundred entries, or the note alone when even the names do
  not fit. The full report is in `diff.json`, and `aburi diff` writes the uncapped Markdown as
  `diff.full.md` beside the capped one.

  **Compatibility.** `projectDiff` takes the budget as a second argument and is unchanged without
  one; every existing caller keeps the whole document. A workflow using the action does get a capped
  `diff.md` where it previously got an uncapped one — that is the fix — and `max-bytes: 0` restores
  the old behaviour for a run that wants the file whole.

- 8402798: `strict` now does what the config documents (#128)

  `config.strict` was accepted and never read, and `aburi scan` had no `--strict` flag, so a
  plugin could emit an effect id or extKind its manifest never declared and nothing noticed.
  Now:

  - Every effect id and extKind a plugin emits is checked against that plugin's own manifest.
    Core effect ids pass whoever emits them.
  - Strict (the default), the run stops at the first undeclared value with exit 3, naming the
    plugin, the value and the file.
  - With strict off (`"strict": false`, `--no-strict` or `--discover`), the scan keeps the value
    and writes every one to `aburi-vocab-discovered.json` in the output directory. `aburi diff`
    lists them on each scan's incident report instead.
  - `aburi scan` gains `--strict`, `--no-strict` and `--discover`; `--strict --discover` exits 2.
  - A strict `aburi scan` that completes removes an `aburi-vocab-discovered.json` an earlier run
    left.
  - `ScanResult.undeclaredVocab` and `ScanReport.undeclaredVocab` carry what a non-strict run
    found, and `isStrict(config)` says which a config asks for.
  - Breaking for a direct caller of `runFilePipeline`: it now requires a `vocab` check
    (`new VocabCheck(registry, isStrict(config))`), which raises in a strict run and holds what a
    non-strict one found in `vocab.occurrences`. `VocabCheck` decides through the registry's
    `assertEffectDeclared` / `assertExtKindDeclared`.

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

- 3ff666a: `aburi diff` run from a commit hook no longer changes the commit being made

  Inside a commit hook git exports `GIT_INDEX_FILE`, and `aburi diff <base>..<head>` passed it to
  `git worktree add`, which then checked the base revision out into that index. Where the path is
  absolute, the commit silently recorded the base revision's tree instead of the staged change:
  `git commit -a` and `git commit <paths>` export one in the main worktree, and every commit,
  plain `git commit` included, exports one in a linked worktree. From a plain `git commit` in the
  main worktree the worktree step failed and the hook exited 1. The git commands `aburi diff` runs
  no longer inherit `GIT_INDEX_FILE` or `GIT_PREFIX`; `GIT_DIR`, `GIT_WORK_TREE` and the caller's
  `-c` settings are still passed on.

- d6de3b0: Let a duplicate Symbol id cost its file, the way every other plugin fault does

  `lang-plugin.md` §7.2 has said since before there was a `try` in the scan that one file's bug
  does not halt IR generation: a qualified name the grammar refuses costs its file and is named in
  `skipped`. Invariant #1 was the exception. `assertIRIntegrity` runs once, over the assembled
  document, outside the per-file boundary — so two Symbols under one id were found after every file
  had already been extracted, and the run threw and produced no document at all. A workspace of
  healthy files yielded nothing because one file confused one plugin: no artifact on disk rather
  than a thinner IR.

  The check now runs per file, in `scan()`'s `extracted` branch, ahead of every accumulator — so a
  refusal leaves nothing half-written, the same property the exception boundary beside it gets from
  `runFilePipeline` returning its result at once. The offending file is withdrawn on the existing
  terms: `ScanResult.skipped` with `reason: "extraction-failed"`, a `ScanResult.extractionFailures`
  entry carrying the new `duplicate-symbol-id` code, a warning naming the file, and exit `3`, so a
  run that hit this is still not green. Every other file reaches the document.

  Two shapes are answered, both read off the file being extracted so that the message names the
  plugin that is actually wrong. Two of one file's own Symbols under one id is the shape that
  happens, because an id carries the file it came from, and the message names the id and both
  declarations' lines — the id names the qualified name they share and nothing else tells them
  apart. An id whose path is not this file's is the other, which `lang-plugin.md` §4.3 now states
  outright as a rule; the file that _wrote_ the id is the one withdrawn, whichever of the two
  discovery reached first, since withdrawing the file the id merely names would take a healthy file
  for another's fault. Answering both here is what leaves the document-wide check as a backstop
  rather than the first line of defence.

  Which of two Symbols to keep is not the core's to decide — they are the plugin's output and it
  reported nothing that separates them — so the file goes whole rather than one of the pair being
  picked silently.

  `@aburi/cli` only follows the wording: the `extraction-failed` skip-reason advice now says "a
  plugin threw while extracting, or its Symbols could not enter the Document", since a throw is no
  longer the only way into that group.

- 83fd2fc: `aburi scan` no longer crashes on a large component. The component page appended its whole Symbols section, and its boundary effect surface, with one `push(...lines)` call, and V8 overflows the stack past roughly 120,000 arguments, so a page longer than that ended the scan with `Maximum call stack size exceeded` and exit 1. A Symbol with a few rules renders about 11 lines, so 11,000 of them were enough: a 1,500-file repository with no workspaces, so every Symbol lands in one component, reached it. The list of skipped files, the components table and the component dependency list on `workspace.md`, and a Slice's members on `diff.md`, were appended the same way. All six now append line by line.

  `aburi scan` also writes `aburi.ir.json` before the Markdown pages, so a page that fails to render no longer costs the IR that every page is derived from, and an IR the serializer refuses leaves no pages beside it. A page that fails to render is reported as a bug in Aburi that names the page, and the scan's incidents are reported before the command ends.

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

- 3b917f2: A loaded plugin's manifest the registry refuses exits 3, not 1

  A `RegistryError` thrown while registering a loaded plugin's manifest (such as an id or prefix
  in a reserved namespace, a namespace the plugin's type may not own, an `xPrefix` mismatch, an id
  or prefix another plugin already declared, or an invalid manifest) left `loadPlugins` without a
  `CliError` code, so the CLI reported it as a runtime failure (exit 1). It is now a `CliError`
  with code `plugin-error`, which exits 3 as `cli-spec.md` specifies for a manifest violation. The
  message stays the registry's own, and the `RegistryError` is kept as `cause`.

  Manifests derived from `frameworkHints` are not covered: a refusal there is a config error, not
  a plugin fault, and still exits 1.

- d2ad0b0: The workspace-root walk now stops at the first `.git`.

  That is a `.git` directory, or a `.git` file opening with `gitdir:`, which is what a linked worktree or a submodule has; any other file of that name is passed over. So `aburi scan` and `aburi diff` root at the repository they run in rather than at an outer marker above it. `aburi diff` scanned the base revision in a worktree of the repository and the head from the outermost marker, so in a worktree kept inside the main checkout, in a nested repository or submodule, and with `TMPDIR` inside the repository, the two sides covered different trees (`component-detect.md` §11.1). A base scan that roots anywhere but its worktree now ends the diff as a bug in Aburi rather than being compared.

  A monorepo whose root holds its `.git` is unaffected. Config discovery still climbs past the workspace root, so a repository nested under a directory with an `aburi.json` keeps reading that config, and its relative paths now resolve against the inner repository.

- Updated dependencies [aedc9fd]
- Updated dependencies [5a9ebda]
- Updated dependencies [ffb08d4]
- Updated dependencies [8187694]
- Updated dependencies [666f383]
- Updated dependencies [0f168b1]
- Updated dependencies [f9f9d76]
- Updated dependencies [fe66668]
- Updated dependencies [9c1f498]
- Updated dependencies [c39bfa8]
- Updated dependencies [d6de3b0]
- Updated dependencies [83fd2fc]
- Updated dependencies [9495e26]
- Updated dependencies [d99dda0]
- Updated dependencies [bf2e0f5]
- Updated dependencies [a17994c]
- Updated dependencies [2b85a00]
- Updated dependencies [c7c54eb]
- Updated dependencies [c28f20c]
- Updated dependencies [1d09de8]
- Updated dependencies [664e993]
- Updated dependencies [41a75a0]
- Updated dependencies [07d0962]
- Updated dependencies [09fc3b3]
- Updated dependencies [fd0aced]
- Updated dependencies [6b2b2f9]
- Updated dependencies [05ced63]
- Updated dependencies [16429c8]
- Updated dependencies [82b66e5]
- Updated dependencies [8402798]
- Updated dependencies [3dd0dd0]
- Updated dependencies [57c1d54]
- Updated dependencies [d2ad0b0]
  - @aburi/types@0.5.0
  - @aburi/diff@0.5.0
  - @aburi/markdown-projection@0.4.0
  - @aburi/core@0.5.0
  - @aburi/plugin-registry@0.5.0
  - @aburi/config@0.4.0

## 0.4.0

### Minor Changes

- c1de8f5: Stop reporting Aburi's own faults, and the filesystem's, as a malformed config

  Loading the config turned every thrown value into `config-error`, which `cli-spec.md` §9 spends
  exit 2 on — the code that tells a reader to go and edit `aburi.json`. Two kinds of failure arrive
  there that no edit fixes.

  **Aburi's own invariants.** `formatAjvErrors` throws a bare `Error` when ajv reports failure with
  an empty `errors[]`, and its own docblock says that means ajv is in an unexpected state rather
  than the config being wrong. It reached the reader as `Failed to load Aburi config: ajv invariant
violation…` on exit 2. Anything that is not a `ConfigError` now exits 1 and says it is a bug in
  Aburi, with where to report it — the same treatment `classifyDiffError` gives
  `slice-invariant-violated`.

  **A config that is there and cannot be read.** `config-read-failed` now exits 1 rather than 2. A
  permission, a mount, or a directory named `aburi.json` is IO, and its message keeps the
  `Failed to load Aburi config:` prefix, which names the phase that failed rather than who is
  answerable for it.

  Absence is no longer part of that code. `readConfigFile` stamped `config-read-failed` on every
  read failure, `ENOENT` included, so a mistyped `--config ./typo.json` would have moved to exit 1
  with it — where §9 lists "missing" under exit 2, because a path the reader named is theirs to
  fix. `@aburi/config` gains **`config-not-found`** for that case, with the message `No config
file at <path>` rather than `Failed to read config at <path> (ENOENT)`, and the CLI keeps it on
  exit 2. Only the explicit `--config` path raises it: discovery answers absence with `null` and
  lets autodetect run, as before. `ENOENT`/`ENOTDIR` is now one set shared by the reader and the
  prober, so the two cannot drift apart on what "nothing there" means.

  The mapping is a switch that is total over `ConfigErrorCode`, so a code added upstream is a type
  error rather than a silent arm. At runtime it degrades instead of throwing: `@aburi/config` and
  `@aburi/cli` version independently, so a compiled switch can meet a code it never saw, and
  throwing there would discard the message the reader needs. `classifyDiffError` had the same hole
  and takes the same fix. Both now put the "report it" instruction on its own line, since nothing
  reaching them ends in punctuation.

  `classifyConfigError` is exported alongside `classifyDiffError`: it is where the two exit codes
  are decided, and the branch that matters most is not otherwise reachable from a fixture.

  Three commands read the config — `scan`, `diff` and `explain` — so all three inherit this;
  `init` writes one and is unaffected. `cli-spec.md` §9 and §5.4 and `EXIT`'s own doc all state the
  rule now, rather than three different ones.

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

- ff059d7: Say which manifest declared packages and found none

  A `packages:` list whose patterns matched no manifest reaches the same single-project fallback
  as a manifest that declared no packages at all, and only the second wants it. The first is a
  workspace whose every declared package is missing from the Document — from a mistyped pattern,
  from a monorepo with no packages in it yet, or from packages whose manifest Aburi does not
  recognize — and nothing said so.

  The IR keeps no trace a reader can act on. `workspace.managers[].roots` comes back empty, which
  is also what a `turbo.json` co-marker writes on purpose, so the two cannot be told apart from
  the artifact.

  `DetectManagersResult` now carries `unresolved`: one entry per **manifest** that declared package
  patterns and resolved none, with its workspace-relative path and every string it listed. Per
  manifest rather than per manager, because `pnpm-lock.yaml` beside a `package.json#workspaces`
  makes both of a repository's manifests spell `pnpm` — the path is what a reader opens and what
  orders two entries. `aburi scan` and `aburi init` name the manifest and the patterns on stderr,
  and add a second line when nothing resolved anywhere and the whole repository was therefore
  described as one component — not when `components[]` in the config decided them, since
  detection's answer never reached the IR then.

  A `packages:` key that is absent or holds an empty list is not a failed declaration: pnpm reads
  both as "only the root package is included in the workspace", and so does this. Neither is
  turbo, which declares no patterns, nor nx, which has no pattern list at all.

  A `packages:` or `workspaces` that is present and is **not a list of strings** is now refused
  with `workspace-manifest-malformed` naming the manifest and the offending entry, rather than
  filtered away. A trailing colon on an entry — `- tools/*:`, which YAML reads as a map — is the
  most ordinary slip there is, and it silently put every package the manifest declared on the
  single-project fallback. pnpm refuses that shape, a bare scalar and a non-string element alike.

  `ScanReport` gains `unresolvedDeclarations` and `fellBackToSingleComponent`; `InitReport` gains
  the same two. Both are required, so external code assembling either needs the new fields —
  `coverageFault` and `unrepresentableFiles` set the precedent for the minor bump.

- c58a7a4: `aburi diff` scans the base revision with the head's config, as the spec always said it did

  `cli-spec.md` §6.4 step 3 requires the base scan to read the **head**'s `aburi.json`, because
  a base read through its own config makes "config change" and "the entire IR changed" the same
  event. The implementation did the opposite. `runScanInDir` handed the base scan a cwd inside
  the temporary worktree, and config discovery walks up from cwd — so a commit that edited
  nothing but `ignore` reported the Symbols that setting covers as added or removed:

  ```
  $ aburi diff HEAD~1..HEAD --fail-on added
  +1 -0 ~0 ↔0 ⤴0
  --fail-on added tripped (observed: 1 added)
  EXIT=3
  ```

  `--config` was not an escape, and neither was `ABURI_CONFIG`: both arrive as one value that
  resolves against the scan's cwd, so a relative path named the base revision's copy of the file
  for the base scan and the head's for the head scan — the same defect wearing a flag.

  Both routes are now settled once, before the worktree exists, and both scans are handed that
  one answer. `pinConfig(cwd, overridePath)` returns a `ConfigSource` — an absolute path, or
  `autodetect` — and `loadPinnedConfig` reads it wherever the working directory has since moved
  to. `runScan` spends whichever it was given: `options.pinnedConfig ?? (await pinConfig(cwd,
options.configPath))`, so the precedence between a decided config and one still to decide is
  the operator rather than a sentence.

  `autodetect` is carried rather than left implicit, because the defect is symmetric: a head
  revision with no config on disk must not send the base scan back to discovery, where the base
  ref's own `aburi.json` is waiting. Today both sides then stop on "no language plugin is
  configured" rather than producing an IR, so what this buys is that they stop _identically_ —
  the guarantee only starts paying out when autodetect can reach a plugin set of its own.

  Two things the pinning exposed, fixed here rather than left for a reader to trip over:

  - **A relative plugin ref in the head's config was resolved inside the base worktree**, so a
    commit that added `./plugins/new.mjs` and registered it made the base scan die on a config
    the head reads fine. §6.4.1.5 pins the plugin set to the head environment — the worktree
    materialises sources only, `node_modules` is the caller's — so the ref resolves there too.
    `ScanOptions.pluginRefRoot` carries it; everything else inside the config (`ignore`,
    `components[].roots`) still resolves against each scan's own workspace root, because those
    name sources and the worktree is where the base's sources are.
  - **The "config sits below the workspace root" warning fired on every ref-mode diff.** It
    compares the config's directory against the workspace root, which for a pinned base scan can
    never match — the head's `aburi.json` is not below the worktree, it is in another tree, and
    nobody ran anything from a monorepo package. `ScanReport.configPinnedByCaller` exempts it,
    and the half of the sentence that stays true moves into the `aburi diff` section of the CLI
    reference, where a reader meets it once instead of on every run.

  `@aburi/config` gains a `ConfigSource` union and `loadConfigFrom` / `configSourceFrom`, so a
  caller that has already chosen a file can say so without rebuilding the `LoadedConfig` shape.
  The input side is discriminated the way `LoadedConfig.found` already discriminates the output
  side: `loadConfigFrom(null)` would read as "read from the default", which is the opposite of
  what it would have meant.

  `@aburi/cli` gains `ScanOptions.pinnedConfig`, `ScanOptions.pluginRefRoot`,
  `ScanReport.configPinnedByCaller`, and the `pinConfig` / `loadPinnedConfig` / `PinnedConfig`
  exports. `loadPinnedConfig` rejects a relative path outright, since the whole contract is that
  the answer no longer depends on where the process is standing. Nothing changes for a caller
  that sets none of the new fields.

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

- aae9e73: Read git's rename table as NUL-separated records, so a path with a space or a non-ASCII
  character still matches

  `git diff --name-status` is tab-separated and this split its output on `/\s+/`, so
  `R094\tsrc/a.ts\tsrc/a b.ts` produced the pair `src/a.ts -> src/a`. A path outside printable
  ASCII was worse: git double-quotes and octal-escapes it under `core.quotePath`, and nothing
  decoded that, so `src/日本語.ts` arrived as `"src/\346\227\245..."`. Either way stage 2 of the
  match had a rename map that matched no Symbol's `source.file`, the move degraded into the
  `removed` + `added` pair the stage exists to prevent, and a `--fail-on removed` gate turned a
  build red for a file somebody had only renamed.

  The invocation is `git diff --find-renames --name-status -z` now; `diff-algorithm.md` §3.2
  carries the contract. Three things the reader now gets right that it did not:

  - Paths arrive unquoted and undivided, because `-z` NUL-terminates every field and bypasses
    git's path quoting entirely.
  - They are normalized to NFC, the form `sym.source.file` is compared in. A repository holding a
    path decomposed built a map that could not match anything — the same failure, on the same
    class of path.
  - A stream whose records cannot be delimited is refused outright, position reported, rather than
    yielding the part that parsed. That now includes a stream cut inside a field, which used to map
    a rename onto a chopped path.

  `collectRenames` also stopped discarding git's stderr. Over `diff.renameLimit` git exits 0, says
  on stderr that it gave up, and reports every move as a delete plus an add: the records parse, the
  map is merely empty, and the run that loses every hint is the large refactor where the hints
  matter most. Any stderr from the rename invocation is now warned about, quoting git.

  `defaultGitRunner` decodes stdout once, from the joined bytes, instead of decoding each chunk as
  it arrives — a multi-byte character straddling a chunk boundary came back as U+FFFD — and a git
  killed by a signal is now reported as such rather than as "exited with code null".

- 47d0b66: A ref diff names the base worktree after the workspace, so a Component is not reported added and removed

  `aburi diff <base>..<head>` materialised the base revision in a directory literally named
  `base`. Component autodetection falls back to the directory name for a Component rooted at the
  workspace root (`component-detect.md` §4.1), so the base side of the diff was a Component called
  `base` while the head side carried the project's real directory name — two ids for one workspace.
  A workspace whose Component is the root itself, declaring neither a package name nor explicit
  `components[]`, therefore got

  ```json
  "summary": { "componentsAdded": 1, "componentsRemoved": 1 }
  ```

  and a "Component changes / Added / Removed" section in `diff.md`, on a PR that changed nothing
  structural. It reproduced on every run, which is the shape of a signal a reviewer learns to
  scroll past. A Component under `packages/*` takes its name from its own directory and was never
  affected, and either a declared package name or an explicit `components[]` was already enough to
  immunise a project.

  The worktree is now created at `<temp>/base/<head-workspace-dirname>` — the rule and its two
  exceptions are `cli-spec.md` §6.4 step 2 — so the name detection reads is the same on both
  sides. It sits under a directory of its own so the leaf is free to be any name the head
  workspace has, including `base-out` and `head-out`, which as siblings would be the run's own
  temporary output directories.

  Cleanup no longer runs `git worktree remove` for a worktree that was never created: a failure
  before the checkout existed used to report itself first as a cleanup failure advising `git
worktree prune`, ahead of the exception that actually ended the run.

- e257d20: Create the directories a single-file `--output` names

  `aburi scan` and `aburi diff` have always created their `--output-dir` recursively. The two
  commands whose output flag names a _file_ — `aburi init --output` and `aburi explain --output` —
  did not, so both of the examples the CLI reference hands the reader
  (`--output config/aburi.jsonc`, `--output docs/alpha.md`) ended in Node's raw `ENOENT` at exit 1
  in any tree that did not already hold those directories. The failure came after the whole run:
  `init` had detected the workspace and `explain` had resolved and projected the Symbol, and both
  threw the answer away on the last line.

  Both write through one helper now, which creates the parent directories first. `aburi explain`
  has three of those write sites — the id, file and pattern arms each project their own Markdown —
  and each is reached by a different argument shape, so all three are covered rather than the one
  the reported example happened to take.

  What creation cannot get past is a path that cannot hold a file at all, and those are now the
  input errors they are, at exit 2 rather than the exit 1 a raw errno produced. A recursive `mkdir`
  is silent on a directory that already exists, so `EEXIST` from it is a non-directory standing
  exactly where the parent belongs, and `ENOTDIR` is that same file further up the path; `EISDIR`
  can only come from the write, which truncates rather than refusing an existing file, so it is the
  `--output` itself naming a directory that is already there. All three are a statement about the
  path the caller typed, which is the side of the line `cli-spec.md` §9 draws between exit 1 and
  exit 2 — who has to act — and each message names the path and what to do about it. Every other
  failure is rethrown untouched: a permission, a read-only mount or a full disk is not the reader's
  to fix, and Node's own message already names the path.

  `aburi init`'s overwrite guard learned the same distinction. It probed only for existence, so an
  `--output` naming a directory was answered with `Use --force to overwrite` — advice that cannot
  work, and whose only destination was the refusal from the write below it. The guard reads the
  kind now and gives the directory answer directly, whether or not `--force` was passed.

- e0f470f: Three-dot ref specs are refused by name instead of half-parsed

  `aburi diff main...HEAD` split on every `..`, which made the head ref `.HEAD` — two parts,
  both non-empty, so it passed the syntax check. What the reader saw was git failing on a ref
  they never typed:

  ```
  Head ref '.HEAD' could not be resolved. If this is a CI shallow clone, run: git fetch --deepen=50 origin .HEAD
  ```

  That is exit 1 (a computation error, someone else's problem to fix) for what `cli-spec.md`
  §6.5 classifies as a syntax violation, exit 2. And three-dot is a realistic thing to type: it
  is the form in a GitHub compare URL and in `git diff a...b`.

  The spec is now split at the first `..` with the whole dot run measured, so the three-dot form
  is recognised rather than mangled. It is rejected — `aburi diff` compares the two revisions
  directly and has no merge-base form — with the two-dot rewrite and the command that resolves a
  merge base spelled out:

  ```
  diff argument "main...HEAD" uses the three-dot form. aburi diff compares the two revisions
  directly, so write it as "main..HEAD". To compare the head against the merge base instead,
  resolve it yourself with: git merge-base <base> <head>.
  ```

  Refusing beats quietly reading it as `main..HEAD`: the two forms answer different questions, and
  a diff against the wrong base is a report the reader has no reason to distrust. The `git
merge-base` is named with placeholders rather than as a command with the caller's refs pasted
  in: `$ ( ) " ; & |` and backticks all pass `git check-ref-format`, so a copy-pasteable command
  built from a ref name would hand the reader a shell substitution to run.

  The three checks are ordered by what each can still say truthfully. Emptiness first, so `main...`
  reads as a missing head ref rather than as a three-dot spec whose suggested rewrite would be
  `main..`. A second separator next, so `a..b..c` and `a...b..c` alike keep the generic message —
  judged the other way round, the second would be answered with the rewrite `a..b..c`, which this
  same function rejects, and with `b..c` named as a ref, which is the defect this change removes.
  The dot run last, where a rewrite naming two refs is finally something that parses; a longer run
  (`main....HEAD`) has no such rewrite to guess at and keeps the generic message too.

  Two-dot specs are untouched, including tags that carry dots of their own — `v1.2.0..v1.3.0`
  parses as it always did.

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
- Updated dependencies [81dadb6]
- Updated dependencies [c1de8f5]
- Updated dependencies [a358a5a]
- Updated dependencies [3774de6]
- Updated dependencies [ff059d7]
- Updated dependencies [c58a7a4]
- Updated dependencies [1364ca1]
- Updated dependencies [6676ca7]
- Updated dependencies [6d4730f]
- Updated dependencies [e7f1d49]
- Updated dependencies [203ea78]
- Updated dependencies [3e180e8]
- Updated dependencies [1abc31a]
- Updated dependencies [9c17405]
- Updated dependencies [155bed3]
- Updated dependencies [a4d3cff]
- Updated dependencies [ba9e505]
  - @aburi/types@0.4.0
  - @aburi/core@0.4.0
  - @aburi/config@0.3.0
  - @aburi/diff@0.4.0
  - @aburi/markdown-projection@0.3.1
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

- 309f093: Withdraw the file a plugin threw on, instead of the whole run

  `lang-plugin.md` §7.2 has always said what should happen when extraction throws:

  > - If `extractSymbols` / `walkBody` / `normalizeAst` throws → skip the entire file, warning log
  > - The extraction pipeline as a whole does not stop (prevents one file's bug from halting all IR generation)

  Neither `scan.ts` nor `pipeline.ts` contained a single `try`, so it never did. One throw
  discarded every file's results and the run produced no IR at all:

  ```ts
  // src/route.ts — an Auth.js route file, and legal TypeScript
  export const { GET, POST } = handlers;
  ```

  The destructuring pattern's text reaches `makeSymbolId` as a qualified name, the id grammar
  refuses it, and `scan()` exits non-zero having written nothing. A `src/ok.ts` beside it produces
  nothing either; delete the one file and the same run succeeds.

  ## What happens instead

  Any plugin call that throws for a file — `parseFile`, `extractSymbols`, `walkBody`,
  `normalizeAst`, a framework `classifySymbol`, an effect `classify` — withdraws that file. The
  run continues, and the file is accounted for twice:

  - `ScanResult.skipped` gains `reason: "extraction-failed"`, so it is named in the list that
    answers "why is this file missing from the IR";
  - `ScanResult.extractionFailures` is a new `{ file, message, code? }[]` carrying what the plugin
    actually said, the way `parseTimeouts` carries numbers `skipped` has nowhere to put. The CLI
    lists the first ten on stderr with the file and the message, capped so a plugin that rejects
    every file cannot scroll the rest of a CI log away.

  A file that is _gone_ by the time the scan reads it — discovery lists the workspace up front, and
  a concurrent build can delete a listed path before the loop reaches it — is skipped as
  `"unreadable"`, the reason discovery already uses for the same condition, rather than ending the
  run as it did before. **Every other read failure still ends the run**: a permission the checkout
  got wrong, an exhausted descriptor table, failing storage. Those depend on how the machine was
  feeling, and absorbing them would let one commit produce a different Document on a different day
  and still exit 0, which is the opposite of what a byte-stable canonical document is for.

  Unlike a file abandoned for its `parseTimeoutMs` budget, a thrown file loses its recoverable
  parse errors: the pipeline result never materialized. The thrown message stands in for them.

  ## Some throws are still fatal

  An error whose code names a fault in the plugin _set_ rather than in the file propagates and ends
  the run:

  - `scan-plugin-misconfigured` — an effect plugin returning a Promise from the synchronous
    `classify`, a language plugin emitting Symbol ids with no language prefix at all;
  - `invalid-language-id` — the prefix is present but is not a legal `LanguageId`, which comes from
    the plugin's own `languageId` and so is the same on every Symbol it emits;
  - `vocab-undeclared` — an effect or extKind id the emitting plugin's manifest does not claim.

  Each repeats for every file, so absorbing them would report the workspace as broken instead of
  the plugin, and would replace one precise sentence about the manifest with a file count.

  Everything else describes the file and is absorbed: `anonymous-symbol-id-attempted` and
  `invalid-symbol-id` come from what a declaration is named, `non-posix-path` from where it lives.
  The check reads the error's `code` rather than its class, because `vocab-undeclared` is a
  `RegistryError` and `@aburi/core` does not depend on `@aburi/plugin-registry`.

  A plugin-wide bug carrying none of those codes now presents as one failure per file rather than
  one crash. That is the intended shape rather than a regression — every file named, the messages
  identical, the count the whole workspace — though it is a weaker diagnostic than a code that says
  outright what is wrong.

  `ScanResult.extractionFailures[].code` carries the thrown error's own code where it had one, so a
  consumer can separate "this source is something the plugins cannot express" from "a plugin
  crashed" without matching on prose.

  ## `aburi scan` exits 3 when a file was dropped this way

  Without this the change would be a loudness regression: a guard firing would go from "exit 1, no
  output" to "exit 0, output written, a line on stderr". `cli-spec.md` §5.4 already assigns `3` to
  a plugin error for `scan`, and a reviewer now gets both the partial IR _and_ a non-zero code,
  where a thrown guard previously gave them neither.

  The scope is exactly `extractionFailures`. Over-size, unroutable and timed-out files keep exiting
  `0` — whether they should gate, and behind what threshold, is a separate open question.

  `ScanReport` gains `extractionFailures`, and the stderr block names the count on its own line so
  a reader handed a non-zero status can tell which of the counts earned it.

  ## Contracts restated rather than changed

  `effect-plugin.md` EP3a and the `plugin-input` guards said a contract violation "fails the scan".
  It now fails the _file_. EP3a's reason for refusing to degrade — that a silently unclassified
  call turns a parser bug into a quietly under-populated IR — is untouched by this: a withdrawn
  file is counted, named, quoted back with the guard's own message, and reflected in the exit code.
  Silence was the objection, and there is none here.

  `SkippedFile.reason` widens by one member, which is breaking for an exhaustive `switch` over it.

  ## Two things this makes visible rather than fixes

  A withdrawn file leaves no trace **inside** the IR. `skipped` and `extractionFailures` are
  siblings of `ir`, not part of it, so `out/aburi.ir.json` records only that `parsedFiles` is below
  `totalFiles` — the same gap an over-size file leaves. A `diff` against a healthy baseline
  therefore reports the withdrawn file's Symbols as `removed`, and `--fail-on removed` trips with
  the wrong explanation. Before this change there was no IR to be misled by; now there is a
  complete-looking partial one, and the exit code is the only signal, which does not travel with
  the artifact. The other withdrawal reasons have the same hole and have had it all along.
  Tracked separately.

  `export const { GET, POST } = handlers` — an ordinary Auth.js route file — is a reachable trigger,
  so a repository containing one now exits 3 on every scan where it previously exited 1. The gate is
  reporting a real loss rather than causing one, and the remedy is the id-grammar bug behind it
  rather than this boundary.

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

- ec9fc24: Report a scan's incidents from wherever the scan happened, and let its exit code out

  `aburi explain` and `aburi diff` run a full scan of their own and threw the report away. The
  incident reporting was called from one place — the `scan` command's action — so a file that was
  over-size, unroutable, unreadable, timed out, withdrawn by its parse, or dropped because a plugin
  threw was silently absent from what those two commands answered with. `ScanReport.exitCode` was
  discarded along with it, so not even the `extraction-failed` gate fired for them.

  On a fixture whose language plugin throws on one file and refuses another:

  ```
  $ aburi scan
  ⚠ 1 file(s) could not be parsed and were left out of the IR.
  ⚠ 2 file(s) contributed no Symbols: parse-failed=1, extraction-failed=1
  ⚠ 1 file(s) were dropped because a plugin threw while extracting them.
      boom.stub: plugin exploded
  EXIT=3

  $ aburi explain bad_stub
  No matches for "bad_stub".
  EXIT=1                        # nothing on stderr about either file

  $ aburi diff main..HEAD
  +0 -0 ~0 ↔0 ⤴0
  EXIT=0                        # both scans hit the same plugin exception
  ```

  The reporting moves out of the command wrapper and into `runScan`, behind an optional
  `ScanOptions.incidents` sink. It is the scan's incident, so it belongs to the scan rather than to
  one of its three callers; a caller that supplies no sink gets no incident report. That is not the
  same as silence — the run's `Logger` is a separate, per-file, `ABURI_LOG_LEVEL`-governed channel
  that still writes to `process.stderr` whatever streams a caller injected, and routing it to the
  caller remains a known gap.

  `aburi diff` labels each of its two scans — `base ref "main"` and `head (working tree)` — because
  the same incident means different things at each end, and because §6.4 scans the working tree as
  the head whatever the ref spec calls it. The label sits after the glyph, so `⚠` starts every line
  that stands on its own; the only exceptions are the indented per-file listing and its
  `…and N more` tail, which belong to the line above them.

  Two visible side effects of the move:

  - In a merged view (terminal, `2>&1`, an Actions log) the warnings now precede the stdout summary
    where they used to follow it. Per-stream bytes are unchanged. Deliberate: the last thing on
    screen is then the kept / dropped line and the artifact paths.
  - The LSP request census gained the glyph and the label. It has its own condition and fires when
    neither LSP line above it did, so indented and glyphless it was the one warning `⚠` did not
    start — and the one nothing could attribute to a side in a two-scan diff.

  **The exit code is about greenness, not about counts.** Since `stats.skippedFiles` landed, a
  withdrawn file's Symbols classify as `unknown` rather than as deletions, so the diff was already
  honest about what it did not know. What was wrong is that a workspace no plugin can parse turned
  green by being asked for a diff instead of a scan. Both commands now inherit
  `ScanReport.exitCode`, so a scan that did not exit clean exits `3` from all three. The condition
  is the exit code rather than a named incident, and the diagnostic wording is derived from what the
  scan reported — so a second gating reason, which `runScan` says outright may come, arrives with
  the code right and the message still true.

  Three decisions worth naming rather than leaving to be inferred:

  - **A fault at the base ref gates too.** A broken base reddens every diff taken against it until
    the base moves. Concretely: the reachable trigger with the in-tree TypeScript plugin is
    `export const { GET, POST } = handlers`, and the throw comes from the core id grammar rather
    than from a third-party plugin. The GitHub Action propagates the status, so a repository using
    that idiom gets a red check with no `--fail-on` configured, and stays red until the base branch
    moves. That cost is real and the answer is still that a comparison with a broken half is not
    evidence about the half that worked — the fix is the id-grammar defect, which is filed.
  - **`--base` / `--head` warns and does not gate.** `stats.skippedFiles[].reason` persists
    `extraction-failed`, so file mode can see that a plugin threw when a document was written even
    though it never watched it happen, and it now names those paths. It does not fail: that fault
    had its exit code in the run that hit it, and failing here would red a job for someone else's
    incident on documents the caller pinned deliberately. `DiffReport.faultedScans` is `null` in
    this mode rather than empty, because "ran no scan" is not "ran two clean scans".
  - **For `explain`, exit `3` outranks the outcome.** A `single` hit may have had a competing
    candidate in the withdrawn file and should have been `2`; a `not-found` may be describing the
    withdrawal rather than the workspace. That last case is the headline one — `No matches` is
    otherwise indistinguishable from "that Symbol does not exist".

  `aburi diff` also gained a line with no counterpart in the artifact. A file whose parse reported
  _recoverable_ errors reached the IR rather than `stats.skippedFiles`, so nothing marks it and
  nothing about it becomes `unknown` — yet those errors may have cost it a declaration, leaving its
  Symbol set short and moving `added` / `removed` with no file having gone missing. Only ref mode
  can say this: `parseErrorCount` is a property of the scan, not of the document it wrote.

  Two robustness fixes fall out of the same reading. A sink that throws — `aburi scan 2>&1 | head -1`
  closes the pipe — can no longer turn the gate into a runtime error, because the report is complete
  and on disk by the time it is described. And the temporary-directory removal in `aburi diff`'s
  `finally` is caught and warned instead of replacing whatever exception was in flight with an fs
  error against a path the caller never named.

  Verification: 27 tests in `packages/cli/test/scan-incidents.test.ts`, driven by a language plugin
  the fixture writes into the workspace — no in-tree plugin will refuse a file or throw on demand.
  The ref-form tests materialise the base worktree for real from the injected `GitRunner`, so both
  scans have something to scan. One test pins `aburi scan`'s injected stderr byte-for-byte, which is
  what keeps the move from quietly changing what a reader sees; the lines the run's `Logger` writes
  to the real `process.stderr` land outside that capture, and the test says so.

- c64fccb: Look for the IR where a scan would have written it, from the working directory upward

  `aburi scan` writes its artefacts under the directory it was run from. `aburi explain` looked
  for them under the detected workspace root. Those are the same directory in a single-package
  repository and different in a monorepo package, so a scan in `pkgs/app` wrote
  `pkgs/app/out/aburi.ir.json` and the lookup read `mono/out/aburi.ir.json`, found nothing, and
  rescanned — correct but slow, and silent about why.

  Anchoring the lookup to the working directory instead would have traded one broken flow for a
  commoner one: scanning at the repository root and asking from inside a package is ordinary. Both
  documents describe the same tree, because a scan covers the whole workspace wherever it was
  started. So the lookup now walks up from the working directory to the workspace root and takes
  the nearest `out/aburi.ir.json`. Upward and nearest-first is what config discovery does; the
  difference is that this stops at the workspace root, because an `out/` above it holds a document
  about a different tree, while a config above it may deliberately be shared across repositories.

  **A visible change of answer source.** From a package directory, `aburi explain` now reads the
  IR a scan wrote there rather than rescanning every time, so an edit made since that scan is not
  reflected until `aburi scan` runs again. That is what an on-disk IR means everywhere else in the
  CLI; the previous behaviour was a miss that happened to look like freshness.

  `--ir` is unchanged and still resolves against the working directory. `--no-rescan` now names
  the nearest candidate — where a scan run here would have put it — and the root it searched up
  to.

  The artefact names `aburi.ir.json`, `workspace.md`, `components` and the default output
  directory moved into the module that already holds `diff.json` and `diff.md` for this reason,
  and one function resolves the output directory for `scan`, `diff` and `explain` alike.

  `resolveWorkspaceRoot` stops absorbing every failure. It answered `cwd` for anything
  `detectWorkspaceRoot` threw, including a `package.json` or `pnpm-workspace.yaml` that will not
  parse — which silently rooted every Symbol id at the package instead of the repository, and, now
  that the same value bounds the IR search, also made the "nor in any directory up to …" line
  describe a search that did not happen. Only `workspace-root-not-found` is absorbed now, which is
  the one case `detectWorkspaceRoot` documents as expected; anything else exits with the file
  named.

- 9ae0126: Let the config decide `respectGitignore` when neither flag was typed

  `--no-respect-gitignore` is specified as an override — `cli-spec.md` §5.2 has always called it
  "equivalent to `config.respectGitignore: false`" — but it was declared to commander as a lone
  negatable option, which materialises `true` for every run that did not pass it. At the option
  object a run that said nothing and a run that asked for `true` were the same value, so the CLI
  forwarded `true` on every scan and it was written over the config.

  A workspace whose config turned `.gitignore` off therefore got it back on, and only through the
  CLI. `runScan` called directly read the config, and so did the rescan `aburi diff` performs —
  which never forwarded the field at all — so one workspace produced two file sets depending on
  whether the caller went through argv.

  The option is now declared as a pair, `--respect-gitignore` / `--no-respect-gitignore`, the
  same shape `--lsp` / `--no-lsp` already has in the same command. commander then leaves the
  value absent until one of them is typed, which is what the forwarding already assumed. The
  positive spelling is new: a config saying `respectGitignore: false` previously had no
  command-line answer at all.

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

- bc3816c: Discover `aburi.json` from `cwd`, not from the detected workspace root

  `runScan` handed the marker-detected workspace root to `loadConfig`, so discovery could
  only ever walk _upwards from the root_. A config below it — the normal case for a package
  inside a monorepo — was never read. The run then fell through to autodetect, resolved no
  language plugin, reported every file as unroutable, and wrote an empty IR at exit 0, which
  silently makes every downstream `--fail-on` gate pass.

  - `--config` **and `ABURI_CONFIG`** relative paths now resolve against `cwd`, matching
    `--output-dir`, `--base`, `--head`, `--ir`, `init --output` and `explain --output`. Both
    feed the same code path, so a CI job that exports a relative `ABURI_CONFIG` at the repo
    root and then changes directory reads a different file than before — if one exists there.
  - `ScanReport` gains `configSource` and `workspaceRoot`. Once discovery starts at `cwd`,
    which config won is no longer deducible from the arguments.
  - `aburi scan` warns on stderr when the config sits below the workspace root. Discovery is
    anchored to `cwd`, but everything inside the config — `ignore`, `components[].roots`,
    relative plugin refs — and file discovery itself are anchored to the workspace root, so a
    package-local `ignore: ["src/**"]` matches the _root's_ `src` and the scan still covers
    the whole workspace.

- c3654c3: Stop answering "No matches" out of an IR that says it never read the file

  `aburi explain` reports the incidents of a scan it runs itself. Reading an IR off disk it runs
  no scan, so there is nothing live to report — but the document it read carries
  `stats.skippedFiles`, and the answer ignored it:

  ```
  $ aburi scan
  ⚠ 1 file(s) could not be parsed and were left out of the IR.
  $ aburi explain handleRequest --ir out/aburi.ir.json
  No matches for "handleRequest".
  EXIT=1
  ```

  `src/route.ts` declares `handleRequest`, the IR says `src/route.ts` was never parsed, and the
  answer asserts the Symbol does not exist. Every fact needed to say otherwise was in the file
  that had just been read. `--ir` and `--no-rescan` exist so a CI job can question a pinned
  artifact without re-scanning, which is exactly the path where nobody is watching a live scan's
  stderr — so it is the path where the document has to speak for itself.

  **One principle decides every case.** The answer is `unknown` (exit 3) when the document
  positively identifies the file the question named as one it never analysed; it stays "not found"
  (exit 1) with a qualifying line when the doubt is diffuse. The id arm reads the `<path>` segment
  of the id, the file arm reads the argument, and the pattern arm names no file at all.

  ```
  $ aburi explain src/route.ts --ir out/aburi.ir.json
  Cannot answer "src/route.ts": this IR never analysed src/route.ts (parse-failed), so it cannot say what that file declares.
  EXIT=3
  ```

  Exit 3 already meant "this answer is not safe" — until now only because the scan this command
  ran did not exit clean. The second route says the same thing about different evidence, and it is
  narrower: the scan is intact, and only the question that named the withdrawn file is
  unanswerable.

  **What follows from the principle**

  - **The file arm no longer requires the path on disk**, only that the document names it in
    `stats.skippedFiles`. Requiring it locally would have dropped the motivating case — a pinned
    artifact read in a tree that need not hold the same files — into the pattern arm.
  - **The check runs on a miss only, so a hit is never qualified.** A hit is the document speaking
    about a Symbol it holds, and an `over-size` file is skipped by every run of a workspace, so
    caveating hits would caveat that workspace's every answer forever. This is also what answers
    an id whose `<path>` segment and `symbols[].source.file` disagree, as a re-export or a
    generated file produces: the Symbol is right there.
  - **The id arm asks the id grammar rather than the `#` it dispatches on.** `symbolIdFile` is new
    in `@aburi/core`, beside the grammar it runs, and returns `null` for anything `makeSymbolId`
    would have refused — so a typo that happens to contain a skipped path names no file and gets
    the diffuse line instead of a positive claim about coverage.
  - **A document predating `stats.skippedFiles` gets the diffuse line in every arm.**
    `totalFiles > parsedFiles` with no list can be counted but never tied to the file that was
    asked about. `aburi diff` warns about the same shape per side.
  - **The file arm's key is normalised into the space the document is in.**
    `stats.skippedFiles[].path` and `symbols[].source.file` are NFC by schema and by invariant
    #19; the argument is whatever the shell handed over, and a name carrying a combining mark
    survives an archive or a rename in decomposed form. Both of the arm's lookups key on that one
    string, so the same fix ends the older defect where a decomposed argument found none of a
    file's Symbols and was told it had no matches.

  The diffuse line is a count and a pointer at `stats.skippedFiles`, not a list. The question was
  about one Symbol; answering it with an inventory of the run buries it.

  **The library surface.** `ExplainOutcome` gains an `unknown` member whose `exitCode` is typed
  to the gate alone, and `not-found` gains a `coverage` field carrying either the lost entries
  themselves or, for a document that cannot name them, a count. Facts rather than prose: the
  wording lives in the CLI wrapper, the only layer that knows it is talking to a person, and the
  non-empty entry list is what keeps the number it prints from drifting from the list it
  describes. The wrapper's switch is exhaustive, so a later member is a type error rather than a
  command that exits on a code with nothing written to explain it.

  **`@aburi/core`.** `symbolIdFile` is new. Invariant #21 gains a clause that does not depend on
  `stats.skippedFiles` being present: `parsedFiles` never exceeds `totalFiles`. For a document
  that omits the list, the subtraction is the only trace of a loss there is — a reader taking a
  negative difference for a count reads it as "nothing was lost", which is the assertion of
  absence the enumeration exists to prevent, arrived at from the other side. A document with that
  shape is now refused by `readIR` instead of interpreted downstream; no Aburi scan can produce
  one.

  Verification: 28 tests in `packages/cli/test/explain-coverage.test.ts`, covering each arm on
  both sides of the principle, plus four in `@aburi/core` for `symbolIdFile`'s accept/reject table
  and the new invariant clause. Two exist for the miss-only rule: a Symbol whose id names a
  skipped file while its `source.file` names another, and a listed path that still carries the
  Symbols it was asked for. One pins that a live scan which withdrew a file benignly, and
  therefore stayed green, still reaches the new exit 3, with a control case proving the scan was
  green.

- da20510: Open a file by the name the filesystem gave it, not the one the Document records

  `toDocumentPath` normalizes a path to NFC on the way into the Document (ir-schema.md §1.2), and
  three sites then handed that normalized string back to the operating system: the `stat` in
  discovery, the `readFile` in the scan orchestrator, and the `file://` URI the LSP pass tells a
  language server to open. A filesystem that stores the name it was given — NTFS, ext4 — does not
  answer to the normalized spelling, so a file whose name was not already in NFC was reported
  `unreadable`, with an `ENOENT` naming a path almost but not quite the one on disk.

  `DiscoveredFile` now carries both: `path` for the Document and `fsPath` for whatever opens the
  file. Only `path` reaches a Symbol id, so nothing about the artifact changes for a workspace
  whose names are all ASCII.

  **Two spellings of one name are reported instead of ending the scan.** Both normalize to one
  Document path, so the pipeline read one file twice and minted its Symbol id twice — and
  `assertIRIntegrity` ended the run on `[#1] duplicate Symbol id`, naming neither file. Every
  claimant is now withdrawn and reported on `ScanResult.unrepresentableFiles`, which grew a
  `reason` to say which of the two things happened; `aburi scan` prints a section per cause and
  exits 3. The collision section spells each name out by codepoint, because the two print
  identically in a terminal.

  `EnrichmentInput.fileContents` becomes `ReadonlyMap<string, { content, fsPath }>` for the same
  reason the read changed: a `file://` URI is a filesystem address. One entry rather than a second
  map keyed the same way, so "a file that was read has a spelling on disk" holds by construction
  instead of by agreement. A caller of `enrichWithLsp` outside the core passes `fsPath: path` for
  any name already in NFC, which is every ASCII one.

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

- 304e659: Read `config.output.dir`, which three documents call the default for `--output-dir`

  The field is in the config schema with its own `"default": "out"`, `cli-spec.md §5.2` names it
  as the flag's default and `config.md §11` lists the flag as its override — and nothing in
  `packages/*/src` ever read it. A workspace that set `"output": { "dir": "artifacts" }` got
  `out/` on every run, silently, because writing to `out/` succeeds.

  The precedence is now `--output-dir` → `config.output.dir` → `out` in `aburi scan` and
  `aburi diff`, and `aburi explain` looks for the IR under the same name, so the command that
  writes and the command that reads still agree on one directory.

  - **The configured value resolves against the working directory**, as the flag does.
    `config.md §9` said "relative to the workspace root"; that anchor is unimplementable
    alongside the schema's `"default": "out"`, because writing the default explicitly would then
    move the artefacts in a monorepo package. The line is corrected rather than honoured — it
    described behaviour that had never run.
  - **`aburi explain` and `aburi diff` now read the config where they did not.** A config that
    cannot be parsed stops them instead of being ignored: the setting is what says where the
    artefacts are, so an unread config means their location is unknown, and answering from `out/`
    would be a confident wrong answer over a swallowed error. `aburi diff` decides its
    destination before it computes anything, so an unusable config costs no scan and cannot be
    reported as a comparison that failed. `explain --ir <path>` and `diff --output-dir <dir>` are
    unaffected — each already answered the question, and neither reads `output.dir` (a ref diff
    still loads the config for its per-side scans, as it always has).
  - The GitHub Action always forwards `--output-dir`, so `config.output.dir` does not apply
    under it. That is deliberate — the action reads `diff.md` back to post it — and is now
    stated in its README, whose row also named two files the CLI does not write.

- 667f9b7: Say which files a scan lost and what to do about each, instead of a bare histogram

  The stderr report named how many files contributed no Symbols and never which, let alone why:

  ```
  ⚠ 412 file(s) contributed no Symbols: parse-timeout=412
  ```

  `@aburi/core` writes a `detail` on every entry it produces — the size against the cap, the parse
  error that refused the file, the `readFile` errno, the message a plugin threw — and
  `summariseSkipped` took `readonly { reason: string }[]`, so the path and the detail were dropped
  structurally before the line was built. The same run now reads:

  ```
  ⚠ 5 file(s) contributed no Symbols: over-size=3, parse-failed=1, extraction-failed=1
  ⚠ over-size (3) — larger than maxFileSizeBytes. Raise the budget, or leave them out with ignore.
      vendor/bundle.js: 2100000 > 1048576
      vendor/legacy.js: 1400000 > 1048576
      public/data.js: 1100000 > 1048576
  ⚠ parse-failed (1) — the language plugin refused the source. Deterministic: fix the file, or the plugin.
      src/broken.ts: parse reported a non-recoverable error at 12:4 — unterminated string
  ⚠ extraction-failed (1) — a plugin threw while extracting. This is the reason the run does not exit clean.
      src/route.ts: qualified name "{ GET, POST }" contains the non-identifier segment "{ GET, POST }"
  ```

  **The listing is the only account there is, for half the reasons.** `over-size`, `unroutable`,
  and an `unreadable` raised during discovery are decided before extraction and are not logged at
  all; the other three log per file through the run's `Logger`, which `ABURI_LOG_LEVEL=error`
  silences and which never reaches a caller who injected its own streams. Turning down log noise in
  CI used to remove the only record of which files were lost — and for a file withdrawn by its
  parse, the skip detail is the only account of the error that refused it, since counting that
  error among the recoverable ones would call it something the plugin did not.

  **One line per reason, because they want different answers.** `over-size` points at
  `maxFileSizeBytes`, `parse-timeout` at `parseTimeoutMs` and a re-run, `unreadable` at permissions
  or a tree that was changing under the scan, `unroutable` at a bug in the plugin set, and the two
  extraction reasons at the source and at the plugin. The re-run / fix-something split is the one
  `SkippedFile.reason` already draws in the IR schema, rather than a second vocabulary. The advice
  and the order both come from one `Record` over the reason union, so a reason added to the schema
  stops the build instead of printing a group with nothing to say — or, had the order been a list,
  compiling and quietly leaving that reason's files out of a report whose census still counted
  them.

  **Ten files per reason, not ten across the listing.** One shared budget belongs to whichever
  reason lost the most files, and that is not the reason a reader most needs named: a hundred
  over-size files would push the one file a plugin threw on — the only reason that moves the exit
  code to `3` — inside `…and N more`, leaving a non-zero status with nothing on screen to account
  for it.

  **`extraction-failed` is listed by that rule rather than by one of its own.** It had a separate
  clause with its own listing, which meant its files were named twice: the scan writes the thrown
  message to both `skipped[].detail` and `extractionFailures[].message` at a single site.
  `ScanReport.extractionFailures` is unchanged — it still carries the error's `code`, still decides
  the exit code, and is still what the `diff` fault clause counts.

  **Reasons are reported in a fixed order** — `over-size`, `unreadable`, `unroutable`,
  `parse-failed`, `parse-timeout`, `extraction-failed`, the order the schema's `reason` enum
  declares — in the census line and in the groups alike. Insertion order is scan order, so the census
  used to list its reasons in an order that depended on where in the workspace the losses happened
  to sit.

  **In `@aburi/core`, a timed-out file's detail now names the numbers.** It read
  `extraction exceeded parseTimeoutMs`, a restatement of the reason, while the elapsed and the
  budget — the pair that decides whether to raise the budget or go and look at the file — sat only
  in the log line beside it. A machine-dependent number is safe there because `detail` is never
  projected into the Document; `stats.skippedFiles[]` still carries `path` and `reason` only, which
  is what keeps two checkouts of one commit byte-identical.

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

- dbdc8aa: Refuse a backslash in a filename instead of rewriting it into a path separator

  `toDocumentPath` and `toPosixRelative` began by rewriting every `\` into `/`, before any
  validation ran. A backslash is a legal POSIX filename character, so a file named
  `weird\name.ts` was silently renamed to `weird/name.ts`: the Symbol ids built beside it named
  a path nothing can open, and `a\b.ts` beside `a/b.ts` collapsed onto one path, which invariant
  #1 reported as duplicate ids rather than as the filenames that produced them. The shared path
  rule has always refused the character and has a message for it; nothing reached the check,
  because the rewrite spent the character first.

  The two entry points now normalize NFC and validate what they are given. Converting a native
  path is the caller's job, because only the caller knows it holds one — `toRelativePosix` in
  `workspace.ts` shows the shape, rewriting on the platform separator, which is a separator
  exactly where a filename cannot hold one.

  **Migration.** A caller passing a native path to either entry point must convert it first:

  ```ts
  import { sep } from "node:path";
  toDocumentPath(sep === "/" ? nativePath : nativePath.split(sep).join("/"));
  ```

  Nothing in this repository needed the change: the file walk takes its paths from `glob`, which
  returns POSIX separators on every platform.

  `aburi scan` reports such a file and exits 3. It cannot be recorded on `stats.skippedFiles`,
  because that path is held to the same rule, nor counted in `stats.totalFiles` without being
  recorded, because integrity #21 pins the skip list's length to `totalFiles - parsedFiles`. So it
  leaves the census the way a file no plugin claims does, and `ScanResult.unrepresentableFiles`
  plus the stderr paragraph built from it are the run's only account of it — which is why the exit
  code moves. `aburi explain` answers for one of these files without consulting the document, since
  no document could hold it.

  `aburi diff` names it as the fault for the side that has it, in ref mode, where it runs the
  scans. `--base` / `--head` reads two documents and neither records the file, so a rename into
  such a name reads as deletions there: `dependencySideView` builds its lost-file set from
  `stats.skippedFiles`, which this file is absent from by construction. That is a limit of the
  frozen path grammar rather than of the diff, and is recorded as a v2 shape in `ir-schema.md`
  §15.4.

- 85ade16: Give paths and qualified names one grammar, applied everywhere they are read

  Four places asked overlapping questions about the same strings and answered differently, so
  a value could pass every gate and break something that trusted it.

  **One path rule.** IR integrity invariant #10 carried its own copy of the workspace-relative
  path rule, and that copy checked only backslashes and absolute prefixes. An IR whose
  `symbols[].source.file` read `../../../../etc/passwd.ts` — or whose `components[].roots` /
  `workspace.managers[].roots` pointed above the workspace — produced zero violations, while
  `readIR` uses `assertIRIntegrity` as its only validation gate. `workspace.root` anchors every
  path in a Document, so a path that ascends past it names something the Document has no way
  to be about. Invariant #10 now calls `posixWorkspaceRelativeViolation`, the rule the Symbol
  id constructor calls, and the shared rule additionally rejects an empty path, a
  drive-relative `C:a.ts`, and a `.` segment — `./src/a.ts` beside `src/a.ts` is one file with
  two spellings, and by §3.1 that is one file with two Symbol ids that invariant #1 cannot see
  as a duplicate.

  A file path keeps the two restrictions that belong to the id rather than to the path: it
  holds neither `:` nor `#` (the id is split on the first of each), and it is never the bare
  `.`, which names the workspace root. `toPosixRelative` applies those too, since everything
  it returns becomes a `source.file` and the file segment of an id.

  **One qualified-name rule, applied to both places one is stored.** `makeSymbolId` dropped
  empty segments before validating them, so `A.`, `A..B`, `.` and `::` all built ids and
  satisfied `isSymbolId`. Separately, `Symbol.name` carries a qualified name of its own and
  nothing checked it at all — and it, not the qname inside the id, is what `apiFingerprint`
  and the framework classifiers hand to `lastQnameSegment`, which throws on an empty leaf.
  Both are now covered: the constructor refuses an empty segment, and invariant #17 checks
  `symbols[].name` alongside `symbols[].id`.

  **Producers that could break the tightened rules.** Two existed, and both now report against
  the input rather than the Document:

  - Glob patterns may ascend (`packages: ['../shared/*']`), and the matches became
    `workspace.managers[].roots` entries containing `..`. The file walk never followed them —
    it globs under the workspace root — so those packages contributed no Symbol, and the entry
    described a directory the scan never opened. `detectManagers` now refuses such a manifest
    with `workspace-root-outside`, naming the tool and the root. Continuing would have produced
    a Document silently missing packages the user declared.
  - The config schema's `RelativePath` constrains only `minLength` and "no backslash", so a
    `components[].roots` entry of `"../shared"` was schema-valid and copied into the IR
    verbatim. It is now checked where the config is read, so it is reported against
    `components[id=…].roots` in the config with the input-error exit code, instead of
    surfacing as an integrity violation blaming the Document at the end of the scan.

  Workspace and component roots are also normalized to Unicode NFC, matching
  `symbols[].source.file`, so one directory is not spelled two ways within one Document.

  `@aburi/core` newly exports `posixWorkspaceRelativeViolation`, `isQualifiedName` and the
  `GrammarViolation` type, so a consumer building an IR can apply the same rules the integrity
  checker will.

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

- e2dab93: Establish the Document's shape before the invariants assume it

  `checkIRIntegrity` took an `IR` and dereferenced its way through the Document. `readIR`
  brands a parsed JSON object after checking `$schema`, so in practice the checker is the only
  gate a Document read off disk passes — and it assumed the thing it was being asked to
  establish. Fourteen shapes that survive that gate produced a `TypeError` instead of a
  violation list, among them a missing `workspace`, a `stats.callResolution` of `null`, a
  non-string entry in `components[].roots`, and a `derivedFrom` of `null`.

  The CLI wrapped each as `config-error`, so a user was told the IR failed to load and not
  which invariant broke — which is the one thing the invariant list exists to say.

  **Invariant #20** is the Document's shape as `aburi.ir.v1` requires it: every `required`
  field, of the declared kind, at every depth. It names the record and the field:

  ```
  [#20] symbols[0]: "fingerprint" is absent, not an object
  [#20] document: "workspace" is absent, not an object
  [#20] components[0].roots[0]: entry is a number, not a string
  ```

  Three decisions worth stating:

  - **The scope is the schema's requirements, not "the fields the invariants read".** `readIR`
    brands its result `IR` on the strength of this check, so what #20 establishes is what that
    brand asserts. A narrower check would hand `@aburi/diff` a Document with no `fingerprint`
    and let it fail on `b.fingerprint.logic`, outside anyone's error handling and with no file
    or field named.
  - **The restatement is checked, not trusted.** A test reads `schema/aburi.ir.v1.json` and
    fails on a `required` entry with no counterpart in the spec, on a spec field the schema
    does not declare, and on a structural definition the spec omits entirely.
  - **#20 is reported alone.** The nineteen relational invariants are statements about a
    Document; a value that fails #20 is not one.

  `checkIRIntegrity` and `assertIRIntegrity` now take `unknown`. Every other caller holds a
  typed `IR` and is unaffected; the caller these exist for holds a parsed JSON object, and
  declaring `IR` had them assert what they were being asked to establish. `readIR` brands
  after the check rather than before, and its own array pre-check is gone — #20 covers it, and
  a duplicate is only a second place for the answer to drift.

  Also fixed by the same shape guarantee: four invariants that a mistyped field silently
  disabled rather than crashed. `dropped: "true"` skipped #5 entirely, `derivedFrom: 5` passed
  #11 because `(5).length` is `undefined`, and `workspace.languages: [null]` passed #18 because
  the grammar regex coerced `null` to the string `"null"`.

- fc8f3c9: Implement `config.parseTimeoutMs`, which the schema had documented and nothing read

  `parseTimeoutMs` appeared only in `aburi.config.v1.json` and the type generated from it.
  Setting it changed nothing, so the one lever a user had against a file that would not finish
  did not exist.

  It is now a per-file budget over parse + extract + walk, per lang-plugin.md §7.1.2, defaulting
  to the schema's 5000 ms and clamped up to its 100 ms minimum. The budget is **cooperative**,
  for the same reason the classify budget is (effect-plugin.md §5.1.1): `extractSymbols` and
  `walkBody` are synchronous plugin calls, and nothing can interrupt one that has started. It is
  read where control is back in the pipeline — after `parseFile`, after `extractSymbols`, and
  before each candidate's walk — so what it guarantees is that an over-budget file is handed no
  further work. A file costs at most its budget plus one stage, and a single enormous candidate
  can still overrun by however long that candidate takes.

  An over-budget file contributes nothing to the IR: no Symbols, no import edges. Keeping
  whichever Symbols it finished first would make the Document depend on how fast the machine was
  that day, so the outcome is binary per file. Its **parse errors are still reported**, because
  they are diagnostic rather than IR and because backtracking over malformed input is a common
  reason for a slow parse — a run that swallowed them would send the reader to raise the budget
  when the fix is the syntax.

  Such a file lands in `ScanResult.skipped` under a new `reason: "parse-timeout"` and again on
  `ScanResult.parseTimeouts` with the budget and the elapsed beside it, is left out of
  `stats.parsedFiles` while still counting toward `stats.totalFiles`, and warns in the shape
  lang-plugin.md §7.1.1 uses for the size cap:

  ```
  Skipped src/generated/client.ts: extraction reached 7413ms, exceeding parseTimeoutMs (5000ms). Override with config.parseTimeoutMs.
  ```

  Skipping on wall clock does mean the IR can differ between a fast machine and a slow one, at
  file granularity. That is inherent in asking for a time budget rather than introduced here; a
  run that needs reproducibility across machines sets the budget high enough that nothing reaches
  it. The tests accordingly never assert that something finished in time — a stub plugin
  deliberately spends the budget, so the over-budget cases can only fail in the direction of a
  machine spending more.

  `@aburi/core` also exports `startParseDeadline`, `ParseDeadline`, `ParseTimeoutEvent`,
  `DEFAULT_PARSE_TIMEOUT_MS` and `PARSE_TIMEOUT_MIN_MS`. `SkippedFile.reason` gains a fourth
  member, so an exhaustive `switch` over it needs a new arm. The CLI's skip summary no longer
  says "skipped during discovery": two of the four reasons are decided after it.

- 74aa475: Decide a component's languages over the files a scan would actually read

  `Component.languages` is decided by counting file extensions in a component's subtree, and the
  census carried its own eight-pattern exclusion list where discovery has twenty-six — and read no
  `.gitignore` at all. A git-ignored tree, a vendored copy, or a previous run's `out/` was counted,
  so a component could be labelled with a language no Symbol in it is written in. That label is in
  the IR and is compared across revisions.

  Detection now takes the same _drop_ decision discovery takes: the shared core pattern list,
  every directory's `.gitignore` under `config.respectGitignore`, and — from the caller that has
  them — `config.ignore` and the loaded language plugins' file-drop globs.

  Not the routing decision. The census still counts every extension it knows, whether or not a
  plugin claims it and whatever `maxFileSizeBytes` says, because `Component.languages` answers
  what a component is written in rather than what a run parsed (`component-detect.md` §4.4) — and
  `aburi init` has to answer it before any plugin exists.

  **A component's `languages` can change without the workspace changing.** A language whose files
  were all excluded disappears from the list; a component left with nothing falls back to `ts`, as
  it already did for an empty directory.

  - `detectComponents` gains `ignore` and `respectGitignore`. `aburi scan` passes both; `aburi
init` passes neither and gets `.gitignore` plus the core patterns, which is everything
    knowable before a config exists.
  - The census is one walk from the workspace root, bucketed by component root, rather than one
    walk per root. `config.ignore` is workspace-root relative by contract and cannot be matched
    against a walk rooted inside a package — `packages/app/fixtures/**` matched nothing there, and
    `fixtures/**` would have matched every package's.
  - `languageFileDropPatterns` is exported from `@aburi/core`; `CORE_IGNORE_PATTERNS` is shared
    between discovery and detection inside the package. Either way the two halves of a scan read
    one list rather than two that had already drifted.
  - `aburi init` reads `.gitignore` now, so one it cannot use fails the command where before it
    could not. `init` gains `--respect-gitignore` / `--no-respect-gitignore`, and the failure
    names the flag — there is no config to turn it off in, since this command writes the first one.
  - A failure while resolving components is no longer always exit 2. Detection walks the
    workspace and opens rule files, so an `EACCES` or an `EIO` from that walk is a runtime failure
    (exit 1); a component id or path the config cannot hold keeps exit 2.

- 1e59445: Decide a file the scan cannot open the same way at both stages that open one

  Two calls in a scan open files: discovery's `stat` on every candidate, and the `readFile` the
  orchestrator does just before extraction. They disagreed about what a failure meant. The
  orchestrator absorbed only `ENOENT` and re-threw the rest, and said why — a permission the
  checkout got wrong or an exhausted descriptor table depends on how the machine was feeling, so
  absorbing it lets one commit produce a different Document on a different day. Discovery
  recorded every errno as a skipped file, so the identical `EACCES` on the identical machine
  either ended the run or quietly shrank the IR, according to which of the two calls happened to
  reach the file first. Nothing gated the second outcome: `minParsedFileRatio` is unset by
  default, so the run exited `0`.

  One predicate now decides both. It holds `ENOENT` and `ENOTDIR`, because the operating systems
  disagree about what to call one event: replacing a directory with a file while a scan runs is
  answered `ENOTDIR` on POSIX and `ENOENT` on Windows, and a predicate holding only `ENOENT` made
  the same act fatal on one platform and benign on the other. Everything else propagates out of
  `discoverFiles` as the operating system raised it, which is what the orchestrator already did,
  and reaches the CLI's exit code `1`.

  So `unreadable` now means one thing wherever it appears — the file stopped being one while the
  scan ran — and `aburi scan`'s advice for it no longer sends the reader to check permissions,
  which after this change cannot have caused it.

  **`describeThrown` no longer answers a thrown empty string with an empty string.** It exists to
  replace a plugin's silence, and `throw ""` produced exactly that, one step further in: the
  value lands on `skipped[].detail` and `extractionFailures[].message`, where nothing separates
  "the plugin said nothing" from "nobody recorded anything". The guarantee is now non-emptiness
  and it is enforced on the result rather than inside the chain, since an object whose `toJSON`
  returns `undefined` and whose `toString` returns `""` reaches the end and comes back empty too.
  Discovery's `stat` detail and the `.gitignore` read failure both go through it, replacing an
  unguarded `(error as Error).message` that left `detail: undefined` for a non-`Error` throw and
  a third copy of the same chain.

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

- 0b39623: Read a component's identity from its package manifest, not from whichever detector arrived first

  A directory two detectors claim is described by two manifests. It now keeps both — plus the
  `package.json` under its root whether or not a detector reported it — and they are read in the
  order `component-detect.md` §4.1 gives, by filename, so the order the detectors ran in cannot
  move a Component's id.

  Before, the first candidate merged kept its manifest and the other was discarded. `nx` sorts
  before `pnpm`, so in an nx workspace using pnpm the `project.json` won every directory that had
  both, and the `package.json` beside it was dropped along with everything only it carries:

  - `id` and `name` came from `project.json#name` — the nx project name — rather than from the
    published npm name the rest of the Document is written against.
  - `frameworks` and `publicApi` were empty, because `dependencies` and `exports` are npm fields
    and an nx project file has neither.

  In an nx workspace with no `pnpm-workspace.yaml` and no `workspaces` key, no detector reported
  those `package.json` files at all, so the same three fields were lost there whatever the merge
  did. `buildComponent` reads the one under each candidate root now, which is also what makes the
  fix independent of an unrelated file elsewhere in the workspace.

  §4.1 and §4.2 name `project.json#name` as a source below `package.json#name`, which is what an
  nx-only directory with no `package.json` has always used in practice: its id and name are
  unchanged. Three things are new for it:

  - `frameworks` and `publicApi` are read from the `package.json` alone, so a `project.json` with
    a `dependencies`- or `exports`-shaped key — an nx target option may be any JSON — no longer
    produces either.
  - A `package.json` beside the `project.json` supplies all five fields, as above.
  - A manifest that is present and cannot be read — bad JSON, or an IO failure that is not "no
    such file" — aborts detection with `workspace-manifest-malformed` naming the file, rather
    than being silently skipped. `aburi scan` reports that code as a config error and exits 2,
    which `detectPnpm`'s existing throw of the same code was not doing either.

  A `name` that is not a string is passed over rather than crashing the run, and a `name` that
  yields no id — `@scope/` — no longer stops §4.1's search at the directory name.

- b8763eb: Make Unicode normalization total across every comparison the IR makes

  Ids and paths were normalized to Unicode NFC at the points where they enter the process, so
  the string held in memory and the string written to disk are one string. Several values that
  decide an order or an identity were not, and the missing halves were quiet.

  `effects[].target` is the clearest. `propagateEffects` orders propagated entries by
  `(id, target)`, integrity invariant #11 verifies that order against the in-memory value, and
  `serializeCanonical` writes the normalized one — so a Document could satisfy the sort
  invariant and land on disk violating it. The two spellings of `é` sort on opposite sides of
  `z`, so this is an inversion, not a near-miss.

  The rest are comparisons where one side is normalized and the other is not. That is worse
  than neither being normalized, because it turns a match into a miss:

  - `signature.inputs[].name` is compared against a call's head segment to decide that a
    parameter shadows a Symbol of the same name. A miss emits an edge to an unrelated Symbol,
    which then carries effects through propagation.
  - `ImportEdge.namespaceBinding` / `symbols[]` / `source` decide import-scope resolution. A
    miss puts the call in the `no-match` diagnostic bucket instead of `external` — the state
    that sends a reviewer looking for a typo that does not exist.
  - The `suppress` / `keep` / `dropCallees` prefixes decide whether a call is dropped. A miss
    leaves nothing in the Document to trace it back from.
  - `components[].publicApi` is deduped and sorted at collection and compared across revisions
    by `@aburi/diff`, whose base side came off disk normalized. A mismatch reports a
    `publicApiChanged` for a component nobody touched.

  All of them are now normalized where they enter: the scan pipeline's plugin boundary,
  `buildDropCFilter`, `normalizePackagePath`, and the CLI's config-component path.

  **The rule now has one home.** `ir-schema.md` §1.2 states it — every string in a Document is
  NFC, why that is load-bearing for both ordering and identity, the entry points where it is
  established, and why it is NFC and not NFKC (compatibility folding rewrites text rather than
  respelling it, collapsing distinct ids and misquoting source). The explanation had been
  repeated across `canonical.ts`, `id.ts`, `workspace.ts` and their tests; those now reference
  the section. §1 no longer says "alphabetical" and "UTF-16 code unit" in the same breath, and
  §9.4 states the propagated-effect ordering that made `target` a sort key in the first place.

  **Invariant #19** makes it checkable on a Document read off disk: `source.file`,
  `effects[].target`, `calls[].target`, `components[].roots`, `components[].publicApi`,
  `workspace.managers[].roots` and both `dependencies[]` endpoints. Ids and `Symbol.name` are
  left to #17 — all three grammars are ASCII-only, so a non-NFC value fails the grammar first
  and reporting it twice would have the reader chase one string twice. Strings the Document
  quotes are excluded for the opposite reason: their spelling decides nothing, and normalizing
  a quotation would misquote it.

  Normalization violations now name both spellings by code point. They render identically by
  definition, so the old message showed a string that looked correct beside the claim that it
  was not. The Symbol id constructor's version of the same message was fixed with it.

- Updated dependencies [5c36d16]
- Updated dependencies [e2dab93]
- Updated dependencies [e7b886e]
- Updated dependencies [309f093]
- Updated dependencies [74aa475]
- Updated dependencies [fc8f3c9]
- Updated dependencies [630460f]
- Updated dependencies [f73eb46]
- Updated dependencies [4c2d5aa]
- Updated dependencies [060d7a5]
- Updated dependencies [a5ffc07]
- Updated dependencies [916eae2]
- Updated dependencies [74aa475]
- Updated dependencies [1e59445]
- Updated dependencies [459394f]
- Updated dependencies [c825c74]
- Updated dependencies [14d3aa7]
- Updated dependencies [8ce6ed4]
- Updated dependencies [4c16cad]
- Updated dependencies [6d3d390]
- Updated dependencies [c3654c3]
- Updated dependencies [4a4296e]
- Updated dependencies [0b39623]
- Updated dependencies [da20510]
- Updated dependencies [baa6857]
- Updated dependencies [b8763eb]
- Updated dependencies [cafd4b8]
- Updated dependencies [39ef5b9]
- Updated dependencies [667f9b7]
- Updated dependencies [54881d5]
- Updated dependencies [37715cd]
- Updated dependencies [722903a]
- Updated dependencies [dbdc8aa]
- Updated dependencies [836b05a]
- Updated dependencies [85ade16]
- Updated dependencies [14bdb6b]
  - @aburi/config@0.2.0
  - @aburi/core@0.3.0
  - @aburi/diff@0.3.0
  - @aburi/markdown-projection@0.3.0
  - @aburi/plugin-registry@0.3.0
  - @aburi/types@0.3.0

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

### Patch Changes

- f5cb552: Add `@aburi/framework-react`, a new framework plugin that classifies React
  sources into seven `framework:react:*` extKinds so React codebases (Vite / CRA
  / library authors — not just Next.js App Router) can be scanned by Aburi.

  Recognised shapes (first-match-wins in the order listed):

  - `framework:react:hook` — `/^use[A-Z]/` naming, with an extra `hook-call`
    `derivedBy` signal when the body calls another `use*` function
  - `framework:react:context` — `const X = createContext(...)` / `React.createContext(...)`
  - `framework:react:forward-ref` — `const X = forwardRef(...)` / `React.forwardRef(...)`
  - `framework:react:memo` — `const X = memo(...)` / `React.memo(...)`
  - `framework:react:provider` — PascalCase function whose returned JSX has
    `<X.Provider>` at its root
  - `framework:react:hoc` — `/^with[A-Z]/` naming
  - `framework:react:component` — PascalCase function whose body returns JSX
    (fallback)

  Detection is decorator-free: signals come from the symbol's name (leaf-of-qname
  regex), its `bodyNode` (tree-sitter walker looking for `jsx_element` /
  `jsx_self_closing_element` / `jsx_fragment`), and its `fullNode` (pre-order
  walk finding the outermost `call_expression` for the const-wrapper family). The
  plugin duck-types the tree-sitter node surface rather than depending on
  `web-tree-sitter` directly.

  `@aburi/lang-typescript`: extends `fileExtensions` and the internal
  `EXTENSION_GRAMMAR` map to accept `.js` / `.mjs` / `.cjs` (TypeScript grammar,
  permissively) and `.jsx` (tsx grammar, JSX-aware). This is what lets
  `@aburi/framework-react` classify React sources in plain-JavaScript codebases.

  `@aburi/cli`: `aburi init --with-suggestions` now maps a detected `react`
  framework to `@aburi/framework-react` alongside the existing `nestjs` /
  `nextjs` entries.

- 14bcd59: Settle what "no value" looks like in the IR, and make every writer say it the same way.

  `aburi.ir.v1` had two ways to spell an absent value and no rule for choosing between them. `SourceRange.startColumn` was written as an explicit `null`, `Signature.inferredThrows` had its key dropped entirely, and `Symbol.component` was never written at all — three conventions inside one document, none of them stated anywhere. Consumers absorbed the cost: `Symbol.component` and `Symbol.signature` each forced a `x === null || x === undefined` check at every read site, because a field that can be absent _and_ null has three states standing in for two meanings.

  Those checks stay. Writers are now consistent, but a document written before that cannot be rewritten, and `aburi diff` reads a committed IR as its base — so the reader half of the rule ("an absent Class A key reads as `null`") is what carries compatibility, and every `?? null` in the core, diff and projection packages is that rule's implementation rather than clutter to be cleaned up. A regression test now pins it: an IR with the keys stripped still validates, still passes the integrity check, and still diffs clean against one that has them.

  `ir-schema.md` §1.1 now fixes the rule, and the classification follows mechanically from the declared type rather than from anyone's judgement: a nullable optional is **Class A** — the writer always emits the key, carrying `null` when there is no value, and a reader treats an absent key as `null`. A non-nullable optional is **Class B** — the key's presence is itself the signal, so the writer omits it rather than substituting `[]`, `false`, or `null`. Every optional property in the schema now states its class in its `description`, which reaches plugin authors as JSDoc on the generated types, and a test fails on any future optional that lands without one.

  The writers that disagreed with the rule now follow it. `Symbol.component` and `Component.description` are emitted as explicit `null`, so a detected Component and a configured one have the same shape. Two output changes come with that, both in `@aburi/cli`: every Symbol gains `"component": null` and every Component gains `"description": null`, and a config-declared Component **loses** `publicApi` / `frameworks` when they are empty, where it previously wrote `[]`. Fingerprints, dependencies and stats are byte-identical either way. A config entry that omits `languages` now falls back to `["ts"]` as detection already did, instead of writing an `[]` that the IR schema rejects.

  `SymbolCandidate.source` is typed as the new `WrittenSourceRange`, which requires both column keys. A language plugin that builds a `SourceRange` without them no longer compiles. This is the one breaking change here, and it is deliberate: `serializeCanonical` drops `undefined` properties, so an omitted column is invisible in TypeScript and visible only in the emitted bytes. Plugins that already write `startColumn: null, endColumn: null` — as the in-tree TypeScript plugin does — need no change. The read-side `SourceRange` stays optional on purpose, because an IR loaded off disk may predate the rule and must remain representable.

- efe3cbd: Bound every LSP write so a stalled pipe or a dead server cannot park the
  enrichment pass.

  `createLspClient` raced every request against a deadline but awaited its four
  notifications — `didOpen`, `didClose`, `initialized`, `exit` — unguarded.
  JSON-RPC treats a notification as fire-and-forget, but the write still awaits the
  transport, so backpressure on a stdio pipe stalls it exactly the way it stalls a
  request. `didOpen` was the load-bearing case: it precedes the file's first
  request and therefore precedes every `fileBudgetMs` check the pass makes, so a
  stalled open meant the per-file budget could never fire and the scan sat on that
  one file indefinitely.

  Notifications now reuse the budgets the caller already has rather than adding a
  knob of their own — `schema/aburi.config.v1.json` and the generated config types
  are unchanged, and no new threshold had to be guessed at:

  - `didOpen` is bounded by `fileBudgetMs`. An open that spends the whole budget
    has left nothing for the enrichment it exists to enable, so the budget is
    already the right ceiling; exceeding it is an ordinary per-file fallback. The
    pass also re-checks the budget immediately after `didOpen` returns, so an open
    that came back healthy but slow no longer gets to issue a `documentSymbol`
    request the budget cannot pay for.
  - `didClose` is bounded by `requestTimeoutMs` — a single small write with no
    enrichment riding on it, where giving up sooner starts the next file sooner.
    A failure is logged at debug level instead of being swallowed whole; it cannot
    change what the file produced, so it moves no counter and escalates nothing.
  - `initialized` is bounded by `initializeTimeoutMs`, and a write that never
    lands now fails `initialize` rather than returning a handshake that never
    completed. It draws the full budget rather than the request's remainder, so a
    wholly unresponsive server can cost two `initializeTimeoutMs` before its
    language is disabled — 20 s at the default, where it was 10 s.
  - `exit` is bounded by the 1 s shutdown grace period that `shutdown` already
    used for its request and its SIGKILL timer, now a single named constant.

  Writes addressed to a server already known to have exited fail immediately with
  `server-disconnected`, notifications included. Previously only `request` did
  this: `didOpen` returned quietly, so after a server crash every remaining file
  was opened against a dead pipe, failed its single `documentSymbol` request
  (one short of the three needed to escalate), and was counted in `filesEnriched`
  with nothing enriched in it. Because the per-file streak reset on each such
  file, the language was never disabled and the CLI — which warns only on
  `filesFellBack > 0` or a disabled language — printed nothing at all. A crash
  mid-scan now falls back per file and disables the language after five, which is
  what makes the degraded run visible.

  `LspClient.didOpen` / `didClose` take a `timeoutMs` argument — matching
  `request(method, params, timeoutMs)` — and return `LspFailure | null` instead of
  `void`. `null` rather than `undefined` is what makes the contract enforceable:
  an implementation cannot claim a write succeeded by falling off the end of a
  function, which is precisely the bug fixed above. Timing counters are untouched:
  a notification is not a request, so `requestsIssued` / `requestsTimedOut` /
  `requestsFailed` keep their meaning and a failed `didOpen` surfaces as
  `filesFellBack`.

  Two unbounded waits one layer down are closed with the same reasoning.
  `SpawnedServer.killAfter` awaited the child's exit with no deadline, so a
  process wedged in uninterruptible I/O — which does not answer SIGKILL either —
  pinned `shutdown` forever; it now returns after at most two grace periods
  whether or not the child was reaped. And `EnrichmentInput.now`, declared as the
  injectable clock but never actually read, is now what the per-file budget goes
  through, defaulting to `performance.now`: the budget measures elapsed time, and
  a wall clock stepped backwards by NTP would make it unable to fire, reopening
  the hang from another door.

  `@aburi/cli` reads `ABURI_LOG_LEVEL`. It was parsed into `AburiEnv.logLevel` and
  then dropped, while the scan logger hard-coded `debug` and `info` to no-ops —
  so a debug line was unreachable in the shipped binary no matter what the user
  set. Default output is unchanged (`warn` and above); `ABURI_LOG_LEVEL=debug` now
  reaches the passes that emit at that level, the degraded-`didClose` line among
  them.

  `docs/design/lsp-enrichment.md` gains the notification bounds in §4.4, states in
  §6.1 that a `didOpen` which exceeds its bound or addresses a dead server is a
  per-file fallback (and names `filesFellBack`, replacing a reference to an
  `lsp-degraded` marker that never existed in the code), and adds test criteria
  LE19–LE23.

- Updated dependencies [b2f4382]
- Updated dependencies [df2f3ec]
- Updated dependencies [57064a8]
- Updated dependencies [2c5366d]
- Updated dependencies [14bcd59]
- Updated dependencies [efe3cbd]
- Updated dependencies [be40074]
- Updated dependencies [c913783]
- Updated dependencies [f56e21b]
  - @aburi/core@0.2.0
  - @aburi/diff@0.2.0
  - @aburi/markdown-projection@0.2.0
  - @aburi/types@0.2.0
  - @aburi/config@0.1.1
  - @aburi/plugin-registry@0.2.0

## 0.1.0

### Minor Changes

- 15e3e49: Add the Aburi command-line entry — `@aburi/cli` — that wires `@aburi/config`, `@aburi/core`, `@aburi/diff`, and `@aburi/markdown-projection` into the commands defined in `docs/design/cli-spec.md`. Ships with a `bin/aburi.mjs` shim and a testable `runCli(argv)` surface so integration tests can drive the CLI without spawning a subprocess.

  ### Commands
  - **`aburi init`** — autodetect the workspace root and every JS/TS Component, write an `aburi.json` (or `--output <path>`) with the discovered `languages` / `frameworks` / `components`. Refuses to overwrite unless `--force`. `--with-suggestions` appends JSONC install comments (`pnpm add -D @aburi/framework-nestjs`) for every framework that has a first-party plugin.
  - **`aburi scan`** — resolve config → load plugins → run `@aburi/core` `scan` → write `out/aburi.ir.json` + `out/workspace.md` + `out/components/*.md`. Respects `--format json|md|both`, `--no-json` / `--no-md` shortcuts, `--compact`, `--ignore <glob>` (repeatable), `--no-respect-gitignore`, `--no-timestamp`. Parse errors, effect-classify timeouts, and discovery-time skips surface on stderr so a scan that silently ate 50 broken files still leaves a visible signal.
  - **`aburi diff`** — two dispatch paths (§6):
    - `<base>..<head>` — `git rev-parse --verify` is run against BOTH refs (a mistyped head no longer silently degrades to a "current tree vs base" diff), the shallow-repository guard fires, then `git worktree add --detach` materialises the base and `runScan` executes inside it. The head is always scanned from the working tree (the head ref label is used only for the report). Cleanup runs in `finally`, and every intermediate scan output lives under `mkdtemp` so the user's repo stays clean even if the run aborts. Rename collection failures warn on stderr instead of silently degrading `moved` results into `removed + added` pairs. A missing `git` binary produces a distinct install-git error instead of the "ref not found" false alarm.
    - `--base <ir.json> --head <ir.json>` — parses two IR files and jumps straight into `buildDiff`.
  - **`aburi explain`** — three-arm dispatch (§7.2): full Symbol id (contains `#`) → direct lookup, file path (contains `/`, exists on disk) → all Symbols in the file, otherwise → case-sensitive substring match on `Symbol.name`. Ambiguous substring hits exit 2 with the candidate list on stdout.

  ### `--fail-on` CI gate

  Comma-separated clause list supporting every taxonomy the design (§6.7) calls out:

  - Status tokens: `added` / `removed` / `changed` / `moved` / `moved+changed` / `dropped-toggled`.
  - Direction subtypes: `dropped-toggled:to-dropped` / `dropped-toggled:to-kept`.
  - Delta axes: `api-changed` / `logic-changed` / `syntax-changed`.
  - Optional threshold: `<token>:>N` fires only when observed count exceeds `N` (strict `>` semantics; other comparators reserved for a future extension).

  The parser is exhaustive — unknown tokens, unsupported comparators, non-integer / negative thresholds, and an **empty** `--fail-on` value (from an unset shell variable) all throw `FailOnParseError`. A silently-empty gate would let regressions through with a green exit code, so `--fail-on ""` is treated as a configuration mistake, not "gate disabled". `FailOnParseError` maps to `EXIT.INPUT_ERROR` (not runtime) so a grammar typo does not masquerade as a runtime bug. Evaluation returns the first triggered clause so the CI log stays tight; a triggered clause maps to `EXIT.GATE`.

  ### Exit codes (§9)

  `EXIT.SUCCESS (0)` / `EXIT.RUNTIME (1)` / `EXIT.INPUT_ERROR (2)` / `EXIT.GATE (3)`. `CliError` carries a code that the driver maps to one of these; `commander`'s help / version paths are pinned to `SUCCESS`. `runCli()` never calls `process.exit` — it returns the code so the test suite can drive it with captured streams.

  ### Plugin loader

  `loadPlugins({config, workspaceRoot, importModule?, syntheticPlugins?})` resolves every `PluginRef` in `config.{languages,frameworks,effects}`:
  - Bare manifest name (`effects-prisma`) → `@aburi/effects-prisma` package.
  - Scope-prefixed (`@scope/pkg`) or path-like → verbatim package id.
  - Relative (`./plugins/x.mjs`) → resolved against the workspace root as a `file:` URL.

  Each imported module is scanned for a `default` export, then `plugin`, then any top-level export whose value has a `manifest` field with `name` + `type` strings. The routed plugin's declared `manifest.type` must match the bucket it was listed under; a mismatch throws a `CliError("plugin-error")`. Framework-hint synthetic manifests from `@aburi/config` are registered too so hint-declared vocab is available without a physical plugin package.

  ### Public API

  `runCli`, `runInit`, `runScan`, `runDiff`, `runExplain`, `loadPlugins`, `parseFailOn`, `evaluateFailOn`, `evaluateClause`, `formatTriggered`, `readEnv`, `createLogger`, `CliError`, `EXIT`, plus supporting types.

  ### Tests

  46 tests across `test/{env,fail-on,plugin-loader,run,init,diff-fs,explain}.test.ts` cover the CL1..CL18 verifiables reachable without a live plugin runtime: `--version` / `--help` / unknown command routing, argv validation for `aburi diff` (CL10), `--fail-on` grammar and all comparator + status-token combinations, plugin-loader routing / bucketing / mismatches, `init` file-handling (CL4 / CL5), `runDiff` file-mode + `--fail-on` gate → `EXIT.GATE`, `explain` ambiguous substring → `EXIT.INPUT_ERROR` (CL11).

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

- 596a347: Add `@aburi/github-action` — a composite GitHub Action that runs `aburi diff` on a
  pull request and upserts the resulting Markdown as a hidden-marker PR comment.

  ### Runtime shape
  - **Composite action** (`action.yml`). Consumers reference it via
    `uses: kage1020/Aburi/packages/github-action@<tag>`. The `@aburi/cli` binary is
    resolved through `pnpm dlx @aburi/cli@<version>`, so the CLI version is pinned by the
    workflow author rather than the action tag — a policy that lets us ship CLI patches
    without cutting a new action release.
  - **Steps**: input validation (`comment: true` requires markdown output) →
    refspec resolution (input `refspec` overrides; otherwise fall back to
    `pull_request.base.sha..pull_request.head.sha`) → `pnpm/action-setup` +
    `actions/setup-node` → `pnpm dlx @aburi/cli@<version> diff …` → PR-comment upsert
    via `actions/github-script@v7` → CLI exit-code propagation.
  - **Exit-code propagation**: the diff step captures the CLI's status without failing
    the step so the comment upsert can still run when `--fail-on` fired (exit `3`); a
    trailing step then re-exits with the captured code, so a triggered gate fails the
    PR check _and_ leaves the Markdown comment on the PR for the reviewer.
  - **Comment step guard**: the upsert only runs when the CLI exits with `0` (clean) or
    `3` (gate triggered) — the two cases where the CLI actually produced `diff.md`. On
    `1` (runtime) / `2` (input) the comment step is skipped so a missing artefact
    cannot bury the CLI's real failure inside a secondary `ENOENT`.

  ### Artefact filenames

  The action reads `diff.json` / `diff.md` from the CLI output directory. To keep those
  literals in sync with the CLI without silent drift, `@aburi/cli` now exports
  `DIFF_JSON_FILENAME` and `DIFF_MD_FILENAME` from a new `packages/cli/src/artifact-paths.ts`
  module (used by `runDiff` and imported directly by the action's parity test). Renaming
  either artefact on the CLI side now fails the github-action test at CI time instead of
  producing a green build that ENOENTs at runtime — this is why the change is packaged
  as a patch bump for `@aburi/cli` as well.

  ### Two comment-upsert implementations, one marker

  The composite action's `github-script` step and the exported `upsertPullRequestComment`
  helper are separate implementations that share the marker string
  `<!-- aburi:diff-comment -->` — a test asserts that the marker literal is identical in
  `src/comment.ts` and `action.yml`. The action step uses `github.paginate` from octokit;
  the helper uses raw `fetch` with GHES support. Neither invokes the other:

  - **`action.yml` github-script step (runtime)** — the code that actually runs inside
    the workflow. Uses `github.paginate` to walk the PR comment list, matches by marker,
    short-circuits on byte-equal body, otherwise PATCHes or POSTs. Not directly unit-testable;
    the manifest test proves the step is wired correctly (guarded by
    `inputs.comment == 'true'` + exit code, embeds the shared marker literal).
  - **`src/comment.ts` (`upsertPullRequestComment`, programmatic API)** — an exported
    library helper for callers who want to post Aburi-style diff comments outside the
    composite action (bespoke workflows, downstream tools). Uses raw `fetch` with an
    injectable `apiBase` for GitHub Enterprise Server. `buildApiUrl` normalises the base
    so a `/api/v3` mount path is preserved (a naïve `new URL(absolute, base)` would drop it).
    Full fake-fetch coverage in `test/comment.test.ts`.

  ### Silent failure eradication
  - **Byte-equal short-circuit**: when the existing comment body already matches, the
    action returns `unchanged` and skips the PATCH request — no notification bump on
    no-op re-runs.
  - **API errors are loud**: every non-2xx response from the GitHub REST API throws with
    the operation label, status code, and a 400-char response snippet — a token scope
    typo is loud rather than silent-drop-then-green.
  - **Non-array list response** (contract violation from the API) throws instead of being
    treated as "no comments".
  - **Missing `id`/`body`/`html_url`** in a create/patch response throws instead of
    writing back an invalid outcome record.

  ### Public API

  `upsertPullRequestComment`, `ensureMarker`, `ABURI_COMMENT_MARKER`, and the option /
  outcome types are re-exported from `@aburi/github-action` for callers who want to post
  Aburi-style diff comments programmatically without invoking the composite action.

  ### Inputs / outputs

  Inputs: `version` (default `latest`), `refspec`, `fail-on`, `config`, `output-dir`
  (default `out`), `format` (default `both`), `working-directory`, `comment`
  (default `true`), `token` (default `${{ github.token }}`), `node-version`
  (default `24`), `pnpm-version` (default `10`). Outputs: `diff-json-path`,
  `diff-md-path`, `cli-exit-code` (`0` clean / `1` runtime / `2` input / `3` gate or
  plugin — matches `packages/cli/src/exit-codes.ts`), `comment-id`, `comment-action`
  (`created` / `updated` / `unchanged`).

  ### Tests
  - `test/comment.test.ts` (14): `upsertPullRequestComment` create / update / unchanged
    / pagination / GET-error / POST-error / PATCH-error / null-body responses on POST +
    PATCH / bearer token / GHES apiBase / non-array response rejection.
  - `test/action-yml.test.ts` (12): required inputs and defaults, `pnpm dlx` command
    shape, comment step guarded by `inputs.comment == 'true'` + `cli-exit-code`, marker
    parity between YAML and `comment.ts`, exit-code propagation step, output
    declarations, refspec fallback rejecting non-PR events, `comment=true + format=json`
    validation, filename parity with `DIFF_JSON_FILENAME` / `DIFF_MD_FILENAME` from
    `@aburi/cli` (so a CLI-side rename fails here), exit-code table wording.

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
- Updated dependencies [0445f93]
- Updated dependencies [8510fb1]
- Updated dependencies [969c4eb]
- Updated dependencies [f8598d1]
- Updated dependencies [121c177]
- Updated dependencies [7a6cfeb]
- Updated dependencies [115be7a]
- Updated dependencies [405dcfa]
- Updated dependencies [358f76f]
  - @aburi/types@0.1.0
  - @aburi/plugin-registry@0.1.0
  - @aburi/config@0.1.0
  - @aburi/core@0.1.0
  - @aburi/diff@0.1.0
  - @aburi/markdown-projection@0.1.0
