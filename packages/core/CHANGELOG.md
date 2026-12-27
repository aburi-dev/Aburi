# @aburi/core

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
- db075e8: **framework-koa** is new: it reads Koa apps, the routers of `@koa/router` and `koa-router`, their routes, middleware and mounts (`routes()`, `koa-mount`, `koa-compose`, `koa-combine-routers`, `koa-route`), and the functions that register on an app or a router they are handed or make. Each route is declared at the path it is served at, through every prefix and mount across files, and names the middleware ahead of its handler.
  
  **framework-astro** is new: it reads the endpoints under `src/pages`, the site's middleware with what `sequence()` composes, and the actions `src/actions` holds, each endpoint and action at the path it is served at, with the functions of the app's own it is wrapped in as its middleware. `.astro` files are not read.
  
  `aburi init` writes them for a package that depends on `koa` or `astro`, with `effects-node` beside both and `effects-fetch` beside Astro's. `aburi diff --fail-on middleware-removed` reads what guarded a route of the two: a Koa app's or router's `use`, an entry of an Astro `sequence(…)`, and the wrapper of an endpoint or an action.
  
  **lang-typescript** makes a Symbol of its own of a top-level `router.del("/users/:id", handler)` and `router.redirect("/old", "/new")`, as it does of a `router.get(…)`. Both were part of `<module>`.
  
  **core** exports `valuesReturnedBy`, what a function's own statements return, `statementsRunBy`, those of the blocks it holds among them, and `isInlineFunction`. What `wrapperName` asks of each argument is told its position too.
  
  **framework-hono** no longer exports `HonoImports` and `honoImportsOf`, which nothing but the plugin read. **framework-sveltekit** shares its reading of `sequence()` and of `actions` with the new plugins; what a scan records of it is unchanged.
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
- c166827: The options of a middleware are part of its name, so changing one is a logic change. `cors({ origin: "https://app.example.com", credentials: true })` was `cors(…)`, and rewriting its `origin` to `"*"` or a rate limit from 5 to 5000 was listed under Other code changes, where `--fail-on logic-changed` does not look. The name now holds what the middleware is handed: `cors({ credentials: true, origin: "*" })`. It is composed from the syntax tree, with an object's members in key order and strings in double quotes, so a formatter, a comment or two keys swapped change nothing. A function among the options is `…`, since its body is read as code of the route. The report cuts a name past 200 characters around the option that changed.
  
  A route handler, page, data function or server action in Next.js, a route module's export in React Router, a `load`, handler, action or hook in SvelteKit, and a Nitro route name the functions of your own they are wrapped in, each with its options: `export const POST = withAuth(async (req) => { … }, { role: "admin" })` lists `withAuth(…, { role: "admin" })` as its middleware. Handing the wrapper another role is a logic change, where it was a change of syntax. In Next.js, React Router and SvelteKit a function handed to a wrapper by name (`withAuth(listUsers)`) is called by the symbol too, so its effects reach the route.
  
  `@aburi/core` exports `wrappingOf` and `wrappingOfDeclared`, which give a framework plugin the names of such wrappers and the calls that go with them, and `wrapperName`, `curriedArguments`, `heldValue` and `canonicalNumber`, which read one call, one binding and one number.
  
  The stored `logic` fingerprint of a symbol with such middleware moves, so a diff against an IR an earlier release wrote reports those symbols as changed once.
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
- a80e796: **framework-react-router** declares what a route module serves: its `loader` answers `GET` and its `action` `POST`, `PUT`, `PATCH` and `DELETE` at each path the route config or the module's file name routes it at. A `fetch("/shop/orders/42", { method: "POST" })` gets an edge to the `action`, and a data function whose file route moved to another URL is an API change that shows both.
  
  The route config is a Symbol of its own, `framework:react-router:routes`, whose `middleware` lists each path with the modules a request to it goes through (`"route /orders/:id" shell order`). A route moved to another URL in `app/routes.ts`, taken out of it, or put under another layout was in no section of the report; it is now a logic change of the config.
  
  **lang-typescript** reads a default export written as an array (`export default [ … ]`) as the `const` `<default>`, as it reads one written as an object or a call, with the functions written in it as its bodies. An edit to such a file, a route config or an ESLint flat config, moved no Symbol. Against a stored IR each is reported added once.
  
  **core** exports `routePathsOfSegments`, the paths a route of literal, parameter and optional segments is served at.
- 347a0d6: Five plugins read what a program asks another service for, where the call was a name with no effect: `@aburi/effects-supabase` (tables, storage, edge functions, users and channels), `@aburi/effects-aws` (the command a client of the AWS SDK is sent, version 2 included), `@aburi/effects-stripe` (any method of any resource), `@aburi/effects-socketio` (what a server, a room or a socket emits) and `@aburi/effects-mail` (Nodemailer, `@nestjs-modules/mailer`, Resend, SendGrid, Postmark and Mailgun). Each records the keys a call is handed, so a `delete` that loses its filter, a charge that loses its idempotency key and a message no longer kept to a room are logic changes. `aburi init` lists each for a workspace that depends on one of those packages, ahead of `effects-drizzle`, `effects-prisma` and `effects-sql`, whose rules would claim some of the same calls.
  
  `@aburi/effects-fetch` reads `got` and `ky`, their method names and the instances they extend, and records `searchParams` beside the query options it already did.
  
  The core vocabulary gains `storage.read`, `storage.write` and `email.send`.
  
  An effects plugin is told what a construction an argument is, or names, is handed (`constructionArgs`): `new PutObjectCommand({ Bucket: "a" })` for `s3.send(command)`. The call that made a receiver now says what it is a member of (`receiverRootType` and `receiverRootCall`), `receiverRootCall` names a call written in place as well, and `receiverRootAwaitedCall` the one whose promise gave what a receiver is a member of, and a model of `@aburi/plugin-registry/library-calls` may say by a function (`unlisted`) what a member it does not list gives back. There a chain that starts from what another package's function gives, or from a name of another package's type, is no longer placed by that name.
  
  A call of what the workspace declares by the path it writes, `billing.charge()` beside `import * as billing from "./billing"`, reaches an effects plugin marked `workspaceMember`, so a function of yours in a module called `stripe` is a call of yours.
- d032b6a: `@aburi/effects-node` reads what a program asks of Node.js itself: files (`fs.read`, `fs.write`), child processes (`process.spawn`), `process.env` and `import.meta.env` (`env.read`, `env.write`), `process.exit` and signals, `node:http` and `node:https`, timers, the clock, random values and WebSockets, also through `fs-extra`, `execa`, `zx`, `cross-spawn`, `dotenv` and `ws`. `aburi init` lists it for a workspace that runs on Node.js. Until now no plugin emitted these ids, so writing a file or running a shell command was an unnamed call in the report, and reading `process.env` was not in it.
  
  `process.spawn`, "Child process started", is a new id of the core vocabulary.
  
  A request made through `http.request` or an options object with a numeric `port` names it: `@aburi/lang-typescript` gives a plugin an object literal's numbers beside its strings.
  
  An effects plugin can now classify a member of the platform that is read or assigned rather than called, through an optional `classifyAccess`. `@aburi/lang-typescript` lists them (`process.env.PORT`, `const { PORT } = process.env`, `delete process.env.PORT`), and `suppress` and `keep` name one as they name a call.
- a80e796: **framework-fastify** declares the URL each route is served at, through the prefixes of every file that registers its plugin. A plugin in `routes/users.ts` registered with `{ prefix: "/users" }` by a file the server registers with `{ prefix: "/v1" }` has `GET /v1/users/{id}` in its `routes`, a `fetch` of that URL gets an edge to it, and a prefix changed in either file changes it. Plugins are followed through an import, `import("./users")`, `require("./users")`, `module.exports`, `fastify-plugin` and a call that hands a function the instance (`registerUsers(app)`).
  
  What registers a plugin by reference names it in its `middleware` after its full prefix (`"register /users" users`) and with whatever else its options hand it (`"register" rateLimit, { max: 100 }`), so taking a plugin out, moving its prefix or raising the limit is a logic change of the code that registers it. Against a stored IR each such registration is reported changed once. A function that makes the instance itself (`function build() { const app = Fastify(); … }`) is classified `framework:fastify:factory` and read as a plugin is, and a path or a prefix named by a `const` string is read as that string.
  
  **core** exports `loadedModule`, the module a `require(…)` or an `import(…)` loads, and the readings of what a function's own scope binds (`callsRunBy`, `namesBoundIn`, `namesDeclaredBy`).

### Patch Changes

- Updated dependencies: `@aburi/types@0.13.0`

## 0.12.0

### Minor Changes

- a719aff: A function or a class a top-level statement assigns to a member is now a Symbol of its own: `res.json = function json(obj) {…}` is `res.json`, `Foo.prototype.run = …` is `Foo.prototype.run`, `exports.parse = …` is `exports.parse`, and `module.exports = function createApp() {…}` is `createApp`, or `<default>` when it is anonymous. Before, every such function's rules, calls and effects were the file's one `<module>`'s, so on a CommonJS module, or on any file that builds an object or a prototype by assignment, a report could name neither the method an edit changed nor its line. What CommonJS exports is `public` and carries the export it stands for, so `--fail-on-scope exported` counts it and an import or a `require` of it resolves, as does a call of `exports.parse()` inside the file. A member written to an `exports` the module does not end with, `exports.parse = …` in a file that also writes `module.exports = create`, is `internal` and no export, since `require()` never gives it.
  
  A binding whose initializer assigns its value on the way, `const parse = exports.parse = (s) => {…}` or `var app = exports = module.exports = { init() {…} }`, is read by the value at the end of the chain. The function's or the object's body was in no Symbol before.
  
  `@aburi/framework-next` classifies a function component's `Page.getInitialProps = async (ctx) => {…}` as `framework:next:data`, as it does a class's static one. `@aburi/types` exports `ASSIGNED_MEMBER_DERIVED_BY`, the `derivedBy` entry these Symbols carry, and `OBJECT_METHOD_DERIVED_BY`, which those on an object literal carry beside it. `@aburi/core` exports `pathWithinExports`, what a path reads off a CommonJS module's own exports.
  
  Compared with a stored IR, each function or class assigned to a member reports as added once, a binding whose initializer assigns its value as changed, with the methods of an object it holds as added, and `<module>` as changed or removed.
- c606bf3: A binding holding a function now carries what it is declared with in its normalized string: its `let`, `const` or `var`, its type annotation, and the assertions its value is read through to the function (`as T`, `satisfies T`, `!`), the last also on a class field's or an object entry's function. The function's own signature reads none of these, so `export const h: (a: number) => number = (a) => …` → `(a: string) => number`, `(…) as ByNumber` → `as ByString` and `export let k` → `export const k` moved no fingerprint and the diff left them out. Each is now a syntax-only change. The keyword is what tells such a binding from a function declaration of its name, so rewriting `export function f() {…}` as `export const f = () => {…}` is now a syntax-only change too, which `--fail-on syntax-changed` counts. Every binding holding a function carries its keyword, so a stored IR reports each such binding as a syntax-only change once, as it does a field's or an object entry's function behind `as`, `satisfies` or `!`.
  
  `@aburi/core` exports `VALUE_WRAPPER_TYPES`, the node types `unwrapValue` reads a value through, which lang-typescript reads a holder's assertions by.
- 2937bd0: Renaming a parameter inside a type no longer reads as an API change. `cb: (x: string) => void` → `cb: (item: string) => void`, a tuple's label, an index signature's key, a method's parameter in an object type, and a parameter a TypeScript return type reads by name (`(a: Pet): a is Cat` → `(pet: Pet): pet is Cat`) moved the `api` fingerprint and tripped `--fail-on api-changed`, although no caller can tell the two apart; in a parameter's type each is now a syntax-only change. Go's function types (`func(ctx context.Context) error`) and Rust's function pointers (`fn(id: i32) -> bool`) are read the same way.
  
  A signature carries the reading the fingerprint hashes in a new optional field, `positionalTypes`: for each type that names a parameter, the `type` as recorded and the `positional` one without the names. `@aburi/types` exports `typeByPosition`, which gives it. The diff compares types by it when it pairs a renamed symbol by its signature and when it explains a logic change by a renamed parameter.
  
  Compared with a stored IR, each symbol whose signature names a parameter in a type reports an API change once.
- 89a474d: **effects-axios** records a call of an axios instance as the request its config asks for: `api({ url, method })` beside `const api = axios.create()`, beside an import of a module that makes `api`, as in `request({ url: "/login", method: "post" })` over a shared `utils/request`, and `this.api(config)` on a field declared as `AxiosInstance`. It records requests through the instance NestJS's `HttpService` hands on too, `this.http.axiosRef.get("/cats")` and `this.http.axiosRef(config)`. A stored IR reports these as effects added once, on the Symbols that make the calls and on their callers.
  
  `CallCandidate` gains `calleeType` and `calleeCall`, optional and set by lang-typescript: the type a called name or field is declared with, and the call whose result is called. `ImportEdge.values` holds what an imported name holds for a call of the name itself, not only for one through its members.
- 32807e6: A call to a function that moved file or was renamed in the same change is no longer reported as changed in its caller. The callee's new id read as a new resolution, so an untouched call was written as `# now resolves to reasonOf`, or as removed and added where its line had moved or it was written with the new name, a function's call to itself included. An effect propagated from such a function reads the same way. `symbolIdParts` of `@aburi/core` splits a Symbol id, and `computeSymbolDelta` takes the ids the pairing gave as an optional fourth argument.
- ff35804: What effect plugins got wrong on a file is reported when a later plugin call throws and withdraws the file. A `classify()` that threw or overran its budget was counted in `stats.effectClassifyFailures` or `stats.effectClassifyTimeouts` only while the file stayed in the IR, so a plugin that failed on every call of a file could go unmentioned beside the one that ended it. This holds for a scan on worker threads too, where a result that cannot be sent back keeps what can.
  
  `@aburi/core` exports `EffectPluginFaults`, the two lists together. `runFilePipeline` takes both in its input and fills them, as it does `treeReleaseFailures`, so a caller has them whether or not the file's result returns.
- d165e36: A declaration a CommonJS module exports by its name is an export. In `const router = express.Router()` beside `module.exports = router`, or `function run() {…}` beside `exports.run = run`, the declaration was `internal`, so `--fail-on-scope exported` passed over it, and nothing led a `require("./router")` to it: an Express router written this way was mounted nowhere, and its routes were served under `*/`. It is now `public` and carries `assigned-member` and the export it stands for, as a function written in the assignment already did, and a call or a mount through `require` or `import` resolves to it. So is one hung on the exported value by its name, in `const api = { run }` or by `create.run = run`. An export assigned twice is the last one's, and in `const app = module.exports = create` it is `create`'s, no longer `app`'s. `module.exports = { run }` still leaves `run` `internal`.
  
  Compared with a stored IR, each such declaration reports an api change once.
- 977833e: A project whose name holds no ASCII letter or digit can be scanned, whether that is its manifest's `name` or, with none there, its directory's, such as `日本語プロジェクト`: its one Component has the id `root` and keeps that name, where `aburi init` and `aburi scan` used to exit 2. A directory whose name holds no letter or digit at all, such as `@`, gives the name `root` as well. A package below the root with such a name is still refused.
  
  Component ids keep the base letter of an accented one: a directory `café-app` is `cafe-app`, which was `caf-app`, and `Ünïcode` is `unicode`. A Component whose package or directory name holds such a letter changes its id once, so a diff against a stored IR reports it as removed and added. Write the old id under `components[]` in `aburi.json` to keep it.
- 2cc983e: An effect plugin is told what the workspace declares a receiver's type as. `CallCandidate.receiverTypeDeclaration`, and `receiverRootTypeDeclaration` for the type of what the receiver is a member of, is `class`, `type` or `value`, set by the scan, and `@aburi/types` exports it as `TypeDeclaration`.
  
  - `effects-mongoose` places `doc.save()` beside `let doc = new Cat(input)` by its name, at `medium`, where `Cat` names a value the scan cannot read: a `var` holding `mongoose.model(…)`, `mongoose.models.Cat || mongoose.model(…)`, a model a connection of the file's makes, or one a CommonJS module assigns its exports. An instance of a class, your own or another package's, is left alone.
  - `effects-trpc` no longer takes a class of your own for the client because its module imports a tRPC package: `this.session.user$.subscribe(…)` beside `session: Session`, whose module imports `TRPCClientError`, is not a `network.rpc`. A client the class holds under a name with a word `trpc` or `client` still is.
  - A call of a member a class gives a value that is no method (`insert = raw.insert.bind(raw)`) is handed to the effect plugins where the class extends another, as it was where it extends none.
- ebe4227: A scan no longer warns that a specifier "maps to no file the scan read" when a `package.json` at or above the importing file declares the package, or the specifier is a Node.js builtin. The warning is for a path alias the scan cannot read, but any project with its own `Logger` or `Client` that also imports one from a declared package got it on every scan.
  
  `resolveCallGraph` takes the test as `isKnownPackage`, and leaves the packages it names out of `foreignNamesakes`.
- db941f4: Source that nests thousands of levels deep no longer overflows the stack. A union of thousands of members, a string concatenated from thousands of lines, a long `&&` condition and a long `else if` chain each nest one level per term in the syntax tree, and the plugins read them one call per level, so such a file was withdrawn with every Symbol in it and `aburi scan` exited 3. The four language plugins now read a tree of any depth, and so do the Express, Hono, React and React Router plugins that classify what it declares.
  
  A long chain of calls is read once instead of once per call: a chain of 1,000 calls took a Go file 14 seconds, past the default `parseTimeoutMs`, and takes a tenth of a second. Resolving the calls of such a chain neither overflows the stack nor grows with the cube of its length.
  
  `@aburi/core` exports what the plugins read deep source with: `walkNodes`, a walk down a tree of any depth; `Descent`, `descend` and `resultOf`, for a walk that goes on with a level once what is below it is read; and `isStringValue`, whether an expression is a string however many `+` join it.
  
  What the IR holds of a file that was read before is unchanged, but for two things in Rust. A body that ends with a block or a `match`, a comment and then a `;` no longer has its last value read as what the function returns. An `if` whose block returns, panics or exits only from inside the value an inner loop's `break` carries (`break match it.next() { Some(v) => v, None => return 0 }`) is a `guard` rather than a `branch`.
  
  A Python annotation that joins names with an operator other than `|` (`a + b`, `Optional[A & B]`) names no type, where it withdrew the file.
- 6932c81: A framework plugin whose classification gives `derivedBy` entries, none of them under its own `derivedByPrefixes`, is refused as one emitting an undeclared `extKind` is: `aburi scan` ends with `vocab-undeclared` (exit 3) naming the plugin, the entries and the file, and with strict off (`--discover`) it keeps them and records them in `aburi-vocab-discovered.json` as a `derivedBy` item. The plugin guide has always asked for one such entry, but nothing checked it, so a Symbol could name another plugin, even one not loaded, as the one that classified it. A classification with no entry at all still passes.
  
  `VocabRegistry` gains `assertDerivedByDeclared(entries, byPlugin)`. A host that hands `scan` a registry without it is refused with `scan-registry-outdated`: update `@aburi/plugin-registry` together with `@aburi/core`.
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
- 565d05b: Express routes registered in a function are read. A function that registers on an app or a router it is handed (`export function registerRoutes(app: Express) { … }`, `export default (app) => { … }`) or makes itself (`createApp()`) is a `framework:express:registrar`. Its `middleware` names each route and `use` it registers with what guards it, `"delete /users/:id" requireAdmin`, it calls the handlers it names, and it serves its routes where the module hands it the app. Removing `requireAdmin` from such a route was reported as syntax-only, and `--fail-on logic-changed` passed it.
  
  A diff against a stored IR reports these functions as logic changes once, and the effects of the handlers they name as added. The impact report counts such a function as an entry point. A function that only hands the app on to another gains a `framework:express:handed:` entry in `derivedBy` and no extKind.
  
  For plugin authors: `@aburi/core` exports `declaredFunction`, the function a Symbol declares, `statementCall`, the call a statement makes, and `importBindsLocal`.
- 6d56acb: Nitro (Nuxt) handlers and SvelteKit `+server` handlers declare the endpoints they serve: `server/api/invoices/[id].delete.ts` is `DELETE /api/invoices/{id}`, and `src/routes/api/orders/[id]/+server.ts` serves `/api/orders/{id}` for each method it exports. A request a client in the workspace sends is joined to the handler that answers it, in the dependencies and the Slice View, `aburi explain` lists the routes, and `aburi diff` reports a handler whose file moved to another path as an API change.
  
  SvelteKit's `fallback` export and a Nitro file with no method suffix answer only the methods no other handler of the path is written for, so a `GET` is joined to the `GET` handler alone where there is one. A framework plugin declares such an endpoint with `fallback: true`, which the IR records on the route.
  
  Compared with a stored IR, such requests report as dependencies added; no fingerprint moves.
- 9c334e7: A scan passes over a graph view Aburi wrote wherever it stands in the workspace. Only the view under the run's own output directory was, so one written with `--output-dir reports`, left by an `output.dir` the config has moved since, or published under another name was read as JavaScript by the next scan: its `viewer.js` and data chunks became Symbols, and `aburi diff` against a commit reported them as added. A directory that holds an `index.html` carrying Aburi's marker beside a `viewer.js` is now passed over at any depth, with the directories a view is staged in: by `scan`, `watch`, `serve` and both sides of a ref diff, by the components `doctor` resolves, and by the language census `init` takes, which wrote `lang-typescript` into the config of a small Python workspace that held a view. An IR that recorded such a view's scripts loses them once. A directory whose `index.html` cannot be read is scanned as source, and a warning says so.
  
  `ScanOptions` of `@aburi/cli` no longer has `graphViewDir`, which named the one other directory whose view a scan passed over. Leave it out.
  
  `scan`, `detectComponents` and `discoverFiles` of `@aburi/core` take `passesOverDirectory`, asked of each directory the walk lists below the root with the names it holds. A rejection ends the walk, naming the directory.
- d165e36: A NestJS controller serves the routes it inherits. With `@Get("list")` on a `BaseCrud` that `@Controller("birds") class BirdsController extends BaseCrud` extends, the method served nothing, since its own class has no `@Controller`, and a request to `/birds/list` joined no handler. `BaseCrud.list` now lists the path of every controller of the workspace that has the method, in whatever file, and a controller that overrides it serves what the override's decorators say instead.
  
  A framework plugin says this with two new fields of a route declaration: an endpoint's `member`, for one an instance method serves wherever a class that is served has it, and a scope's `at`, the paths a class is served at.
- 89329bf: `aburi init` says when `ts` is a default rather than a finding: `languages: ts (none detected; the default)` in a directory with no source. The config it writes is the same.
  
  It also starts a `tsc` it finds and asks it to initialize as a language server. A TypeScript before 7 installs the command without the server, and was reported as found, with no `lsp install:` line under `--with-suggestions`. It is now named with the reason it is no server to turn on, and the line says what to install.
  
  `InitReport` of `@aburi/cli` gains `defaultedLanguages`, and each of its `languageServers` a `refusal`. `detectComponents` of `@aburi/core` answers `withoutLanguage`, the Components that hold no file of a language it knows.
- 32807e6: A Python parameter no argument is passed to by position, one after a bare `*` or after `*args`, and `**kwargs`, carries `keywordOnly: true` in `signature.inputs[]`. The report does not say that a parameter was put in front of one, since no caller's arguments shift. No fingerprint reads the field.
- 41d372b: A language plugin's `fileDropPatterns` now drop only the files of the extensions it claims. They were added to the walk's drop globs for every language, so loading `@aburi/lang-go`, whose patterns name every directory starting with `_` or `.` and every `testdata` directory, silently left `__tests__/`, `__mocks__/`, Next.js's `app/_components/`, Python's `_private/` packages and `.storybook/` out of the scan, with no warning, and calls into them unresolved. Go files there are still dropped; every other language's files are scanned again, and a stored IR of such a workspace reports them as added. Component detection's language census drops the same files. A directory only a language's patterns name is now listed, since other files in it are read, so one that cannot be listed ends the run as any other does.
  
  `@aburi/core` exports `languageFileDrops` (each language's patterns with its extensions), which replaces `languageFileDropPatterns`, and `languageDropMatcher`. `DiscoverOptions` and `WorkspaceFilterOptions` take them as `languageDrops` in place of `langDropPatterns`, and `DetectComponentsOptions` gains `languageDrops`; a caller that put the patterns in `ignore` still drops every language's files with them. `@aburi/types` documents `fileDropPatterns` as dropping the plugin's own files alone.
- 6d56acb: An unresolved call to a name the caller itself declares, a parameter or a local, carries `local: true` in the IR, and the Slice View no longer marks it as a call that may reach another Slice. `warn("…")` in a function that destructures `warn` from its options was flagged beside every changed function named `warn`. The key is optional and absent everywhere else, and a call through a local receiver (`repo.save()`) carries none, since its method may still be a Symbol's.
- 0c0cca3: The warning that a language falls back to the untyped tier says why, as `aburi doctor` does: the command, where it was looked for, the server's exit code and the first line of its stderr. A missing command was reported as `server not available`, and a server that exits at once as `enrichment for ts threw (Connection is disposed.)`.
  
  A server that exits in the middle of a scan disables its language at the file it was lost at, with one warning, rather than after four more files that each warned of a failed `didOpen`.
- 49a56c0: `aburi diff <base>..<head>` and `aburi serve` enrich both sides from the same language server. The base is scanned in a checkout with no `node_modules`, so a server installed as a dev dependency was found for the head alone, and calls only a server resolves (`this.save()` in a class that extends a mixin's result) were reported as `logic changed` in code nobody touched, unless the package manager had put `node_modules/.bin` on `PATH`. The GitHub Action and the MCP server always met this.
  
  - The server is looked for and started in the working tree, for every revision that is checked out.
  - While `lsp.enabled` is on, a checkout gets links to the working tree's installed packages, so the server resolves imports in it as it does in the working tree. A workspace package leads to the checkout's own copy.
  - Where one side still loses the server, or its checkout cannot be given the links, the language is left out of both sides and one warning says so, instead of the difference being reported as changes.
  - The links are removed before the checkout is. One that cannot be removed leaves its checkout in place, and a warning says how to remove it, since a git that follows the link would delete the installed package.
  
  `scan()` from `@aburi/core` and `runScan` from `@aburi/cli` take `withoutLspFor` and return `lspAnsweredLanguages`. `enrichWithLsp` takes the same as `withoutLanguages`, with `installedRoot`, and returns `answeredLanguages`. A `ServerFactory`'s third argument is the directory to start the server in: `installedRoot` when the scan has one.
- 0c0cca3: A scan that is stopped leaves no language server running. When `aburi serve` was told to exit, or `aburi diff` gave up on a side, in the middle of LSP enrichment, the scan's thread was ended before it could shut its server down, and a server that does not exit when its stdin closes outlived the run. The thread now shuts the server down first, without waiting for the answers it still owes, and whatever is left running once the thread has ended is killed.
  
  `scan` and `runScan` take `onLspServerProcess`, told of each language server's process as it starts and once it has ended. An aborted `signal` ends enrichment at once rather than before the next file.
- 565d05b: A file of a few thousand Express, Hono or Fastify registrations is scanned in time proportional to its length. Each registration used to read the whole module again, so past about 2,000 routes a file ran out of `parseTimeoutMs` and left the IR whole, with a warning and exit 3.
  
  For plugin authors: `@aburi/core` exports `oncePerModule`, which reads a module for the first of a file's Symbols and remembers the answer for the rest, and `oncePerFile`, the same for what needs no syntax node. `asSyntaxNode` no longer reads a node's `text`, `children` and `namedChildren` to check them, only that they are there.
- 6d56acb: A route handler whose file moved to another path is an API change. `app/api/orders/route.ts` renamed to `app/api/admin/orders/route.ts` holds the same code, so it was folded under Moved as "no semantic change" while every client of `/api/orders` got a 404. Such a pair is now `moved+changed` with `delta.routesChanged`, listed under API changes with its old route on a `-` line and its new one on a `+` line, and `--fail-on api-changed` counts it. A parameter's new name, a route group's directory or a mount prefix only one scan could read is no change of route, and a base that records no routes is not compared. Neither is a route the other scan may have been unable to place: a Symbol a framework serves at a path the scan could not find, as a tRPC router whose root imports it by an alias the scan cannot follow, carries the new `unplacedRoutes: true` in the IR. A pair that stayed where it was is not compared either: what moved its routes is the mount or the controller above it.
  
  A page (`page.tsx`, SvelteKit's `+page`, a React Router route module) declares no route, so one that moved is still a move. `@aburi/types` exports `changesApiOrRoutes`, which the report and the gate share.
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
- de3b658: A Python class method that returns `cls()` gives back a value of its class, so a method called on the result resolves. In `self.repo = Repo.create()`, `self.repo.save()` reached nothing, because `return cls()` read as a call of a parameter. `cls()` itself now resolves to the class, a class method annotated `-> Self` gives back a value of the class it is called on, and a name or an attribute that holds `cls()` has the class's type. An `Enum`'s class method reads the same way.
  
  An attribute that a `for` or a `with … as` binds besides its assignment no longer has the assignment's type, as a local has none: `self.conn.run()` could resolve to the wrong class.
  
  An attribute whose one assignment holds a call's result is read through that call, whatever function it calls, as a local already was. A method called on the result in place, `make().save()`, resolves where `make` is imported too.
- 977833e: The default `testFiles` names the test modules pytest and Django find: `test_*.py`, `*_test.py`, `conftest.py` and `tests.py`, and Cargo's `benches/` directories. Their Symbols carry `inTestFile`, `diff.md` lists their changes under Test files, and `--fail-on-scope non-test` leaves them out. A config that writes `"..."` in `testFiles` has the new patterns; one that copied the old list has to add them.
- af6d874: A request sent to another endpoint, or with another method, is now a logic change. The `logic` fingerprint reads the `protocol`, `method` and `path` of the request each locally detected effect sends beside its target, as the IR holds them, and the diff compares an effect with them, so `fetch(url, { method: "POST" })` → `"DELETE"` or `` `/api/invoices/${id}` `` → `` `/api/archive/${id}` `` lists the `fetch` effect as `modified`, files the Symbol under Logic changes and trips `--fail-on logic-changed`, where before it was a syntax-only change with no effect delta. A URL the core records no request for, one naming a host outside the workspace or one the source does not spell, stays out of both. Neither reads `servedBy`, which the routes of other Symbols decide, and `effectsReordered` follows the same sequence, so two requests on one target that trade places are a reorder. `@aburi/core` exports `canonicalLocalEffect`, a locally detected effect as `logic` reads it, and its types `LogicEffect` and `LogicRequest`.
  
  `diff.md` writes the endpoint beside an effect that sends a request, `network.http fetch → HTTP DELETE /api/invoices/*`, on its effect lines and its order lines. The `aburi explain` page names a protocol no producer wrote before as the IR holds it, where it printed `undefined`, and an effect whose request cannot be read writes no line in `diff.md`, as an effect missing its line does.
  
  `@aburi/types` carries the regenerated descriptions of `EndpointRequest` and `SymbolDelta.effectsReordered`.
  
  The `logic` fingerprint moves once for every Symbol whose effects carry a request, with no change to its source. An `aburi diff` against an IR an earlier version wrote reports them as changed; one that scans both sides with this version does not.
- ebe4227: `resolveCallGraph` draws the edge of a call handed to it already resolved, at its caller's confidence, as `reconstructCallEdgesFromIR` does. It counted the call as resolved and drew none, so a Document written from the result failed its own integrity check. A call resolved to a Symbol outside the ones handed over keeps its answer and draws no edge. A scan hands over no such call.
- a8d5b85: `aburi diff` keeps a route one Symbol when a parameter in its path is renamed along with its body or its middleware. A registration is named by its path, so `router.delete("/users/:id", requireAdmin, …)` edited to `router.delete("/users/:userId", …)` was a `removed` Symbol beside an `added` one, and the dropped `requireAdmin` showed on the removed side alone. Two Symbols of one file, or of a file git renamed, are now paired where they serve one endpoint, parameter names aside, and no third Symbol serves it. A route whose mount prefix no file says is paired only within the router or the class it is registered on. That holds for every framework whose plugin declares routes: a `.route(path)` chain that gained or lost its last method, which renames it, and a NestJS method renamed under its decorator are paired too. The rationale is `name-signature`, and the entry carries `throughRoutes`, the number of routes the two share. A path changed any other way, `/v2` in front of it included, is still one route removed and one added, unless a later stage pairs the two on their logic.
  
  `@aburi/diff` exports the stage as `matchStageServedRoutes`, and `@aburi/core` the prefix such a route opens with as `UNKNOWN_HTTP_PREFIX`.
  
  `diff.md` names the endpoint under the heading of an entry whose Symbol serves one, ``**Route**: HTTP `DELETE */users/{id}` ``, and a pair whose routes differ gets `- route` and `+ route` lines, a method that lost its route decorator among them. The annotations hold it first in `details`.
- d165e36: A route path with an optional part is served at both of its spellings. Express's and NestJS's `/items/:id?` and `/users{/:id}/posts` declared no route at all, so a request to `/items` or `/items/42` joined nothing, and an Express mount at such a path served its router under a prefix no file says. The route now lists `/items` and `/items/{id}`. A path with more than four optional parts, an escaped character, a repeated parameter or a regular expression still declares none.
  
  `@aburi/core` exports `routePathsOfPattern`, which gives every path a pattern is served at. `routePathOfPattern` still gives the one path of a pattern that has one, and `null` for a pattern that has several.
- de3b658: A Rust function, constant or static that shares its name with a type or a module is read whichever of the two is written first. Rust keeps the two in namespaces of their own, but they are one Symbol here, and the first written led it: `struct Point { x: f64 }` before `fn Point(x: f64) -> Point` made the Symbol a data class, dropped as a pure DTO with the function's rules and calls. The value now leads, and the Symbol also carries the attributes of both, the traits the type implements and the type's shape, so a changed field still reads as a change to the data model. It has the widest visibility of its declarations.
  
  Such a Symbol carries `merged-kind:class`, `merged-kind:namespace` and the like in `derivedBy`, the kind of the type or the module, so calls through a value of the type, a trait it implements or a path into the module resolve as they do where no function shares the name. A language plugin of your own can write the entry with `MERGED_KIND_DERIVED_BY_PREFIX` of `@aburi/types`.
  
  Compared with a stored IR, such a Symbol reports as changed or added once.
- de3b658: A project the scan searches the tree for is no Component when it sits in a directory `ignore` names. With `vendor/**` in `ignore`, as the guide recommends for third-party code a repository commits, every crate under `vendor/` was still a Component of its own, holding no Symbol and read as TypeScript. The nx, Cargo, Go and Python searches now pass over the directories `ignore` names, as they pass over what `.gitignore` excludes. A member that a manifest declares stays one, and a pattern that names files, such as `**/*.toml`, leaves out no project.
  
  `@aburi/types` adds `configIgnore` to `WorkspaceDetectionContext` and `ImportResolverContext`, and `findWorkspaceManifests` of `@aburi/core` takes it, so a language plugin of your own can do the same. `detectManagers` takes the patterns as `ignore`.
  
  A warning a scan repeats word for word is printed once. A `Cargo.toml`, a `go.mod` or a `pyproject.toml` that could not be parsed was warned about twice, by the search for Components and by the one that resolves imports.
- 49a56c0: `aburi serve` no longer asks the language server about every file on every save. With `lsp.enabled` on, each scan started the server again and asked it about the whole workspace, though the scan itself read only what the save touched. The session now keeps what the server answered: a save asks about the file saved and the files whose types rest on it through their imports, a scan with nothing to ask starts no server, and a commit asks nothing about the base. `--no-cache` keeps no answers.
  
  - `aburi serve` takes `--lsp` and `--no-lsp`, as `aburi scan` does.
  - `scan()` from `@aburi/core` and `runScan` from `@aburi/cli` take `lspAnswers`: `noLspAnswers()` from `@aburi/core` the first time, then what the scan before returned under the same name. `enrichWithLsp` takes them in `keeping` and returns them as `answers`. A scan given none asks about every file and returns none, as before.
- 468b345: Source in a directory named `build`, `out`, `target`, `coverage` or `vendor` is scanned. The built-in exclusions named all five at any depth, so `src/build/index.ts` had no Symbol and no place in `stats.totalFiles` or `stats.skippedFiles`, and nothing in the config brought it back. `.gitignore` keeps out what a tool writes there, as it does for git. `lang-go` leaves out the Go files under `vendor`, as the go tool does, and `lang-rust` no longer leaves out a crate's own `target` module.
  
  A workspace whose `.gitignore` does not name its build output, or that commits third-party code under `vendor`, gains those files' Symbols: add the directory to `.gitignore` or to `ignore`. So does a scan with `respectGitignore` off.
  
  A directory `.gitignore` excludes is no longer listed, so a large one costs a scan nothing, and `aburi watch` does not watch below it. An unusable `.gitignore` still ends the run where the scan asks about a file it governs: a source file of any language Aburi knows, a `package.json`, or a manifest a workspace tool searches for. In `@aburi/core`, `WorkspaceFilter.excludes` answers at once rather than with a promise, `neverReaches` tells whether the walk comes to a path at all, and `isRuleFile` whether the path is a `.gitignore` the scan goes by. `@aburi/lang-rust` no longer exports `RUST_FILE_DROP_PATTERNS`.
- f071b6b: `@aburi/lang-typescript` reads a call with type arguments that an `await` or a prefix operator is written before as TypeScript reads it. The grammar binds the operator to the callee alone (`await axios.get<User>(url)` is `(await axios.get)<User>(url)` to it, and so are `void`, `!`, `typeof`, `-`, a prefix `++` or `--`, and several of them stacked), so such a call was recorded as a call to `<computed>`: no effects plugin saw it, a workspace callee did not resolve, and nothing propagated to the caller. The callee is now what the operators are written before (`axios.get`), and each call of the chain written on its result is on the line that callee starts on. An `await` nearest the callee sets `inAwait` on the end of that chain, as it does on an untyped chain, and a `return` of it keeps its `return` rule and its text. Statements and values read as the untyped code does: a statement registers where one `await` or one `void` is the only operator written, declares a test where one `await` is, and a `const` holds the awaited call where one `await` is.
  
  `@aburi/core` exports `calledNode`, the callee a call is made on read past such operators, `prefixBoundToCallee` and `prefixOperand`, which find the outermost operator and what an operator applies to, and `TYPED_CALLEE_PREFIX_TYPES`, the node types the grammar binds there. `calleeName`, `calleeText` and `walkReceiverChain` read through `calledNode`. `@aburi/framework-express`, `@aburi/framework-fastify` and `@aburi/framework-hono` read a registration's callee through it, so `await app.register<Opts>(plugin, opts)`, `await app.get<Ctx>("/users", handler)` and `void app.route<P>("/users").get(auth, handler)` are classified, with their prefixes, hooks and middleware, as the same statements without type arguments are.
  
  A stored IR of code written this way reports the Symbols holding such calls as changed: their calls, effects and rules now say what the code does. An awaited or `void` registration statement written with type arguments at a file's top level is now a registration Symbol of its own, reported as added, and the `<module>` that held its call as changed.
- 89329bf: `aburi watch --diff` reports a file moved with its text unchanged as moved, as `aburi diff` does from git's renames. A function with a one-word name in a moved file was listed as removed and added.
  
  `scan` of `@aburi/core` answers `contentHashes`, a hash of the text of each file it read, by path.

### Patch Changes

- ff35804: An `ignore` or `testFiles` pattern may open with `/`, as a line of `.gitignore` does, and so may one given to `--ignore`: `/fixtures/**` is `fixtures/**` at the workspace root. It matched nothing, with no warning. An `ignore` entry that spells an absolute path inside the workspace still works.
- 565d05b: A framework plugin reads a `const` through the assignment that exports it. In `const router = module.exports = express.Router()` or `const app = exports.app = express()` the Symbol was declared with no role, so its routes were served nowhere: `declaratorValue`, which the plugins read an initializer through, now returns the value and not the assignment.
- bcb7d41: An import written inside a function hides what its module declares under the same name. In Python, `load(f)` below a function's own `from json import load` resolved to a `def load` of the module, and `dumps(value)` in a `def dumps` that writes `from json import dumps` resolved to `dumps` itself, so the caller took the declaration's effects or joined a recursion that is not there. Such a call now resolves through the import alone: to the declaration it reaches in the workspace; to nothing, counted `external`, for a package's export; or to nothing, counted `no-match`, where the workspace module it names holds no such declaration. Such a caller loses the edge and the effects it took, so comparing an IR scanned before this release with one scanned after reports it changed once.
  
  A type's name is read where it is written. `codec.load()` beside a parameter `codec: Codec` still reaches the module's `Codec` where the function's body imports another, and beside `codec = Codec()` in that body it reaches nothing, where it reached the module's.
- 49a56c0: With LSP enrichment on, `this.save()` in a class whose name has a letter outside ASCII, such as `Größe`, resolves to that class's own `save`. The owner class of a hover was matched as ASCII, and the pass then took the first `class X` anywhere in the hover, so a JSDoc that mentions another class (`Unlike class Other, …`) sent the call, and the effects behind it, into `Other`. The owner is read from the hover's signature alone now, in any identifier the language allows, and never from the documentation below it.
  
  Against a stored IR scanned with `lsp.enabled`, these calls change once: to the class's own member, from no hint to one, or from another class's member to no hint, where the signature names no class and only the documentation did.
- 49a56c0: With LSP enrichment on, a file falls back to the untyped tier for the same server answers at any `concurrency`. Failures were counted as they arrived, so a server that refuses some hovers at once and answers the others slowly had three refusals in a row at `concurrency: 8` and not at `1`: the file fell back, and after five such files the language was disabled for the run. Failures are counted in the order the calls are asked about now. `requestsIssued`, `requestsTimedOut` and `requestsFailed` stop at the request a file is given up on, so they do not depend on `concurrency` either.
- 49a56c0: A language server's answer that cannot be read costs the request it answers, at once, and nothing more.
  
  - An answer that is no JSON, such as a body cut short, fails its request as `parse-error` and counts in `requestsFailed`. It used to be dropped, so each such request waited out `requestTimeoutMs` and counted as a timeout, and a garbled answer to `initialize` held the scan for `initializeTimeoutMs`. A stream that breaks fails the requests in flight as `server-error`.
  - A `documentSymbol` answer that is no list fails that request, and an entry with no usable range, a negative position included, is passed over. Either used to throw, which disabled LSP enrichment for the whole language with a warning like `e is not iterable`.
  - The first request of each file to fail is logged with its reason at `ABURI_LOG_LEVEL=debug`.
- d165e36: A catch-all that needs a segment no longer serves the path without one. Next.js's `app/docs/[...slug]/route.ts` and Express 5's `/docs/*slug` answer `/docs/a` and not `/docs`, but both were recorded as `/docs/{slug...}`, which takes any number of segments, so a request to `/docs` was joined to them. They are now `/docs/{slug}/{...}`. Next.js's `[[...slug]]` and Express's `{*slug}`, which do serve `/docs`, stay `/docs/{slug...}`.
  
  A request that both a route and a catch-all below it answer, `/docs` beside `/docs/{slug...}`, joins the route alone, as a router prefers it. It was joined to both. Compared with a stored IR, a Next.js `[...slug]` handler and an Express or NestJS route at `*name` report their changed path once.
- ebe4227: Two kinds of unresolved call are counted in the right bucket, which the resolution rate is computed from. No edge changes.
  
  - A call through a barrel that re-exports a workspace package whose manifest names only files the scan did not read is `no-match`, as one through a direct import of the package is. It was `external`, which the rate leaves out.
  - Whether a call is `external` is read against the names of its own language. Adding a Python file that declares a `split` moved every TypeScript `text.split()` out of `external`.
- ebe4227: Resolving calls takes time in proportion to the workspace where many files import one barrel. To tell whether an unresolved call could reach the workspace, the resolver walked everything the barrel re-exports again for each importing file, and kept a copy for each: 4,000 files importing from a barrel of 4,000 `export *` lines took seven seconds and 390 MB. What a module re-exports is now walked once.
- bcb7d41: Resolve names through a barrel of `export *` lines in time and memory that follow what its modules declare. Every name imported through the barrel was asked of each module it re-exports, and each answer kept, so a scan slowed and grew with the product of the two: 6,000 names through 600 star exports took 11 s and 916 MB where importing from the modules directly took 4 s and 321 MB, and a barrel of a few thousand modules ended the scan with `Map maximum size exceeded`. Importing through the barrel now costs what importing directly does, 3.6 s and 326 MB for those 6,000 names. Barrels that re-export each other, whose answers were not kept at all, gain as much.
  
  Answers change only where barrels re-export each other. A name that one path reaches through a guess at a package's built output and another reaches without one is now always `high`, where the order of the lines could make it `medium`. And a name two barrels re-export from each other by name now resolves alike whichever call is read first.
- Updated dependencies: `@aburi/types@0.12.0`

## 0.11.0

### Minor Changes

- ef638c8: An effects plugin whose `classify` throws, or answers something that is no object (`undefined` from a missing `return null`, a number, a string, a list), no longer withdraws the file it was classifying. Either reads as that plugin's `null`: the next plugin is still asked, a call none claims stays in `calls[]`, and the file keeps its Symbols. The scan warns once per plugin, at its first in file order, `Plugin <name> threw classifying <target> at <file>:<line>: <error>. Read as the plugin's null; the next plugin is asked.` (for an answer, `Plugin <name> classifying <target> at <file>:<line>: classify() answered <what>, not an EffectClassification, an EffectDecline or null. …`), adds `Plugin <name> threw, or answered no object, classifying <n> calls over this run.` for a plugin that did so more than once, and counts them among its incidents, `<n> effect-plugin throw(s) or non-object answer(s) were read as the plugin's null, and the next plugin was asked.`, one line per plugin naming its first. The exit code is unchanged, and the output is the same at any `--concurrency`. A file withdrawn for another fault keeps its own.
  
  The IR records each one in the new `stats.effectClassifyFailures[]` (plugin, Symbol, target, line; `@aburi/types` exports `EffectClassifyFailure`), and `aburi diff --base <ir> --head <ir>` names them per side on stderr, saying an effect can be missing from the diff, without moving the exit code. `ScanResult.classifyFailures` lists every one with its file, whether the plugin threw or answered, and what.
  
  A guard's `PluginInputError` still withdraws the file, and a fault in the plugin set (`scan-plugin-misconfigured`, `vocab-undeclared`, `invalid-language-id`, `plugin-init-failed`) still ends the run, as does an answer object carrying both `effectId` and `declined` or a decline with no reason. A thrown `Error` whose `code` or `message` throws when read is described rather than ending the run. `@aburi/types` exports `PLUGIN_INPUT_ERROR_CODES` and `PluginInputErrorCode`, which `@aburi/plugin-registry` now re-exports from there.
- 61cd3af: `@aburi/lang-typescript` now reads Vue (`.vue`) and Svelte (`.svelte`) components: their top-level `<script>` blocks (`<script setup>` and `<script>` in Vue, `<script>` and `<script module>` or `context="module"` in Svelte) are parsed as one module, each at the component's own lines and columns. The file is read with the TypeScript grammar where a block is TypeScript (`lang` `ts` or `typescript`, or `type="text/typescript"`) and none is TSX or JSX, and with the TSX grammar otherwise. A block's declarations are Symbols under their own names, and Svelte's `export let` props are exported. Every component is its module's default export, `<default>` (`derivedBy` `component-script`), even one whose script runs nothing: it holds what the instance script runs each time the component is created, its statements that declare nothing, Svelte's `$:` among them, and the calls of a declaration no Symbol of its own walks. So `const { count } = useCounter()` is a call from the component into the composable, resolved like any other, and `new Badge({ target })` reaches the component it imports. The module script's statements stay on `<module>`. The template is not read: a handler bound only in markup is not a call, and an edit to markup alone changes no Symbol. Markup the compiler refuses where it hides a script, such as an unclosed comment, tag, expression or attribute value, is a parse error where it is written, and so is a bracket, template literal or comment a block leaves open into the next block, which is closed at the block's end so the next block is read on its own.
  
  `@aburi/core`'s language census counts `.vue` files as `vue` and `.svelte` files as `svelte`, so a component of them names those languages, and LSP enrichment opens such a file under that language id; typescript-language-server answers for one only with `@vue/typescript-plugin` or `typescript-svelte-plugin` listed in `lsp.servers.ts.initializationOptions`. `aburi init` writes `lang-typescript` for either language, and `aburi doctor` reads both as the plugin's.
  
  A third-party language plugin that claims `.vue` or `.svelte` can no longer run beside `@aburi/lang-typescript`: the scan ends with `language-routing-collision`, naming the extension both claim.
- cafce44: A call through a member a NestJS container fills now resolves, without a language server, to the class the container constructs for it, at `medium` confidence: `this.repo.save(dto)` in `UsersService`, whose constructor declares `@Inject(USER_REPO) private readonly repo: UserRepository`, reaches `PrismaUserRepository.save` when a module registers `{ provide: USER_REPO, useClass: PrismaUserRepository }`, however many classes implement `UserRepository`. A token is a name, bound where each file writes it, or a string; a parameter property with no `@Inject` is filled by its type, a `useExisting` brings the other token's registrations, an array a `const` of the module's file holds is read where `providers` names or spreads it (`providers: [...services, ...repositories]`), and so is a provider object a `const` holds where `providers` lists its name; a value is read past `as`, `satisfies` and `!`, and a conditional as both of its branches. A module a test file declares counts only for a caller in a test file. Where the modules register the token to classes that reach different members, to a value or a factory, or to a token no module registers, and where a subclass of the caller's class declares its own constructor, the call resolves through its declared type as before.
  
  A framework plugin reports what its container injects and registers as the new `SymbolClassification.injections` (on a constructor) and `providers` (on the class that registers tokens), which the IR does not carry.
- 1861b9b: Add `aburi doctor`, which checks what a scan and a ref diff depend on without scanning, and reports every problem it can reach on its own line rather than stopping at the first: the config, each plugin entry loaded and initialized one at a time, an `engines.aburi` range the CLI is outside, a language, framework or dependency of the workspace no listed plugin reads (naming the first-party plugin that would), a framework plugin nothing uses, each language server `lsp.enabled` starts (does it answer `initialize`?), and what `aburi diff <base>..<head>` needs from git. `--json` writes the findings as one object; it exits 1 when a check fails.
  
  `@aburi/core` exports what it uses: `probeLspServer`, which starts a configured language server, sends `initialize` and shuts it down, saying why when it does not answer; `detectDependencyNames`, the manifests' dependency names without the language census, a manifest it cannot read naming none; `languageRouterFor`, the checks `scan` makes of its language plugins before it reads a file; `frameworksSignalledBy`; `languageOfExtension`; and `detectComponents` now lists the Components whose `languages` fell back to `ts` as `languageFallbacks`. A language server that exits while a request to it is pending now settles that request at once, so its timeout no longer keeps the process alive.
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
- f133f5c: A call through a receiver declared with an interface or a type alias now resolves, without a language server, to the member every class that implements the type reaches, at `medium` confidence: `this.repo.find(id)` beside `repo: UserRepository` reaches `PgRepository.find` when `PgRepository` is the one class whose `implements` names `UserRepository`, directly or through an interface that extends it. A class that extends it without overriding the member agrees with it, an abstract member gives way to the one subclass that implements it, and a class a test file declares counts only for a caller in a test file. Where the classes reach different members, the call stays unresolved as before.
  
  The TypeScript plugin reports the names a class's `implements` and an interface's `extends` write as the new `SymbolCandidate.interfaces`, which the IR does not carry.
- 13c4fff: New package `@aburi/lang-go` reads `.go` files into the IR with the tree-sitter Go grammar `@vscode/tree-sitter-wasm` ships, under the language id `go` (`go:store/db.go#DB.Exec`). It emits a package's functions, methods named by their receiver's type (`Repo.Save`), structs, interfaces, defined types, aliases, constants and variables, exported by an upper-case first letter; the rules a body states (`if`, `for`, `switch`, type switches, `select`, `panic`, `return`), with `os.Exit`, `log.Fatal*`, `log.Panic*`, `runtime.Goexit`, `goto` and a test's `t.Fatal`, `FailNow` or `Skip*` ending a guard; the calls it makes, with the receiver type a parameter, the receiver, a composite literal, `new(T)`, a declared local, a struct field, a type switch's alias or a type assertion gives, and a call through a map or slice element (`handlers[k](w, r)`) read as the element's; and the imports those calls resolve through. An external test package (`package store_test`) is read apart from the package it tests, so its helpers leave the tested package's calls resolved. An `iota` constant's rule holds the value it takes, so inserting a constant shows on each one it shifts. A comment, a string's quotes, a number's spelling and parentheses that group nothing leave the `syntax` fingerprint where it was, while strings that differ in a byte no UTF-8 sequence takes stay apart. A `go.work`'s `use` directories, or without one every `go.mod` of the tree found past what `.gitignore` excludes while `respectGitignore` holds, become Components named by their module path, each recording the `gin`, `echo` or `fiber` framework it requires; an import path resolves to the package directory of the one of those modules whose path is its longest prefix. A `go.work` that uses no module or a directory without a `go.mod`, and a `go.mod` or `go.work` with a quote or a block left open, fail detection naming the file and line. `aburi init` now writes `lang-go` for a workspace whose sources are Go.
  
  `LanguagePlugin`'s `moduleLayout` may declare `directoryPackage: true` in place of a directory module, for a language whose package is a directory: `@aburi/core` then reads the files of the language directly in one directory as one module, so a name another file of the package declares resolves without an import, a method declared apart from its type is the type's member, and a name two files declare is `ambiguous`. `ParseResult.separatePackage` names the package a file declares apart from its directory's, which the call graph keys apart, and a value that is not a non-empty string without NUL withdraws the file with `separate-package-malformed`. A method two declarations give one type is now `ambiguous`, with both recorded, when a call reaches it through its receiver's declared type or an embedding struct, where it was left as `local-scope` or `no-match`. A Component's id is taken from a Go module path's last element, or the one before a major version's `/vN`. `**/*_test.go` joins the default `testFiles`, and LSP enrichment opens `.go` files under the language id `go`.
- a93671b: New package `@aburi/lang-python` reads `.py` files into the IR with the tree-sitter Python grammar `@vscode/tree-sitter-wasm` ships, under the language id `py` (`py:app/models.py#User.save`). It emits modules' functions, classes, methods, module-level assignments and type aliases, with their decorators as written, exported by `__all__` or else by a leading underscore; the rules a body states (`if`/`elif`, `raise`, `return`, loops, `try`, `match`, `assert`), the calls it makes with the receiver type an annotation or a constructor call gives, and the imports, relative and absolute, those calls resolve through. A docstring, a comment and parentheses that group nothing leave the `syntax` fingerprint where it was. An absolute import resolves against the importing package's root, the project's and each workspace member's root and their `src`; uv (`[tool.uv.workspace]`) and Hatch (`[tool.hatch.envs.<env>.workspace]`) workspaces, and a repository holding two or more Poetry projects, become Components through the plugin's workspace detectors, each recording the `django`, `fastapi` or `flask` framework its dependencies name. `aburi init` now writes `lang-python` for a workspace whose sources are Python.
  
  `LanguagePlugin` gains `moduleLayout`, the file extensions (one at least) and directory module (`__init__`, where ECMAScript has `index`) a path-relative import of the language is probed with; one Aburi cannot read ends the scan as `scan-plugin-misconfigured`. `@aburi/core`'s `ResolveCallGraphInput.fileExtensions` is replaced by `moduleLayouts`, a map from language id to layout in which a language left out is laid out as ECMAScript: a caller that passed `fileExtensions` passes the layouts instead. A workspace package's npm name is read only in a file of a language with the ECMAScript layout, so Python's `import config` draws no Component edge to an npm package `config` and is resolved by its own resolver.
  
  An `ImportEdge`'s `namespaceBinding` may be dotted, as Python's `import a.b` binds `a` and reaches `a.b` through it: a call reads the module where its target spells every segment of the binding. A new `bindsIn` names the Symbol an import binds for alone, as Python's import inside a function does, and the edge is read only from inside it. Two edges may bind one local, as Python's `from a import b` writes the name `a` declares and the submodule `a.b`: the named reading holds where `a` declares `b`, and the submodule only where it does not and is a workspace module. Call resolution, the origins and values handed to effect plugins, and `@aburi/plugin-registry`'s `importBindingOf` and `packagePathOf` read the pair so; `isSubmoduleReading` of `@aburi/types` tells the two edges apart, and the new `importBindingOfPath` reads a dotted name through the binding that spells most of it. An edge whose `namespaceBinding` or `bindsIn` is not a string withdraws its file with `import-edge-malformed`, naming the plugin.
  
  `@aburi/core` exports the `findWorkspaceManifests` and `resolveMemberPatterns` its own detectors use; `findWorkspaceManifests` never enters `node_modules`. `WorkspaceDetectionContext` gains `log`, where a detector says what it passes over (`detectManagers` takes a `logger`, and `aburi scan`, `aburi init` and `aburi doctor` report what it says), and `ImportResolverContext` gains `respectGitignore`. A workspace root is found by parsing `pyproject.toml` (a uv or Poetry table, or a Hatch environment's workspace, however its keys are written) and `hatch.toml`. A Component too small for any language to reach the census threshold is given every language it holds, where it was given TypeScript before, and `aburi doctor` does not warn of those. LSP enrichment opens `.py` files under the language id `python`.
- 735c1d5: New package `@aburi/lang-rust` reads `.rs` files into the IR with the tree-sitter Rust grammar `@vscode/tree-sitter-wasm` ships, under the language id `rs` (`rs:src/shapes.rs#Shape.area`), and is the first plugin to write the `fp:` vocabulary. It emits a crate's functions, the methods its `impl` blocks and traits declare, named under the type (`User.save`), structs, unions, enums, traits, aliases, constants, statics, inline modules and `extern` functions, with the visibility `pub`, `pub(crate)` and the like give and each attribute as a decorator. An enum is `fp:adt:sum`, `fp:adt:product` or `fp:adt:enum`, its variants its signature, so adding one moves its api fingerprint, exported or not; a function whose body is one `match` is `fp:match`, or `fp:match:exhaustive` when its arms name every variant of an enum the module declares or of `Option` or `Result`; an `async fn`, or one returning a `Future` or a `Stream`, is `fp:effect:future` or `fp:effect:stream`. A body's rules are its `if`, `if let`, `let … else`, `match` and each arm, loops, `return` and tail values, `panic!` and the assertion macros; a `match` whose arms name distinct variants is read in variant order, so reordering those arms leaves `logic` where it was. Calls carry the receiver type `self`, a parameter, a struct literal, a constructor, a declared local or a struct field gives, and resolve through `use`, `mod`, `crate::`, `self::`, `super::`, `::` and crate-name paths, across a Cargo workspace's packages, from the root of the target Cargo compiles each file into and as the package's edition reads a bare path, so a dependency's name stays the dependency's where a module of the crate shares it. A comment, a string's escapes or raw form, a number's spelling and parentheses that group nothing leave the `syntax` fingerprint where it was. A Cargo `[workspace]`'s members, or without one every package of the tree, become Components named by their `package.name`, each recording the `axum`, `actix`, `rocket` or `warp` framework it depends on; a `Cargo.toml` the search of the tree finds that Cargo would refuse, TOML that does not parse or a key of the wrong shape, is passed over with a warning, and both that search and the resolver's honour `.gitignore` as `respectGitignore` says. `aburi init` now writes `lang-rust` for a workspace whose sources are Rust.
  
  `@aburi/core` resolves a call through a receiver whose type is an enum to the method the enum declares (a function of a TypeScript namespace merged into the enum is no member of its values), and through a trait to the enum that implements it, as it does for a class; a target whose head an import binds is read through that import even when the head is `super`, which Rust's `super::f()` writes for the module above. LSP enrichment opens `.rs` files under the language id `rust`.
- 5d9af31: New packages `@aburi/effects-pino`, `@aburi/effects-winston` and `@aburi/effects-otel` drop every call into pino (`pino`, `pino-http`, `nestjs-pino`), winston (`winston`, `logform`, `winston-transport`, `winston-daily-rotate-file`, `nest-winston`) and OpenTelemetry (`@opentelemetry/api`, `@opentelemetry/api-logs`), and every call on a logger, span, meter or instrument they hand out, from `effects[]` and `calls[]`, so a change that only adds logging or tracing leaves a method's calls as they were. A receiver is placed by the type it is declared with, a class of the workspace's own that extends one, the call that made it (`pino().child({ … })`, `logger.startTimer()`, `meter.createCounter("c")`), or what a name imported from a workspace module holds; failing those, by a name that says what it is (`logger`, `auditLog`, `span`, `requestCounter`) beside a method that object has, in a file that imports the library or anything from a workspace module that does. A name an import binds is never placed by its name, so a workspace wrapper imported from a module beside the library, a namespace import and another package's `logger` keep their calls. They classify nothing and declare no effects. `aburi init` now writes each for a workspace that depends on one of those packages.
  
  `EffectPlugin` gains `dropsCall(call, ctx)`: a plugin answers `true` to drop a call as drop-list category C, for a receiver no `dropCallees` prefix can name. It is asked after `config.keep` and the prefixes, before any plugin classifies the call, of every call but one of a workspace method; it is held to `classify`'s contract and budget, and an overrun lands in `stats.effectClassifyTimeouts[]`, whose warning now reads `N effect-plugin classify() or dropsCall() call(s) ran past the per-call budget; their answers were kept.` A Promise fails the scan with `scan-plugin-misconfigured`; a throw, or an answer that is not a boolean, reads as `false`, so the next plugin is asked and a call none drops is classified. The scan warns once per plugin, apart from its `classify` failures, `Plugin <name> threw deciding whether to drop <target> at <file>:<line>: <error>. Read as false; the next plugin is asked.`, counts them among its incidents on a line of their own, and lists each in `ScanResult.classifyFailures`, whose entries now name the `method`, one of `EFFECT_PLUGIN_CALL_METHODS` (`classify` or `dropsCall`). They stay out of `stats.effectClassifyFailures[]`: a drop left undone keeps a call and loses no effect. `@aburi/core` exports `dropsCallWithTimeout`, and `DropCFilter.shouldDropCall` is removed: the scan asks `keeps(call)` before every drop rule, a plugin's `dropsCall` included, and `prefixDrops(call)` after it, so a caller composes the two. `@aburi/plugin-registry/library-calls` exports `isLibraryCall` and `LibraryModel`, which read a call as a library's from a model of the roles its objects play and what each member gives back.
- c9ec800: Renaming a class field no longer files every method that reads it as a logic change. `aburi scan` now writes the data members each kept class declares as `Symbol.fields`, each `{ name, text, static? }` with its declaration in canonical text; no fingerprint reads them. A language plugin sets them as `SymbolCandidate.fields`, and `@aburi/lang-typescript` lists a class's properties, auto-accessors and constructor parameter properties. `aburi diff` writes `delta.logicRenames` on every changed pair: the renames that alone account for its logic change, each `{ kind, from, to }`. A `field` is a class's data member read as `this.<name>`, taken where the class declares the old name in the base alone and the new one in the head alone, alike but for the name, no member reads the old name any more or read the new one before, and the members line it up with the new name and with no other. A `symbol` is one the diff paired under another name, read as `this.<name>` by its class's members, or by its bare name where every call by that name resolves to it on both sides and no parameter binds it. A `parameter` is one renamed in place in its signature. The rename has to reproduce the head's rules, effect targets and middleware exactly, names inside strings, templates and regular expressions left as written, so a body that also changed, or that starts reading another field or variable, is still a logic change. `diff.md` lists those changes in a folded `🏷 Rename-only changes` section with the renames on each row, the Slice View reads them as `renames only`, and `--fail-on logic-changed` leaves them to the new `logic-changed:renamed`, printing on stderr the ones it did not count. `logicChangedOnlyByRenames` in `@aburi/types` is the one test the report and the gate share.
- 834380a: `aburi scan` no longer stops with exit 1 and `markdown-projection invariant violated: what required on Rule(type=throw, …)` (or `condition required on Rule(type=switch, …)`, `condition required on Rule(type=guard, …)`) on Python, Go and Rust code that throws, switches or asserts on nothing. A bare `raise` outside an `except` block, Rust's `unreachable!()`, `todo!()`, `unimplemented!()` and `panic!()` given nothing, `assert!()` and `assert_eq!()` given nothing, and Go's `switch {` and `select {` now write their payload as `""`, which the report prints as `(empty)`, where they wrote a `null` the schema refuses. The TypeScript plugin does the same for a `switch` or a `case` whose value a syntax error left out.
  
  A plugin's `walkBody` answer the schema refuses (`rules` that is not a list, or a rule with a key no rule has, a type outside the enum, a line below 1, `null` where its type requires a string, a payload its type does not take) now withdraws that file with `code: "rule-malformed"` and a message naming the plugin, the Symbol, the rule and the field, so the run exits 3 with the rest scanned and reported where it used to exit 1 with no report. `@aburi/core` exports `makeRule`, which takes a payload typed by the rule's type and writes `null` in every field the type does not take, with the `ConditionRuleType`, `ExpressionRuleType`, `LoopKind` and `RuleSite` types it is called with, and `ruleViolation`, which says why the schema refuses a rule and is null when it is a Rule.
- cf72ca1: A field made optional, a union that took one more value, or a DTO that lost a property is now a change `aburi diff` reports, where before every interface, type alias and class of fields was dropped with zero fingerprints and stayed `unchanged` whatever its members became. A language plugin may implement `describeShape`, which `@aburi/lang-typescript` does: the scan records the members of a Symbol's data shapes as `Symbol.shape` (`{ name, text }`, normalized and sorted) and hashes them into `fingerprint.shape`. A dropped data model carries them beside its three zero fingerprints, and so does a kept Symbol an interface is merged into, as `interface Invoice` beside `namespace Invoice { … }` or a class of behaviour, beside its own three. The diff compares that hash, sets `delta.shapeChanged`, and lists the members added, removed or written otherwise in `delta.shape`; the pair is `changed`, or `moved+changed` where it also moved. `diff.md` writes these under a folded `## 🧬 Type changes` after Logic changes, as `- member amount: number` / `+ member amount?: number` lines, each entry with a **Named by** line counting the head's signatures that name the type, and the **Entry points** above them. `--fail-on shape-changed` gates on them alone; they count under `changed` as well, so a gate meant for code alone writes `api-changed,logic-changed`. `aburi explain` lists a Symbol's members and their hash.
  
  A `describeShape` answer that is neither null nor a list of string `name` and `text` pairs withdraws its file with `code: "shape-malformed"`, naming the plugin and the Symbol, and `readIR` refuses a Document whose `fingerprint.shape` is not the hash of its `shape`.
  
  A base IR written before this release carries no shape, so comparing it with a new head reports every Symbol that declares a data shape as changed, each member added, and `diff.md` says so beside them. The canonical spelling of a class field written with `!` loses the space before it (`createdAt!: Date`), which reaches the rule text, and so the `logic` fingerprint, of a function that returns a class expression holding such a field: against an IR stored by an earlier release, that function reports a logic change. A `base..head` diff scans both sides with one release and is unaffected.
- 8f96e00: Add `aburi watch`, which scans as `aburi scan` does and then scans again each time a file in the workspace changes, until a signal stops it. A batch of changes closes 200 ms after its first one and is named on stderr (`↻ 2 file(s) changed: src/a.ts, src/b.ts`); each scan prints, writes and removes what `aburi scan` would, and, unless `--no-cache`, takes every unchanged file from the extraction cache. What the scan's walk passes over starts nothing — what `ignore`, the drop patterns, a nested checkout and `.gitignore` exclude — nor do the files the scans write; any other file does, a README included. A scan that fails is said and the watch goes on. A change to the config starts a scan wherever the file lies, one that failed to load included, and the output directory and `ignore` it sets are followed. `--diff` writes the changes since the scan before as `aburi diff` would, `diff.md` and `diff.json` as `--format` says, and prints their glyph line. Plugins load once: a change on disk to the code of any plugin the watch loaded ends it at exit 1, as a running process cannot load it again, and code that cannot be read to tell fails that scan alone.
  
  `runCli` takes a `signal` that ends `aburi watch`. `@aburi/core` exports `workspaceFilter`, which says of one path at a time whether the scan's walk passes over it: the drop patterns, a `.git` directory, a directory below the root that is a checkout of its own, and `.gitignore` while respected, as the walk itself does.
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
- 9b9f263: `aburi scan` writes the IR, and `aburi diff` writes `diff.json`, a chunk at a time as the serializer makes them, instead of building the whole text and its encoded buffer first; the bytes are the same. The chunks go to a file beside the output that takes its place once the last one is written, so a value the serializer refuses, or a write that fails part way, fails the command and leaves the earlier run's file as it was. `aburi diff <base>..<head>` also writes the two IRs it compares unindented, since only it reads them back. On a generated workspace of 100,000 Symbols, the scan's peak RSS went from 2.14 GiB to 1.75 GiB and the diff's from 3.91 GiB to 2.47 GiB. `@aburi/core` exports the chunked writer as `writeCanonical(value, write, options)`, and `@aburi/diff`'s `writeCanonicalDiff(diff, write, options)` hands a diff's text to `write` the same way.

### Patch Changes

- 6e3f029: A scan and a diff use less memory at their peak. `serializeCanonical` writes the document front to back instead of returning each value's text to its parent, which copied it once per level above it, and spells the path to a value only for the error that names it. The bytes it writes are unchanged, except that an array with a hole, which came out as invalid JSON, is now refused as `undefined` inside an array is. Parser workers and the thread `aburi diff` scans its base on run with a 32 MiB young generation, where V8 otherwise sizes it from the machine's memory (192 MiB under Node 24 on 16 GiB and on 64 GiB), and the process keeps a worker's heap pages after the worker ends.
- 770e304: The part of a scan that follows extraction is faster, and every byte it writes is unchanged. On a 5,000-file workspace with 113 Components it takes about 2 s less. `componentPageInputs(ir)` gathers every Component's page input in one pass over the IR, and `aburi scan` renders its pages from it, where filtering the IR's Symbols and dependencies once per Component grew with the number of Components. `serializeCanonical` skips NFC for a key or string with no code unit past U+007F, which NFC leaves unchanged. `serializeCanonical` also writes each member's quoted key, line break and indent from a cache. `checkIRIntegrity` spells a record's path only for a violation that names it.
- 54e395e: Each test, suite and benchmark a file declares is now a Symbol of its own, named by its title
  under the suites around it: `describe("parse", () => { it("reads a number", …) })` gives
  `describe__parse` and `describe__parse.test__reads_a_number`. A report can now say which test was
  added, removed, skipped or edited, where every case of a test file used to land on its one
  `<module>`. The common spellings of Vitest, Jest, Mocha, Jasmine, `node:test`, Playwright, AVA,
  Bun and Deno are read, modifiers such as `.skip`, `.only`, `.each(table)` and `.skipIf(cond)`
  included, which keep the name; Deno's options `name` and a named test function are titles too.
  A test walks the function it is handed and everything else its call computes where it is
  declared: an `each` table, a condition, options, a wrapper such as `fakeAsync(() => …)`. A suite
  walks its hooks and setup, and leaves each test it declares to that test. On Aburi's own
  repository, 41,638 of 58,311 calls sat on `<module>` before and 432 do now.
  `writtenChildren` in `@aburi/core` now returns the node type it is handed.
- Updated dependencies: `@aburi/types@0.11.0`

## 0.10.0

### Minor Changes

- 9256d0d: Keep a `type` or `interface` Symbol whose `extKind` lies under `fp:adt:` instead of dropping it as `type alias` or `interface (data model)`. An algebraic data type's variants are the constructors its values are built with, and a language plugin lists them in its `signature.outputs`, so adding, renaming or removing a variant now moves the api fingerprint instead of hashing to the fixed one. Every other drop rule still applies to such a Symbol, the re-export rule included. No first-party plugin emits `fp:adt` yet, so no IR it writes changes.
- ca0440b: Leave a call through a local to the local, end the search at a package outside the workspace, and read path aliases wherever a scan reads a file's imports.
  
  - A call whose leading name a local declares no longer links to a declaration of that name in the module or behind an import. That covers a nested function, a `const`, a block's binding, a callback's parameter and a `catch` binding. What a namespace declares, a class's own name in its body and a function expression's own name where the module's `const` of that name holds it are still the module's. `CallCandidate.localHead` marks such a call, and `@aburi/lang-typescript` sets it. The resolver treats a marked call as it treats a call through a parameter: `resolved` stays `null`, bucketed `local-scope`, and the caller takes none of the namesake's effects. A type the local is declared with still resolves the call.
  - A qualified call through a named import or a top-level `require` of a package outside the workspace ends the search there, bucketed `external`. `Logger.log()` through `import { Logger } from "@nestjs/common"` or `const { Logger } = require("winston")` no longer reaches a workspace class `Logger` with a `log`, nor its effects. Component and workspace scope are still searched through a workspace package's name that maps to no file the scan read, as when its manifest names only built output, and through an alias with no package name (`@/lib`). `resolveCallGraph` takes the names as `workspacePackageNames`.
  - A path alias the language cannot read, such as a bundler's alias or `paths` in a tsconfig only `references` reach, reads as a package outside the workspace. `aburi scan` now warns once for each such specifier whose calls a workspace Symbol shares the spelling of, with the number of calls, since `external` is left out of the census rate. `resolveCallGraph` returns them as `foreignNamesakes`.
  - A file's bare specifiers are mapped through the language's import resolver whenever something reads the answer. Before, that happened only for a file that made a call or re-exported. Now it also happens for a file declaring a class's `extends`, a variable's type or a function's return type, and for a file in a Component. So a subclass, an annotated `let` or a typed function in a file that makes no call binds its type through a path alias.
  - An import through a path alias, or a path under `baseUrl`, that maps to a file the scan read draws a `via: "import"` Component edge to the Component holding that file, as a relative import of it does. That holds for a dynamic `import()`, an alias asked for with a query (`?raw`) and a file whose parse ran out of time. In an nx workspace, projects import each other only through such aliases, lazy routes included, so the Component graph now has their edges.
  
  On the pinned `cal-com` checkout, 20 calls stop resolving. 18 of them linked to a namesake the local hides, the caller itself among them. The unresolved buckets move from local-scope 5142, external 76950, dynamic 1787, no-match 16446 to local-scope 29110, external 66013, dynamic 1367, no-match 3855, since a call through a local now buckets as one through a parameter does. No fingerprint moves, and no specifier draws the warning.
- 8735e88: Read a CommonJS `require("…")` as an import. The TypeScript plugin now records an import edge for every call of `require` with one static specifier, unless a function binds that `require` itself, so the effect and framework plugins that gate on a file's imports classify a `.js` or `.cjs` file as they classify an ESM one: `prisma.user.create()` below `const { PrismaClient } = require("@prisma/client")` is a `db.write`, a tRPC server reached through `require("@trpc/server")` is classified at `high`, and the workspace report draws a Component dependency for the module.
  
  At the top of a file, `const m = require("./m")`, `const { a, b: c } = require("./m")` and `const R = require("./m").Router`, exported or not, also bind their names, as `import m = require("./m")`, `import { a, b as c }` and `import { Router as R }` would, and call resolution reads such a declaration through its import first: `createUser()` below `const { createUser } = require("./users")` now reaches the function `users.js` declares, and takes its effects, where it used to stop at the `const`. A member the import does not find is still looked for in the rest of the workspace, as before, and a name the import binds from a package outside it still resolves to the `const`. A `require()` anywhere else records only that the file loads the module.
  
  On the pinned `express` benchmark repository this resolves 52 more calls (2,133 → 2,185) and moves 4 from the local `const` to the function it names; `cal-com` gains 18 Prisma effects in its CommonJS scripts.
  
  A caller whose calls now resolve picks up its callees' effects as propagated effects, so its `logic` fingerprint moves with no change to its source. An `aburi diff` against an IR an earlier version wrote reports those callers as changed; one that scans both sides with this version does not.
- fa70efb: Export `detectJsPackageManagerTool`, the package manager a directory's lockfile belongs to (`npm` when there is none), which component detection already uses for a `package.json` that declares workspaces.
- 799daab: `detectComponents` also returns `dependencyNames`: every package the `package.json` at the workspace root or at a detected Component's root names in `dependencies`, `devDependencies`, `peerDependencies` or `optionalDependencies`, once each and sorted, read as detection reads those manifests.
- fabdd17: Give the value `export =` makes a module a Symbol. `export = function handler() {}` and `export = class UserService {}` are named by their own names, with the class's members, unless the module binds that name to something else; an anonymous one, or one whose name is taken, is `<default>`; a call handed a function is the `<default>` const `export default` gives it; any other value, such as `export = { find() {} }` or `export = Routes.handler`, is a `<default>` const holding the calls of the functions it holds; and `export = handler` makes `handler` public. Each carries the new `derivedBy` entry `export-assignment`, which `@aburi/types` exports as `EXPORT_ASSIGNMENT_DERIVED_BY` and which names the module's export `export=` for the api fingerprint, so the statement becoming `export default` is an api change. `export = h` of an import gives no Symbol: the import's edge re-exports it as `export=` (`@aburi/core` exports the name as `EXPORT_ASSIGNMENT_NAME`). Before, the statement extracted nothing, so the module's only export was in no Symbol and an edit to it reported nothing.
  
  A call reaches the value through `import h = require("./m")`, `const h = require("./m")`, `import * as h from "./m"` (as TypeScript types it without `esModuleInterop`), a member of any of them (`h.of()`), and a default import, and through a module that re-exports it with `import h = require("./m"); export = h`. A module that writes `export =` is never read by name, so a member the value does not hold is `no-match` rather than a function of that name the module declares beside it, whether the value is dropped, an object literal or a module the scan could not read. An effect plugin is no longer asked about a method of a class behind `export =`, as it is not about one behind `export default`. `export default h as T` of an import now re-exports `h`, as `export default h` does.
  
  What a module exports is now read with its dropped declarations, as an export clause's already was, so two `export *` targets that both export a name disagree on it even where a drop rule removed one of them, and a call through the barrel is `ambiguous` instead of reaching the other.
  
  When an interface or a type alias is written above a function, a binding, an enum or a namespace of its name, that declaration now leads the merged Symbol, as a class already did, and an enum leads a namespace written above it: what exists at run time leads what only adds to it or describes it. `export type User = ReturnType<typeof User>` above `export const User = make(…)` is a `const` that keeps its calls instead of a type alias dropped with them, and `User()` resolves to it. A namespace, though it may hold only types, leads an interface it merges with wherever either is written. `kind` is read by the api fingerprint, so against an IR an earlier version wrote, each Symbol whose lead changes kind reports one api change.
  
  A field holding a function now carries its type annotation and its `=` in its normalized string, so editing the annotation, or rewriting the field as a method of its name, moves the member's `syntax` and not only its class's. Against an IR an earlier version wrote, every field holding a function reports a syntax-only change once.
  
  `export default abstract class { … }` and a `static` index signature in a class body parse clean, with whitespace or comments between the tokens: the grammar refuses both modifiers, so the file is reparsed with them blanked, and the normalized string keeps them. `abstract` with `class` on the next line still reports, as `tsc` reads no modifier there, and so does a `static` index signature outside a class body. Before, the default export lost every Symbol of its file, and the index signature left a parse error in its class.
- 3a7c63c: An Express registration calls every handler and middleware it names, so their effects reach the route and swapping a route's handler for one that writes is a logic change that reports the write. `use` and mounts call what they hand over. An inline function, a factory call, a computed member, a member of `this` and a spread whose contents the statement does not show (`...guards`) add no call.
  
  Where one Symbol holds several routes, as a `.route(path)` chain or a statement chaining several registrations does, each of its routes' middleware entries is prefixed with the method it guards (`put:requireAdmin`), and a route that takes none is marked (`get:`). A `.route(path)` chain is prefixed and marked even while it holds one method. Moving a guard to another method, adding a method or dropping one moves `logic`. What `use` takes keeps bare names. `derivedBy` names every method of a chain, the one the Symbol is named after first.
  
  `@aburi/core` exports `referenceCalls`, the reading framework-trpc used for the base procedure and middleware a procedure is built on, now shared by both plugins.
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
- 90db44e: A scan now names each Component whose files are in a language no loaded plugin reads: `Component "ml" has files no loaded language plugin reads (10 py): none was scanned, and none counts in the IR's stats. Load a plugin for the language, or leave the files out with ignore.` Such files are not counted in `stats.totalFiles` or `stats.skippedFiles`, so in a mixed repository a Python package used to contribute nothing with nothing said. The line names a language whose files the Component holds in the number the census names a language for, at least 10 and at least 5% of the files discovery found in it, counted at every depth and only while `.gitignore` and `ignore` leave them in. So a few `.ts` files in a Component the census falls back to `ts` for warn of nothing, as a few `.py` files do, and `.py` files deeper than the census reads still warn. `ScanResult` gains `unreadLanguages` and `DiscoverResult` gains `unclaimedFiles`.

### Patch Changes

- 90db44e: A Symbol's `name` and every token of its `derivedBy`, the name an `export-clause:` token gives included, are now NFC-normalized when a plugin hands them over, as call targets and signatures already were. Its id was already minted in NFC from whatever form the name came in. A name saved in decomposed Unicode, an `e` followed by a combining accent, used to give a Symbol whose id and name spelled it differently, and a call to it from a file that spelled it composed never resolved.
- 90db44e: A `.git` now marks a checkout of its own only when git reads it as a repository: a directory whose `HEAD` names a ref or a commit, with `objects/` and `refs/` in it or in the directory its `commondir` names, or a `gitdir: ` file naming such a directory. Discovery and the language census list the files beside any other `.git`, as git lists them as the outer repository's: a pointer left by a pruned worktree or a copied submodule, or an empty `.git` directory, used to leave every file beside it out of the scan without a word.
  
  The workspace-root walk passes a `.git` directory git reads as no repository, and stops with `workspace-git-file-refused` at a `.git` file git refuses as a pointer (one that does not open with `gitdir: `, names no path, names a directory that is gone or is no git directory, or is over 1 MiB), as git stops there: climbing past it would root a worktree whose pointer has gone stale at the checkout around it. While `GIT_DIR` or `GIT_WORK_TREE` names the repository, git reads no `.git` on the way up and the walk passes the file. A `.git` the walk cannot read still ends the run, and the message now says it was the `.git` that could not be read rather than that its directory could not be listed.
- 90db44e: `lsp.enabled: true` (or `--lsp`) with no `lsp.servers` block is now read as an empty block. The scan records `stats.lspEnrichment` with `enabled: false` and no requests, and reports that no language has a server under `lsp.servers`, as it already did for `servers: {}`. Before, the pass stopped after the warning that no language has a server, so the run did not report that no LSP request was made and left `stats.lspEnrichment` out.
- 6688277: A Component's `publicApi` is written sorted by code unit, each entry once, whichever source gave it, so reordering the list in `aburi.json` or naming an entry twice no longer shows up as a Component change. The integrity check now holds `publicApi[]` to that order, each entry once, so an IR an earlier release wrote from a config whose list was out of order or repeated an entry is refused on read: `aburi diff --base <ir> --head <ir>` and `aburi explain --ir <ir>` exit 2 with `IR file "<path>" failed integrity check`. `aburi diff <base>..<head>` scans both sides afresh and is unaffected. Scan again to replace such an IR.
- 6688277: A workspace manifest at fault now gets one exit code whichever component search meets it, after `Failed to resolve components:` (`aburi scan`) or `Failed to detect components:` (`aburi init`).
  
  - Exit 2, the reader's to fix: a `pnpm-workspace.yaml` that does not parse, holds a list or a scalar rather than a mapping, or whose `packages:` is not a list of strings; a root `package.json` that does not parse; and a package either declares outside the workspace root (`workspace-root-outside`). These exited 1, except the list or scalar, which was read as declaring no package, as pnpm does not. The YAML error now names the parser's reason with its line and column.
  - Exit 1, the machine's: a manifest that is there and cannot be read, such as a directory of that name or one the process may not open. Core now raises `workspace-manifest-unreadable` for it, `Manifest at <path> could not be read:` with the errno, for `pnpm-workspace.yaml` and the root `package.json` as for a package's `package.json` or `project.json`. A package's manifest exited 2 under `workspace-manifest-malformed` before, and the other two exited 1 with the bare errno.
  - `aburi init` exits 1 rather than 2 for a detection failure that is no manifest's fault, such as `component-id-collision-unresolved` or an IO error, as `aburi scan` does.
  - A throw from a component search that is neither a core error nor an IO one is reported as a bug in Aburi, `Internal error while resolving components:` or `Internal error while detecting components:`, exit 1.
- Updated dependencies: `@aburi/types@0.10.0`

## 0.9.0

### Minor Changes

- bf74231: Resolve a call through a barrel's re-exports. `format()` through `import { format } from "./lib"`, where `lib/index.ts` writes `export * from "./format"`, `export { total as format } from "./math"`, `import { format } from "./format"` with `export { format }`, or `export { default as format } from "./format"`, now reaches the declaration at `high` confidence, through any chain of barrels and relative or `tsconfig.json`-mapped specifiers, and so does an alias, a default or a namespace import of the barrel, and `ns.f()` through `export * as ns from`. A name two `export *` disagree on, a namespace among them, is bucketed `ambiguous` with its declarations, a dotted call through it included whichever of them declare the member, and a chain that leaves the workspace through a package's specifier is bucketed `external`. `export type *` and type-only re-exports lead nowhere. A field typed with a class a barrel re-exports resolves its calls the same way.
  
  `ImportEdge` gains `reexportsAll`, which the TypeScript plugin sets on the edge of a value `export * from`. `resolveCallGraph` takes `moduleFiles`, every file the scan read by language, so a specifier that names a barrel holding no Symbol reaches it; the scan passes them, and maps the bare specifiers of a file that re-exports as it maps those of a file that calls.
  
  On the pinned benchmark repositories, checked out without their dependencies installed: `nest` resolves 2,094 more calls (3,708 → 5,802), `tanstack-query` 2,233 (4,874 → 7,107), `zod` 1,179 (3,709 → 4,888), `trpc` 841 (2,225 → 3,066), `hono` 655 (4,371 → 5,026), `zustand` 449 (342 → 791), `cal-com` 207 and `shadcn-ui` 87; `express` is unchanged.
  
  A caller whose calls now resolve picks up its callees' effects as propagated effects, so its `logic` fingerprint moves with no change to its source. An `aburi diff` against an IR an earlier version wrote reports those callers as changed; one that scans both sides with this version does not.
- f5ab13e: `aburi diff <base>..<head>` now reads a `tsconfig` package's path aliases on the base side as it does on the head side. The base is checked out without `node_modules`, so an `extends` entry naming a package, such as `@repo/tsconfig/base.json`, found no config there, and every decorator imported through one of its aliases from a barrel re-exporting `@nestjs/common` read as `confidence: medium → high` although nobody changed it.
  
  The base scan now passes the head's workspace root as `installedRoot`, a new optional field of `ScanInput` and of `ImportResolverContext`. The TypeScript resolver looks a package the base lacks up in the head's `node_modules`. A workspace package the head's install links there is read from the base's own copy, so the base's revision of the shared config applies; a package installed from a registry is read as the head has it installed.
  
  A package entry in `extends` is also read where its links lead, as `tsc` reads it, on either side: the relative `paths` of a linked workspace package's config resolve among that package's sources rather than under `node_modules`, and a broken one is warned about once, by the name of its sources. A relative entry is read where it is written, as `tsc` reads it, so one through `node_modules` resolves its relative values there on both sides alike. The workspace root and the installed root are compared as their links lead, so a root reached through a symlink, a junction or a temporary directory that is itself a link reads the same and names a config in a warning by its path in the checkout. A config whose links cannot be followed for another reason than its absence is read where it is written, with a warning saying so.
- 6e1e180: Stop exporting `__testing_component`, a bundle of Component-detection internals that only the package's own tests used.
- db902d5: Resolve a call through a field of a declared type without LSP. `this.repo.find(id)` beside `constructor(private readonly repo: UserRepository)` now reaches `UserRepository.find`, at `medium` confidence because the value can be a subclass's, where it used to stay unresolved in the `dynamic` bucket. The type is read from the language plugin's `receiverType` and bound as the file's own names are, by its declarations and its imports, a `tsconfig.json` path alias included; it must name a class that declares the member itself, as an instance member. An interface-typed, unannotated, union-typed or inherited field still resolves nothing, as does a class reached only through a barrel or a package name, and so do the calls on one line of one Symbol when they do not all name one type. The rule is the untyped tier's last, so it resolves alike with LSP on or off, and a language server's hint is read only for a call it leaves unresolved.
  
  A caller whose calls now resolve picks up its callees' effects as propagated effects, so its `logic` fingerprint moves with no change to its source: in the NestJS showcase example each controller method gains its service's `db.read` or `db.write`. An `aburi diff` against an IR an earlier version wrote reports those callers as changed; one that scans both sides with this version does not.
  
  On the pinned benchmark repositories this resolves 904 more calls on `cal-com` (11,802 → 12,706), 373 on `nest` (3,301 → 3,674), 55 on `tanstack-query`, 13 on `trpc` and 5 on `hono`, each leaving the `dynamic` bucket; the others are unchanged. `resolveCallGraph` takes the types as `declaredReceiverTypes`, keyed by `makeSymbolCallKey(symbol, line, target)`, which `@aburi/core` now exports with the `DeclaredReceiverTypes` type.
- 77176f8: Resolve an import of a name an export clause gives a declaration of the module. `string()` through `import { string } from "./types"`, where `types.ts` writes `function stringType() {}` and `export { stringType as string }`, now reaches `stringType` at `high` confidence, and so do an alias or a namespace import of the module (`z.string()`), a barrel that re-exports the name, and a dotted call through a class exported under another name (`export { Hono as HonoBase }`). The declaration the clause names is taken over one the module declares under the exported name, which the module then does not export as that name, and so it is where a drop rule removed it: such a call stays unresolved where it used to reach the namesake. The others used to stay unresolved.
  
  On the pinned benchmark repositories this resolves 1,606 more calls on `zod` (13,796 → 15,402), 1,098 on `hono` (5,659 → 6,757) and 14 on `cal-com`.
  
  A caller whose calls now resolve picks up its callees' effects as propagated effects, so its `logic` fingerprint moves with no change to its source. An `aburi diff` against an IR an earlier version wrote reports those callers as changed; one that scans both sides with this version does not.
- 36383bb: Refuse a decorator the scan traced to another framework's package, instead of classifying it at `medium`. **Behaviour change:** a class decorated `@Controller()` from `routing-controllers` is no longer a `framework:nestjs:controller`, nor is one decorated `@Injectable()` from `@angular/core` a provider. The same holds for every module, controller, provider, filter, route and handler decorator from `tsoa` or a package under `@angular/`, `@decorators/`, `@foal/`, `@inversifyjs/`, `@midwayjs/`, `@overnightjs/`, `@tsed/` or `@tsoa/`, whether it is imported by name, renamed, as a default import, through a namespace import or through a workspace barrel that re-exports it. A NestJS decorator on the same class or method still classifies. Any other decorator that may be NestJS's is graded `medium` as before. That covers one from another package outside the workspace, which may wrap NestJS's as `@nestia/core` does, one a barrel reaches only through `export *`, one from a workspace package imported by its name, and one behind a chain the scan could not follow.
  
  `@aburi/framework-nestjs` API: `resolveDecoratorName` returns `null` for a refused decorator, `ImportedBindings.namespaces` maps a receiver to every namespace edge that binds it, and an entry of `ImportedBindings.names` carries `provenance` in place of `source` and `fromNestjs`.
  
  `ImportEdge.origins` now holds a key only for a name whose chain ended at a package outside the workspace, one that is neither a workspace file nor a workspace package. The key is recorded even when that package is the edge's own specifier, so `import { Controller } from "routing-controllers"` maps `Controller` to `routing-controllers`. A workspace package's name, or a path under it, ends the chain with no key, where a barrel's re-export of it used to be recorded as an origin. So does a specifier that can name no package: a subpath import (`#decorators`), or a bundler alias spelled `@/` or `~/`. The scan reads the package names from `ScanInput.workspacePackages`, and a caller that leaves it out has every package imported by its name, with no `paths` key, recorded as outside the workspace. `ExtractionJob` carries the names to every extractor as `workspacePackageNames`. `aburi scan` now lists every workspace package there, not only those a Component holds. It reads each manifest no Component holds on its own, and reports one it cannot read as a scan incident.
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
- fad6967: Resolve a call through a `tsconfig.json` path alias. `formatInvoice()` through `import { formatInvoice } from "@app/billing"`, where `paths` maps `@app/billing` to a workspace file, now reaches `libs/billing/src/index.ts#formatInvoice` at `high` confidence instead of being bucketed `external`. While it extracts a file whose Symbols make calls, the scan asks the language plugin's import resolver what each bare specifier the file imports names through maps to, and call resolution probes those paths against the files the scan has Symbols in, as it probes a relative specifier's. A name the mapped file does not declare is bucketed `no-match`, and a specifier that maps to no such file, a package's or a workspace package's name, stays `external` as before. `resolveCallGraph` takes the mapped paths as `specifierPaths`.
  
  On the pinned benchmark repositories, checked out without their dependencies installed: `shadcn-ui` resolves 3,140 more calls (6,390 → 9,530; `external` 21,593 → 18,085), `cal-com` 1,930 more (9,872 → 11,802; `external` 38,876 → 36,833), `trpc` 399 (1,696 → 2,095), `zustand` 173 (169 → 342), `nest` 58, `tanstack-query` 12 and `zod` 11; `express` and `hono` are unchanged. `no-match` grows by the names a mapped barrel re-exports rather than declares (`shadcn-ui` +368, `cal-com` +113, `trpc` +47, `zod` +10).
  
  Since every scan now reads the `tsconfig.json` its files are compiled under, a config the resolver cannot use, or an `extends` entry that names no installed config, is warned about in any scan, not only one with a framework plugin loaded.
- 6940062: Call every plugin's `init(ctx)` before the scan's first file and its `cleanup()` after the last plugin call, newest first, as the plugin contract has always described. An `init` that throws ends the scan with the plugin-set fault `plugin-init-failed`, so `aburi scan` exits `3` naming the plugin; a `cleanup` that throws is a warning. A plugin without either still loads; one that sets either to something other than a function is refused as `scan-plugin-misconfigured` before any `init` runs, and an object listed more than once is initialized and cleaned up once. A scan extracting on parser workers initializes and cleans up the plugins each worker loaded, on that worker, says what they log doing so once, and ends as one thread does when an `init` fails.
- 69e47c7: Resolve a call through what another call gives back. `getRepo().save()`, `builder().with(1).save()` and `repo.save()` beside `const repo = getRepo()` now reach `UserRepository.save` at `medium` confidence where `getRepo` says what it gives back: a return annotation (`: UserRepository`), a body whose every `return` gives back a `new` or a name declared with a type, a body that returns one call whose callee says so, or a `const` holding such a function by name (`export const create = UserRepository.create`). The type is bound in the file that declares the callee. A method annotated `: this`, or whose every `return` gives back `this`, gives back its receiver, so `sub.with(1).save()` reaches the `save` of `sub`'s own class, an override in a subclass included. `new UserRepository().save()` resolves too, and so does a class's own name constructed in its body (`static create() { return new UserRepository() }`).
  
  `SymbolCandidate` gains `returns`, what a call of the Symbol gives back (exactly one of `type`, `call`, `reference` and `self`), and `CallCandidate` gains `receiverCall`, the call whose result the receiver is; the TypeScript plugin sets both. `resolveCallGraph` takes `returnSources` and `receiverCalls`, which the scan gathers from them.
  
  On the pinned benchmark repositories, checked out without their dependencies installed: `zod` resolves 1,748 more calls (15,421 → 17,169), `tanstack-query` 457 (15,531 → 15,988), `nest` 416 (11,133 → 11,549), `cal-com` 223, `trpc` 97 and `hono` 82; `zustand`, `express` and `shadcn-ui` are unchanged.
  
  A caller whose calls now resolve picks up its callees' effects as propagated effects, so its `logic` fingerprint moves with no change to its source. An `aburi diff` against an IR an earlier version wrote reports those callers as changed; one that scans both sides with this version does not.
- 8a9e38b: `aburi diff` stops the head scan when the base scan fails while both run at once, instead of waiting out the whole head scan in silence before it reports the base's error. The head stops at its next file while it extracts or enriches through LSP, and otherwise at its next phase boundary up to resolving its calls; a head already past that finishes and writes its IR first. `scan()` takes an optional `signal: AbortSignal`, checked before each file it extracts or enriches and before each phase up to call resolution, and rejects with the signal's reason once it is aborted. `runScan()` takes the same option, checks it before it loads the config, and hands it to `scan()`.
- 8f8e2e1: Resolve a call through `super` without LSP. In an instance member of `class AdminService extends BaseService`, a constructor's `super(…)` now reaches the class `BaseService` and `super.find()` the `find` it declares, or inherits from the nearest class up its chain that does, at `high` confidence, since `super` names one class and no subclass's override runs in its place. The class is bound in the caller's file, by its declarations and its imports, and a class a drop rule removed is walked through as a kept one is. A member read through `super` is on the prototype, so a `find` a field holds, one a drop rule removed and one that has no Symbol end the walk unresolved, and so do `super.repo.save()`, a static member, and an `extends` the resolver cannot bind, such as a mixin call.
  
  The TypeScript plugin reports the name the class's `extends` writes as the call's `receiverType` on `super(…)` and `super.<member>`, so an effect plugin that classifies by the declared type reads it too: `super.emit(…)` in a class that extends `EventEmitter2` is an `event.publish` to `@aburi/effects-nest`. `FIELD_ASSIGNED_FUNCTION_DERIVED_BY` names the `derivedBy` tag of a member a field's function is.
  
  On the pinned benchmark repositories this resolves 240 more calls on `nest` (10,696 → 10,936), 192 on `cal-com` (24,262 → 24,454), 90 on `tanstack-query` (15,374 → 15,464), 34 on `shadcn-ui`, 10 on `hono` and 5 on `trpc`, each the class or member the TypeScript checker reaches; most of what stays unresolved extends a built-in such as `Error`.
  
  A caller whose calls now resolve picks up its callees' effects as propagated effects, so its `logic` fingerprint moves with no change to its source. An `aburi diff` against an IR an earlier version wrote reports those callers as changed; one that scans both sides with this version does not.
- 1f9485d: An entry `"..."` in `testFiles` stands for the default list, so `["...", "examples/**"]` adds one pattern to it instead of replacing it. A config that copied the default to add a pattern can write this instead, and keeps up when a release adds a default pattern, which the copy would not. A `!` pattern takes files out of the combined list, so `["...", "!src/test"]` keeps a production `src/test/` out of the default, and a list without `"..."` still replaces it. `"!..."` is rejected as `config-invalid`, since as a `!` pattern it would take nothing out.
- bf74231: Resolve `this.find()` to the member its class declares without LSP. In an instance member of `class UserService`, its methods, accessors, constructor and fields' arrows, through arrows, the TypeScript plugin now reports the class's own name as the call's `receiverType`, and the resolver reaches `UserService.find`, a method or a field's function, at `medium` confidence because the value can be a subclass's, where the call used to stay unresolved in the `dynamic` bucket. A static member, a class expression or an anonymous class, a class a function or a namespace declares, an object literal's method, a `function`, which binds its own `this`, and a method whose `this` parameter declares what `this` is carry no type, and a member the class only inherits still resolves nothing. A call through a field of `this` in such a method (`m(this: Other) { this.repo.find() }`) no longer reads the class's field either. With a language server running, its hint for a `this.<method>` call is read first, since it reads what the class inherits too, at `high` confidence, an inherited member included; the class's own member answers what the hint leaves, a declined hint included.
  
  On the pinned benchmark repositories this resolves 1,480 more calls on `cal-com` (20,681 → 22,161), 1,024 on `nest` (6,650 → 7,674), 353 on `tanstack-query`, 75 on `zod`, 62 on `hono`, 26 on `trpc` and 1 on `shadcn-ui`, each leaving the `dynamic` bucket.
  
  A caller whose calls now resolve picks up its callees' effects as propagated effects, so its `logic` fingerprint moves with no change to its source. An `aburi diff` against an IR an earlier version wrote reports those callers as changed; one that scans both sides with this version does not.
- b56e5d9: Name the middleware a tRPC procedure or base procedure runs: the base procedure its chain starts from, what each `.use(…)` on its own chain is handed and the builder each `.concat(…)` joins, in the order they run. Removing `.use(isAuthed)` from a procedure declared as a `const`, or building that procedure on `publicProcedure` instead of `protectedProcedure`, is now a logic change the report names (`middleware removed: isAuthed`) rather than a reformat, and swapping two is one with `reordered: true`. A procedure or base procedure that names any, every procedure built on a named base procedure among them, now carries `middleware`, so compared against an IR from an earlier version its logic fingerprint moves. `@aburi/core` exports the naming framework-express used as `middlewareNames`, and both plugins name middleware through it.
- bf74231: Resolve a call into a workspace package imported by its name. `sortBy()` through `import { sortBy } from "@acme/kit"`, where `@acme/kit` is a workspace package no `tsconfig.json` path maps, now reaches the declaration at `high` confidence in the file the package's `package.json` names, through its re-exports, instead of being bucketed `external`. The scan reads `exports` for the subpath, the key written out or the `*` pattern with the longest prefix, and takes every target of that entry in the order the manifest writes them, across conditions and fallback lists, so a source condition such as `"source": "./src/index.ts"` reaches the source while one naming built output the checkout does not hold is passed over; without `exports`, it reads `main`, `module`, `types` and `typings`, then the package's directory. Each path is probed as a relative specifier's, so `"main": "./index.js"` reaches `index.ts`. An `"exports": null` falls back to `main` as Node does, and a name two workspace manifests share maps to neither, since nothing tells which one an import means. They follow the paths the language plugin maps the specifier to, which TypeScript reads first. A name the package does not export is bucketed `no-match`.
  
  `WorkspacePackage` gains `entry`, the manifest's `exports`, `main`, `module`, `types` and `typings` as written, which `readWorkspacePackages` fills in, and `ExtractionJob` carries `workspacePackages` in place of `workspacePackageNames`.
  
  On the pinned benchmark repositories, checked out without their dependencies installed: `zod` resolves 8,483 more calls (4,888 → 13,371), `cal-com` 7,365 (13,316 → 20,681), `tanstack-query` 5,000 (7,107 → 12,107) and `nest` 848 (5,802 → 6,650); the others name only built output or no workspace package.
  
  A caller whose calls now resolve picks up its callees' effects as propagated effects, so its `logic` fingerprint moves with no change to its source. An `aburi diff` against an IR an earlier version wrote reports those callers as changed; one that scans both sides with this version does not.

### Patch Changes

- 6e1e180: Declare `engines.node` as `>=24`, the Node.js version the documentation already requires, so a package manager can say so on an older Node instead of the package failing at run time.
- Updated dependencies: `@aburi/types@0.9.0`

## 0.8.0

### Minor Changes

- 68b9a7a: `aburi vocab list | effects | extkinds | plugins | who-owns <value>` lists the vocabulary a scan holds the configured plugins to: the core effect ids, and every effect id, extKind, framework name and derivedBy prefix the plugins and `frameworkHints` entries declare, each with the plugin that owns it; `plugins` and `who-owns` also name the config entry that loaded each plugin. It loads and registers the plugins as `aburi scan` does, but scans nothing and calls no plugin's `init`, so it needs no language plugin. `who-owns` answers for each vocabulary a value is in, as the registry resolves it during a scan, and exits 1 when nothing owns it; `--json` writes one JSON object keyed as a manifest's `provides` is. `runVocab` drives it programmatically, and `loadPlugins` now reports the config entry each plugin came from as `listedIn`.
  
  `@aburi/core` exports the core effect vocabulary with a description for each id as `CORE_EFFECTS`, its ids as the `CoreEffectId` union, and `isCoreEffectId` now narrows to it. `@aburi/plugin-registry` exports `isUnderPrefix`, the test a prefix declaration covers a value by, and refuses a manifest whose `version` is not a string, which used to register and print as `undefined`; `aburi scan` and `aburi vocab` exit 3 for it, naming the config entry.
- bcafe89: Brand `RelativePath`, so a path nothing checked cannot be written into the IR
  
  `RelativePath` — the type of `symbols[].source.file`, `components[].roots[]` and `workspace.managers[].roots[]` — is now a branded string like `SymbolId` and `ComponentId`: it still reads as a `string`, but a bare `string` no longer satisfies it. `SourceFile.path`, the path a language plugin is handed, carries the brand, so a plugin that writes `ctx.file.path` back as `source.file` needs no change. `toDocumentPath` from `@aburi/core` is the only other way to mint one, and now takes an optional subject to name the value in its refusal.
  
  A language plugin whose candidate carries a `source.file` the path grammar refuses — a backslash, a `..` segment, an absolute path — now withdraws that file, recorded under `extractionFailures` with code `non-posix-path` and a message naming the plugin, instead of failing the whole scan at the integrity check once every file was extracted. The file keeps its recoverable parse errors, as a file withdrawn for a duplicate Symbol id does.
  
  In `@aburi/core`, `DiscoveredFile.path` and `WorkspaceCandidate.relativeRoot` are `RelativePath`. In `@aburi/diff`, the lost-file and rename maps are keyed by `string`, as `stats.skippedFiles[].path` and `GitRenameMap` are.
- f74ae9d: An effect plugin can now decline a call it recognises but cannot classify: `classify()` may return `{ declined: reason }` (`EffectDecline`) instead of `null`. A declined call that no later plugin classifies stays in `calls[]`, and the IR names it in the new `stats.declinedCalls` — plugin, owning Symbol, target, line and reason — so a call left unclassified on purpose can be told from one no plugin recognised. An empty or non-string reason, or an answer carrying both `effectId` and `declined`, fails the run with `scan-plugin-misconfigured`, and the integrity check refuses a `stats.declinedCalls` entry whose call its Symbol does not carry.
  
  `@aburi/effects-trpc` declines the `query` terminal in a file that imports `@trpc/server` (`effects-plugin:trpc:server-file-query`), `@aburi/effects-prisma` declines `$queryRaw`, `$executeRaw` and the other raw-query methods (`effects-plugin:prisma:raw-query`), and `@aburi/effects-drizzle` declines `.execute(statement)` on a Drizzle client (`effects-plugin:drizzle:raw-sql`). `aburi explain` lists a Symbol's declines under `## Declined effects`.
- eefcfb3: A language plugin's `LanguageId` is now its manifest's `languageId`, not a field of the plugin object: `LanguagePlugin.languageId` is removed, and `LangManifest` carries `languageId`. The plugin manifest schema adds it as an optional field that only a `lang` manifest may hold, and `VocabRegistry.register` requires it of every `lang` manifest. The registry refuses a token outside `[a-z][a-z0-9]*`, the reserved `slice`, and a token another registered plugin already declared (`duplicate-id`, naming both). The core refuses, with `scan-plugin-misconfigured`, a language plugin handed to `scan` whose manifest carries no string `languageId` (before any file is parsed) and a Symbol id whose prefix is not the minting plugin's `languageId`. `EffectsManifest` and `FrameworkManifest` no longer admit a `languageId`. `LANGUAGE_ID_PATTERN` and `RESERVED_LANGUAGE_IDS` move to `@aburi/types`, beside `LANGUAGE_ID_GRAMMAR`, the unanchored grammar, and `@aburi/core` no longer exports `RESERVED_LANGUAGE_IDS`.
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

- Updated dependencies: `@aburi/types@0.8.0`

## 0.7.0

### Minor Changes

- 91e25b7: The workspace root now honours a working tree whose repository is kept elsewhere. While `GIT_DIR` or `GIT_WORK_TREE` is set, the CLI asks git for the top of the working tree (`git rev-parse --show-toplevel`) and roots there: at the top `GIT_WORK_TREE` or `core.worktree` names, or, with neither set, at the directory it runs in, as git does, unless a `.git` lies above it. A bare repository, which has no working tree, leaves the walk as it was. `detectWorkspaceRoot` takes git's answer as the new `workTree` option (`GitWorkTree`: `{ top }` or `"start"`) and stops at that top the way it stops at a `.git`, meeting it as the ancestor of the start with the same real path. So `aburi diff <base>..<head>` on such a working tree, with a workspace marker above it, no longer roots the head above the base worktree and reports every Symbol as moved under the work tree's name.
- 4bf1c03: A detected component's `publicApi` entries are now written from the workspace root, like `roots[]` and every Symbol id. `"exports": { ".": "./src/index.ts" }` in `packages/a/package.json` now gives `packages/a/src/index.ts` rather than `src/index.ts`. A diff against an IR scanned before this release reports each such component's `publicApi` as changed. A package at the workspace root keeps its entries as they were.
  
  `aburi scan` now writes one line on stderr for each string `package.json` value that gives no entry: a directory, the package directory, an absolute path, a first segment that reads as a drive, a `..` segment, or a backslash. The line names the component, its manifest, the field and the value, in the order the manifest holds them. For example: `⚠ Component "demo": package.json#main is "./lib/", a directory rather than a file, so it gives no publicApi entry.` Only detected components get these lines; a component declared in `aburi.json`'s `components` has none. `aburi diff` writes the same lines for each of its scans, labelled with that scan (`⚠ base ref "main": Component …`).
  
  `detectComponents` now returns `{ components, ignoredPublicApi }` in place of the `Component[]` it returned before. `@aburi/core` exports the new `DetectComponentsResult`, `IgnoredPublicApi` and `IgnoredPublicApiReason` types. `ScanReport` gains the required `ignoredPublicApi`, so a caller that builds a `ScanReport` itself has to supply it.
- df4abcb: Effects and calls that share a line now keep the order the language plugin wrote them in, which is source order, as the IR schema states. Before, they were sorted by target. Swapping two effects written one after another on one line (`await a.save(); await b.log()` becoming `await b.log(); await a.save()`) now moves the `logic` fingerprint, and renaming one of the targets no longer reorders them. Source order is not run order for nested calls: `@aburi/lang-typescript` writes a call before the calls inside it, so `publish(await write())` lists `publish`, then `write`.
  
  A Symbol with two or more locally detected effects on one line, whose targets were not already in that order, gets a new `logic` fingerprint once. An IR scanned before this release, compared with one scanned after, reports those Symbols as logic changes and trips `--fail-on logic-changed` or `changed`, and there is no `grammarRevision` counterpart for `logic` to warn you that a stored IR predates this release. No `api` or `syntax` fingerprint moves. The Markdown projection keeps the IR's order within a line, so it lists a Symbol's same-line effects and calls in the new order too. On this repository, scanning one tree with both versions moves no fingerprint, with the TypeScript plugin alone and with each showcase example's effect plugins, and a diff of the two IRs reports nothing; with the TypeScript plugin alone, 1,081 of its 4,787 Symbols list their same-line calls in a new order in `calls[]`. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed plugins and is unaffected.
- 3b3d306: Move the documentation site and the JSON Schemas to `aburi.dev`
  
  The four schemas now identify themselves as `https://aburi.dev/schema/...`, and that is the `$schema` an IR, a diff, an `aburi init` config and every bundled plugin manifest carries. The site, including the schemas under `/schema/`, is served from `https://aburi.dev`.
  
  Nothing written before has to change. Each schema's `$schema` now accepts the `aburi.kage1020.com` URL it carried until now beside the `aburi.dev` one, so an existing `aburi.json`, a plugin manifest naming the former host, and a committed IR all stay valid v1: `aburi diff` and `aburi explain` read such an IR, and a base and head that differ only in which host they name are diffed as one schema version. The former host keeps answering, so an editor resolving an old `$schema` line still finds the schema.
  
  `@aburi/types` exports the URLs Aburi writes — `IR_SCHEMA_URL`, `DIFF_SCHEMA_URL`, `CONFIG_SCHEMA_URL`, `PLUGIN_SCHEMA_URL` — and `isIRSchemaURL`, which accepts every `$schema` the IR schema does. The generated `$schema` types widen to the two values each schema accepts.
  
  An earlier `@aburi/cli` accepts only the former host, so it refuses everything this release writes: the `aburi.json` that `aburi init` writes (or one whose `$schema` line follows the docs) fails with `config-invalid` at exit 2, an IR from `aburi scan` is refused by `aburi diff <files>` and `aburi explain`, and a plugin from this release fails to load. Upgrade the CLI first — including a GitHub Action `version:` pinned to an earlier one — and then the configs and plugins.
- 222f10e: `walkReceiverChain` and `chainCalls` export the walk down a call's receiver chain that `calleeName` reads. The TypeScript plugin's `call-statement:` entry and `chained-call` tag are read off it too, and so are the calls Express checks for a `.route()` path and names middleware from. A framework's name for a registration and the `call-statement:` entry can no longer drift apart, and no entry or name moves.
  
  `chainCalls` passes an index as it passes a member access. A `const`, a default export or a class field whose value calls through an index now gets the functions its chain invokes or is handed before the index, as it already did through a member access. For example, `export const h = (() => { q() })()["run"]()` gets the invoked function as its body, with `invoked-function` on `derivedBy` and `q` in `calls[]`; before, that function was on no Symbol. Such a Symbol's `logic` fingerprint moves once where the function has rules or effects, and its `api` and `syntax` fingerprints stay. `hasRouteArguments` likewise finds a `.route()` path before an index, so `app.route("/users")["get"](listUsers)` hands it a handler. No registration the TypeScript plugin extracts has an index on its chain, so no route or middleware moves.
- 9ecce88: A call through `this` or `super` carries `thisBinding`, what `this` is where the call is written: the class in a static block or a static member, an instance in an instance member. The LSP pass looks a `this.m()` hint's member up on that side, so the class Symbol's calls in static blocks and field initializers no longer guess: a static block's or static field's `this.create()` resolves to `static create()` and an instance field's to the instance `create()` when a class declares both, and an instance field's `this.find(q)` beside a `static find()` and a `find` field with no Symbol is left unresolved instead of pointing at the static.

### Patch Changes

- 7c14949: `@aburi/types` exports `lastSegment`, the last segment of a qualified Symbol name that the api fingerprint hashes (`InvoiceService.createInvoice` → `createInvoice`, `C::Inner.g` → `g`). The core's `lastQnameSegment`, the diff's name matchers and the Markdown report's name-row check each carried their own copy of it; they now read this one, so the report cannot call a name change explained while the fingerprint disagrees. No fingerprint, pairing or report line moves.
  
  `@aburi/diff` no longer exports `lastSegment`. Import it from `@aburi/types`, which answers the same for every qualified name a language plugin writes and gives `""` for an empty one, as the diff's copy did.
- af6e926: `workspace.managers[]` now holds one entry per tool. A pnpm workspace that declares its packages in both `pnpm-workspace.yaml` and `package.json#workspaces`, with `pnpm-lock.yaml` beside them, listed pnpm twice: the IR read `[{"tool":"pnpm","roots":["packages/a"]},{"tool":"pnpm","roots":["packages/a"]}]`, the `workspace.md` header `pnpm (packages/a), pnpm (packages/a)`, and `aburi init` printed `managers: pnpm, pnpm`. The two entries are now one, whose `roots` are every root either manifest declares. Components were already detected once per directory and do not change.
  
  An IR scanned before this release, compared with one scanned after, differs only in `workspace.managers`, which no fingerprint reads, so `aburi diff` reports no Symbol for it.
- 3ad51fe: Depend on vscode-jsonrpc 10 and vscode-languageserver-protocol 3.18.5, the protocol release built on it.
- cd3ad5a: Depend on yaml 2.9.1 (`@aburi/core`) and web-tree-sitter 0.27.1 (`@aburi/lang-typescript`).
- Updated dependencies: `@aburi/types@0.7.0`

## 0.6.0

### Minor Changes

- 19ead65: A qualified call whose head is bound to a declaration that lacks the member now stops there, instead of linking to a same-named member of another file. Two cases used to go on to component and workspace scope, which compare the whole target with `Symbol.name` and ignore bindings.

  - **The head is bound to a declaration whose members are Symbols:** a class, enum or namespace, or a `const` holding an object literal, whether the caller's file declares it or a named import of a module declaring it binds it. Before, `Logger.log()` beside `class Logger {}` or through `import { Logger } from "./base-logger"` linked to another file's instance method `Logger.log`. It gained a `via: "call"` dependency on that method and inherited its effects: a `db.write` from a file the caller cannot reach. A dropped declaration binds as well, so `class Logger { level = 1 }`, dropped as a pure DTO, stops the search too. In the caller's own file, a kept member of such a dropped declaration is now reached, as an import of it already was. So `Config.load()` beside `class Config { static readonly A = 1 }` and `namespace Config { export function load() {} }` now resolves to `Config::load`.
  - **An alias, a default import or a namespace import binds the head.** Component and workspace scope could only match such a target to a namesake, so `B.log()` through `import { Logger as B } from "./barrel"`, `L.log()` through a default import of a module with no default export or of an anonymous `export default class`, and `ns.Logger.log()` all stop. This holds for a bare specifier too: `path.join()` through `import * as path from "node:path"` stays bucketed `external`, and no longer links to a workspace Symbol named `path.join`.

  Both cases are now unresolved, bucketed `no-match` (`external` for a bare specifier), as a missing member already was when nothing else in the workspace shared its name. Other heads still reach component and workspace scope: a head bound by nothing; a `const` from `require(...)`, from a destructuring or from any value the resolver cannot see; a `declare`d one; a function. So does a named import that keeps the exported name of a bare specifier, of a module with no Symbol, or of a module that does not declare the name, such as a barrel re-exporting it. That is how such a call reaches the declaration it names.

  A call that no longer resolves leaves `calls[].resolved` and `dependencies[]`, with or without an effect plugin, and takes any effects it carried with it. `stats.callResolution` counts it under `noMatch` (or `external`) instead of `resolvedCalls` or `ambiguous`. A call that now resolves moves the other way. Where an effect plugin classified the callee's calls, the caller and every caller that inherited those effects move `logic` although nobody edited them. An IR scanned before this release, compared with one scanned after, then reports them as logic changes and trips `--fail-on logic-changed` or `changed`. No `api` or `syntax` fingerprint moves. On this repository, scanning one tree with both versions gives a byte-identical IR: none of its 8,630 calls is resolved differently. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed plugins and is unaffected.

- c6ce311: An effect classification that runs past `classifyTimeoutMs` is now kept rather than dropped. `classify()` is synchronous, so its answer has already been computed by the time the clock is read. Dropping it saved no time and made the IR depend on how busy the machine was: the first classification in a process, on a loaded runner, could lose a real `db.write`, and with it the `logic` of its Symbol and of every caller it propagates to. The call is now classified, or handed to the next plugin when the answer was `null`, exactly as a fast call would be. The overrun is still recorded in `stats.effectClassifyTimeouts`, and the scan's warning now reads `N effect classification(s) ran past the per-call budget; their results were kept.` An overrun now changes that record and nothing else in the IR.

  An IR whose stats list no overrun keeps every fingerprint. One that lists overruns gains the effect of each one no later plugin claimed, so those Symbols and their callers get a new `logic` value once. For a plugin that overran on every call, that means effects it never contributed before. An IR scanned before this release, compared with one scanned after, reports those Symbols as logic changes, and there is no `grammarRevision` counterpart for `logic` to warn you that a stored IR predates this release. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed version and is unaffected.

  A kept classification also meets the vocabulary check, which a dropped one skipped. With `strict` on (the default), an effects plugin that emits an effect id its manifest does not declare now fails the scan with `vocab-undeclared` even when that call overran, and with `strict: false` the id is listed in `aburi-vocab-discovered.json`. Before, a slow enough call let such a scan pass. Core effect ids such as `db.write` are exempt, so only plugins with their own vocabulary can meet this.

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

- dde9172: A NestJS decorator re-exported through a workspace barrel is now graded by the module that declares it, so `import { Controller } from "@app/common"`, where `@app/common` is a `tsconfig.json` path alias to a barrel that re-exports `@nestjs/common`, classifies at `high` confidence rather than `medium`. The same holds for a relative barrel (`../common`), for a chain of barrels, for a decorator renamed on import or read through a namespace import, for a barrel that republishes an import in an export clause or as its default export, and for one that re-exports `@nestjs/common` as a namespace (`export * as nest from`). A barrel that re-exports a competing library, declares the decorator itself, exports `@nestjs/common`'s only under another name, imports it only for its own use, or reaches it only through `export *` still grades `medium`, as does an alias that maps to no file in the workspace.

  The new `ImportEdge.reexports` says what a module exports through an edge: `{ imported, exported }` for each name a re-export or a republished import exports, with `imported: "*"` for a whole module. The TypeScript plugin writes it. Before framework classification the scan follows each name a decorator binds through those entries alone, and records on the new `ImportEdge.origins` the module outside the workspace the name comes from. `origins` is the scan's to write: `ParseResult.imports` is typed without it, and one a language plugin returns is dropped. A bare specifier reaches a barrel through the new optional `LanguagePlugin.createImportResolver`, which the TypeScript plugin implements by reading the nearest `tsconfig.json` (or `jsconfig.json`): `compilerOptions.paths` and `baseUrl`, through `extends` chains, relative or from a package, and `${configDir}`. It reads a config with a byte order mark and an empty one as `tsc` does, and warns once about a config it cannot read or parse, an `extends` entry that names no config, and a `paths` or `baseUrl` value `tsc` refuses. A resolver failure ends the chain without an origin; the first is a warning and a plugin whose resolver failed more than once is warned with the count. Only decorators are followed, and only when a framework plugin is loaded, so a barrel is parsed at most once more per scan, a scan without framework plugins does no extra work, and the time a chain takes does not count against the importing file's `parseTimeoutMs`. A framework plugin that grades provenance reads `edge.origins?.get(importedName) ?? edge.source`. `@aburi/core` exports `decoratorReference`, which reads the name a decorator is looked up by, and `AsyncMemo`, `describeJsonType` and `errorCode`.

  A controller, provider or route that reached its decorator through such a barrel moves from `medium` to `high`, so an IR scanned before this release, compared with one scanned after, reports a `confidence: medium → high` change on each. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed plugins, but it scans the base in a fresh worktree with no `node_modules`, so `paths` that a package's config supplies through `extends` apply only to the head: a decorator reached through one of those aliases reads as moving from `medium` to `high` in every such diff.

- 7d4dbf9: A default export written as a call handed a function, which `@aburi/lang-typescript` now gives a `<default>` `const` Symbol, can take a framework role. `@aburi/framework-next` gives an App Router file's role (`page`, `layout`, `template`, `loading`, `error`, `not-found`) to a default-exported `const` that carries `call-argument-function`, so `export default withAuth(function Page() { … })` and `const Page = withAuth(() => { … }); export default Page` are pages; a `const` default export whose call is handed no function is still not one. `@aburi/framework-react` reads `export default memo(function Row() { … })` as a `framework:react:memo`, and `forwardRef(…)` as a `framework:react:forward-ref`, as it reads the same call bound to a `const`. It reads the call through `@aburi/core`'s `declaratorValue`, which now returns a default export statement's value, read through `unwrapValue`, when asked for the name `<default>`, and `null` for any other name. `@aburi/types` exports the token as `CALL_ARGUMENT_FUNCTION_DERIVED_BY`; nothing a scan writes changes.

  The `api` fingerprint reads `extKind`, so it moves once for a `const` App Router component bound apart from its default export. One with no role takes `framework:next:<role>`. One that `@aburi/framework-react` classified moves too when `@aburi/framework-next` is listed before it in `frameworks`, since the first framework that answers classifies the Symbol: `const Page = memo(function Page() { … }); export default Page` in `app/**/page.tsx` goes from `framework:react:memo` to `framework:next:page`. Listed the other way round, it stays a memo. An IR scanned before this release, compared with one scanned after, reports those Symbols as api changes, and the Markdown projection's Boundary effect surface, which lists Symbols by a `framework:` extKind, gains or loses those of them that have effects. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed plugins and is unaffected.

- 3b52db9: A call through a default import resolves to the module's default export

  `import connect from "./client"` was read as a named import of `connect`, so `connect()` linked at `high` confidence to the module's named `connect` (and took its effects) when the default export was another function, and a default export that was anonymous (`export default () => …`) or imported under another name than its declaration's was never reached. The language plugin now reports a default binding as `default as <local>`, as `{ default as x }` already was, and call resolution looks it up as the file's `<default>` Symbol or the declaration carrying `export-default`, including a member reached through it (`Svc.run()`). A module with no default export leaves the call unresolved, bucketed `no-match`, and one with two (TS2528) leaves it `ambiguous`. `@aburi/core` exports the `"default"` half of that spelling as `DEFAULT_EXPORT_NAME`. The NestJS plugin reads a default-imported decorator by the name the file gave it, at `high` from `@nestjs/*` and `medium` from anywhere else, and `import { default as Controller }` now classifies the same way instead of being matched as `default`, which no vocabulary lists.

  A default export that is a value (`export default withAuth(Page)`), a member of an anonymous default class and a default re-exported from another module stay unresolved, as they were. A language plugin that reports a default import as a bare name is read as before: nothing checks the spelling.

  A call that resolves differently can change the effects its caller inherits, so with an effect plugin loaded this moves the `logic` fingerprint of every Symbol whose propagated effects change with it. A NestJS class or method whose decorator is imported as `{ default as … }` now classifies, which moves its `api` fingerprint. An IR scanned before this release, compared with one scanned after, reports those Symbols as changed. On this repository, which has no relative default import in its scanned sources and loads no effect plugin, scanning one tree with both versions gives a byte-identical IR. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed plugins and is unaffected.

- dfffac9: A name a destructuring parameter binds now shadows outer names. `function f({ save }) { save() }` used to link `save()` to an imported or file-scope `save` and take on its effects, because the parameter was known only by its pattern text. Each `Signature.inputs` entry for a destructuring parameter now lists the names it binds in a new optional `bindings` field, and the call resolver treats each of them as a parameter, the same as `function f(save) { save() }`. A rest parameter whose binding destructures lists them too (`...[save]` is `{ name: "[save]", type: "", rest: true, bindings: ["save"] }`), while a single-name parameter, `...save` included, has no `bindings`: its `name` is already the binding, and neither has a pattern that binds no name, such as `{}`. Where a syntax error leaves text inside the pattern that the parser could not place, or the pattern holds an expression that is not a binding (`{ a: obj.b, c }`), only the names the parser placed are listed, and the file is scanned as before. A malformed array pattern such as `[a, ?, b]` lists `a` and `b`.

  A function that calls, by its bare name, a Symbol that one of its own destructuring parameters binds, as in `function f({ save }) { save() }` with a `save` declared in or imported into the module, no longer links that call. Its edge leaves `calls[].resolved` and `dependencies[]` and takes the effects it carried with it, and because `logic` is computed after effect propagation, the function and every caller that inherited those effects move `logic` although nobody edited them. An IR scanned before this release, compared with one scanned after, reports them as logic changes and trips `--fail-on logic-changed` or `changed`. No `api` or `syntax` fingerprint moves, since neither reads `bindings`. On this repository, where no destructuring parameter binds a name its own file imports or declares, scanning one tree with both versions keeps all 3,270 Symbol ids and moves no fingerprint, no `calls[].resolved` and no dependency; 7 parameters gain `bindings`. There is no `grammarRevision` counterpart for `logic` to warn you that a stored IR predates this release. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed plugin and is unaffected.

- 13f8ba9: Files in a directory whose name starts with a dot, and dot files, are now scanned. Discovery kept every path with a dot-prefixed segment out, as a side effect of keeping `.git` out, so a GitHub Action written in TypeScript under `.github/actions/<name>/src`, Storybook's configuration in `.storybook` or a VitePress theme in `docs/.vitepress` got no Symbols, no place in `stats.totalFiles` and no `stats.skippedFiles` entry, and `ignore` could not bring them back. With `src/a.ts`, `.github/actions/deploy/src/main.ts` and `.storybook/main.ts` tracked, `aburi scan` printed `1 kept · 0 dropped · 1 files`; it now prints `3 kept · 0 dropped · 3 files`, with `ts:.github/actions/deploy/src/main.ts#run` and `ts:.storybook/main.ts#config` beside `ts:src/a.ts#a`. No walk lists a `.git`, whatever its patterns spell, and a directory below the workspace root that holds one, a `.git` directory or the `gitdir:` file a linked worktree or a submodule keeps, is another checkout whose files are not scanned. That covers a worktree at `.worktrees/feat` or `.claude/worktrees/feat`, a nested repository, a populated submodule, and the base worktree `aburi diff` creates under an in-repository `TMPDIR`; a `.git` file that is not a `gitdir:` pointer marks nothing. Yarn's `.yarn/`, `.pnp.cjs` and `.pnp.loader.mjs` are core patterns: Yarn's own setup commits its release, plugins and editor SDKs, and under zero-installs its Plug'n'Play loader. So is VitePress's `.vitepress/cache/`, which `vitepress init` leaves out of `.gitignore`. In `ignore`, in the core patterns and in a language plugin's drop patterns, `*` and `**` now match a name that starts with a dot, so `"ignore": ["docs/**"]` leaves out `docs/.vitepress/` as well.

  Component detection follows: the language census counts files in dot directories, and the nx detector finds a `project.json` in one, as nx itself does. Neither reads another checkout, and the nx search passes over `.nx/cache`, `.nx/workspace-data` and `.yarn/cache`, as nx's own walk does, whatever `.gitignore` says. The resolution of `pnpm-workspace.yaml` and `workspaces` patterns still reads them as pnpm and npm do: `packages/*` does not match `packages/.template`, `.github/actions/*` matches `.github/actions/deploy`, and a package in a nested checkout is still found.

  What an IR scanned before this release, compared with one scanned after, shows:

  - Files of a claimed extension under a dot directory, and dot files such as `.eslintrc.js`, are scanned, so their Symbols are reported as added, once, and a gate on `added` trips. A file among them over `maxFileSizeBytes` now appears in `stats.skippedFiles`. Calls into them now resolve, so their callers gain `dependencies[]` edges and, with an effect plugin loaded, the effects that propagate along them, which moves those callers' `logic` fingerprints.
  - The language census counts every extension it knows, whether a plugin claims it or not, so ten or more `.github/scripts/*.py` files that are at least 5% of a component's files add `py` to its `languages`, and `aburi init` writes that into `aburi.json`. An nx project kept in a dot directory becomes a Component of its own, taking its files' Symbols from the Component that held them.
  - A checkout nested in the workspace is no longer scanned, wherever it sits. One in a directory without a leading dot (`worktrees/feat`, a nested repository, a populated submodule) was scanned as part of the workspace around it: its Symbols leave the Document, and an nx project in it is no longer a Component. `aburi diff` already left submodules out of both file scans.
  - A dot directory that cannot be listed and that `.gitignore` does not exclude, such as a container's `.pgdata/` owned by another user, now ends the run at exit 1, as any directory that cannot be listed does. No walk entered one before.

  On this repository, scanning one tree with both versions counts four more files under `docs/.vitepress/` and `.claude/`, adds 18 Symbols from two of them, one of those dropped, and one dependency edge between them, and moves no fingerprint.

  Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with this release, so each of these changes shows on both sides or on neither.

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

- b2155c1: The names a module exports a declaration under are an input of its `api` fingerprint. They were recorded in `derivedBy` and read by no fingerprint, so `const handler = NextAuth(options)` with `export { handler as GET }` becoming `export { handler as GET, handler as DELETE }`, a clause renaming its export (`export { connect as open }` → `export { connect as start }`) or `export default function Page` becoming `export function Page` moved nothing, and `aburi diff` reported no change: a new `DELETE` endpoint got past a CI gate unreported. The `api` input now holds each name `derivedBy` exports the Symbol under (`export-keyword` its own name, `export-default` the name `default`, `export-clause:<name>` that name), once each and sorted, so each of those edits is an API change. The keyword and a clause exporting a declaration under its own name (`export function f` and `function f` with `export { f }`) give the same name, and the names are sorted, so neither the spelling nor the order a module writes its clauses in moves the fingerprint. The input is left out when the names are the Symbol's own name alone, or none, so such a Symbol hashes as it would without them. `exportNames` and its input type `ExportEvidence` are exported; the fingerprint, the diff and `@aburi/framework-next` read the names through it.

  This moves the `api` fingerprint of every Symbol exported under a name besides its own: a declaration exported through a renaming clause, or one with a name that is the module's default export (`export default function Page`, `export default Page`). An anonymous default export keeps its fingerprint. In a Next.js App Router project nearly every page, layout and component file is written `export default function Page` (or `export default Page`, or `export { Page as default }`), so there most of the app moves. An IR scanned before this release, compared with one scanned after, reports those Symbols as API changes and trips `--fail-on api-changed`. On this repository, scanning one tree with both versions moves the `api` fingerprint of one of its 3872 Symbols, a script's `export default function vendorGrammars`, and on NestJS's of none. Rescan the base rather than comparing against a stored IR: `aburi diff <base>..<head>` scans both sides with the installed plugins and is unaffected.

- bb90fea: New package `@aburi/framework-trpc` classifies the server side of tRPC as Boundaries: the `initTRPC` instance (`framework:trpc:instance`), routers and merged routers (`framework:trpc:router`), `query` / `mutation` / `subscription` procedures (`framework:trpc:procedure`), base procedures such as `t.procedure.use(isAuthed)` (`framework:trpc:base-procedure`) and middleware (`framework:trpc:middleware`), each a `const` whose own declarator holds the shape. A procedure's resolver is a function, an async generator, a name for one, or a call that returns one, and the bare `t.procedure` is a base procedure only off a plain name in a file that imports `@trpc/server`. Confidence is `high` in a file that imports `@trpc/server` and `medium` elsewhere. `aburi init` now writes `framework-trpc` for a workspace that depends on `@trpc/server`, where it used to report the framework as unmapped. The `@aburi/effects-trpc` README names the new package as the one that covers server-side routers.

  `@aburi/core` exports `receiverChain`, the receiver walk `calleeName` names a call by, with each property and method on the way, and `writtenChildren`, a node's named children without comments. `@aburi/framework-express` reads its arguments through the latter.

- f32e45b: `.gitignore` is now matched by Aburi's own port of git's matcher rather than the `ignore` package, so discovery keeps and drops the files git does, apart from the differences that stay by design: matching is case-sensitive whatever `core.ignoreCase` says, a tracked file that matches a rule is still left out, `.git/info/exclude` and `core.excludesFile` are not read, and a rule over 4,096 bytes or a `.gitignore` of 100 MiB or more ends the scan with the file named.

  A deeper `.gitignore` that re-includes a directory (`!ourlib/` under a root `third_party/*`) now brings its files back; they used to be missing from the IR, `stats.totalFiles` and `stats.skippedFiles` alike. `src/**/` matches directories only, a lone `!` no longer undoes the rules before it, and POSIX classes, `\?` and a leading `]` in a bracket now match. Some files move the other way: a trailing tab or no-break space is now part of the rule, so `dist<TAB>` no longer leaves out `dist/`; `?` takes one byte, so `?.ts` no longer matches `é.ts`; a reversed range such as `[z-a]` now matches its first end; and a rule is cut at a NUL byte, so `foo<NUL>bar` now leaves out `foo`. Rule length is measured in bytes, and a rule git can never match, such as one with an unterminated bracket, now matches nothing instead of failing the scan. A rule built of many `*`, such as `*a*a*a*a*a*a*a*a*a*a*b`, no longer takes seconds for each file it is asked about.

  Where a `.gitignore` now decides a file differently, an IR scanned before this release, compared with one scanned after, reports the Symbols of each such file as added or removed, once; Symbols in unchanged files that call into them can report changed fingerprints, because the effects that propagate to them changed; and a component's `languages` is counted over the new set of files. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with this release and is unaffected.

- b7a7148: `@aburi/types` exports `ImportBinding`, an `ImportEdge.symbols` entry split into the name the module exports and the local it binds. `@aburi/core`'s `ImportBinding` is now that type, so its fields are read-only, and `ImportBindingHalves` from `@aburi/plugin-registry/plugin-input` is an alias of it.
- a6cd1ac: LSP enrichment now hovers the call's own method for a `this.<method>` / `super.<method>` call. It searched the line for `this.save` as a bare substring, so an occurrence that was not the call drew the hover: `this.saveAll(); return this.save()` resolved `this.save` to the `save` of whichever class declares `saveAll`, `this.handlers.forEach(() => this.handle())` reached the `handle` of whichever class declares `handlers` instead of the override, and `mythis.foo(); this.foo()` linked `this.foo` to an unrelated class, all at `high` confidence, and the caller's `signature.inferredThrows` took that member's `@throws`. The search now matches whole tokens by the full identifier rules (`this.保存する(); this.保存()`), passes over a property of something else (`ctx.this.save()`), and skips strings and comments on the line, while a call inside a template literal's `${…}` is still found. An optional call, `this?.save()`, was never found and now is. Where a prose apostrophe hides the call from that reading, as in JSX text (`<p>Don't {this.title()}</p>`), the call is found when it is the line's only occurrence; with two (`<p>Don't {this.save()} {this.save()}</p>`) neither is hovered any more.

  Calls change only where the search used to land off the call — either on the wrong member, or inside a string or comment where the hover answered nothing — and on the two shapes just named. With an effect plugin loaded, a caller whose call now resolves differently, or at all, inherits different effects, which moves its `logic` fingerprint, so an IR scanned before this release, compared with one scanned after, reports it as changed. Without `lsp.enabled` or without an effect plugin, no fingerprint moves. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides and is unaffected.

- f9d300c: LSP enrichment opens each file under the language id its extension names: `.tsx` as `typescriptreact`, `.jsx` as `javascriptreact`, `.js`, `.mjs` and `.cjs` as `javascript`, and `.ts`, `.mts` and `.cts` as `typescript` as before. All eight used to be opened as `typescript`, so the server read the JSX in a `.tsx`, `.jsx` or `.js` file as type assertions, and a `this.<method>()` call inside a JSX expression hovered as `any` and landed in `hintsRejected.ownerClassNotFound`. Such a call can now resolve like the same call outside JSX, provided the server answers for the document type it is now told. A file whose extension has no known id is still opened under its language's id, and each language and extension that has to be guessed this way is now reported once.

  A configuration that leaves the pass nothing to do is now reported instead of passing in silence: an `lsp.servers` key that names no loaded language plugin, such as `typescript` where the plugin id is `ts`, and a configuration in which no key matches at all, `"servers": {}` and `aburi scan --lsp` over a config with no `lsp` block included. `stats.lspEnrichment.enabled` now keeps its schema's promise: it is `false` when no language the scan found Symbols in has a server configured, and `aburi scan` says so. These lines arrive with the scan's other incidents, labelled with the side under `aburi diff`, rather than through the log. The docs and config schema now give `ts` as the key, and the `@aburi/types` patch carries the regenerated `lsp.servers` descriptions.

  `EnrichmentInput` takes the loaded plugins' language ids as a required `languageIds`, which `scan` fills in; a direct caller of `enrichWithLsp` passes them, or `null` to check no key. The lines come back as `EnrichmentResult.warnings` and `ScanResult.lspWarnings`, and as `ScanReport.lspWarnings` in the CLI. Minor for `@aburi/cli` rather than patch: `ScanReport` gains the required `lspWarnings`.

  Without `lsp.enabled`, which is off by default, or without an effect plugin, no fingerprint moves. With both, a caller in a `.tsx`, `.jsx`, `.js`, `.mjs` or `.cjs` file whose `this.*` call now resolves inherits that callee's effects, which moves its `logic` fingerprint, so an IR scanned before this release, compared with one scanned after, can report such a caller as changed. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed version and is unaffected.

- 1a41bef: LSP enrichment no longer guesses which class a hover means when two files declare a class of that name. A hover gives the owner class by name only (`(method) Repository.save()`), and when the caller's file declared nothing of that name the pass took the first one by Symbol id, so `this.save()` in a class extending `models/repository.ts`'s `Repository` could get a `high` edge into `lib/repository.ts`, a file the caller never imports. It now takes a class of that name in the caller's file, and otherwise the one class of that name elsewhere; when there are several, it writes no hint and counts the hover under `hintsRejected.ownerClassNotFound`. Among several, a dropped class that lacks the member is set aside, while a dropped class that has it still counts. Something of that name in the caller's file that is not a class, such as an interface or a `const` holding an object literal, is passed over; a `const` there used to give the call a `high` edge into the object's member. `@aburi/types` carries the reworded description of that bucket.

  The member is now looked up only in the file that declares the owner class, under that class's id with the member's name appended. The pass used to try the caller's file and then take any Symbol in the language named `Repository.save`, wherever it was, and that search by name is gone. A member that is not where the owner class's id says, or a class in the caller's file that lacks the member while another file's class has it, now leaves the call without a hint and is counted under `hintsRejected.memberNotFound`.

  A call these rules now decline could be resolved before, to a class or member the name alone could not single out, whether or not it was the one meant; and a call that went into a `const`'s member now goes to the class. With an effect plugin loaded, the caller loses that callee's effects or takes another's, and so does every Symbol in its transitive callers' closure, so each one's `logic` fingerprint moves unless it already carries an effect on that target. An IR scanned before this release, compared with one scanned after, can therefore report any of them as changed. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed version and is unaffected.

- 6be7d2e: LSP enrichment now reads typescript-language-server's answers in the shapes that server sends. A `@throws` tag rendered as `*@throws* — {NotFoundError} …` or `*@throws* — RangeError` fills the caller's `Signature.inferredThrows`. So does a tag whose wrapped description the server starts on the line after the tag, and a `{@link X}`, `{@linkcode X}` or `{@linkplain X}` that tsserver renders as a tag of its own. The text is read by the rule `signature.throws` follows, so a tag whose text is a description still names nothing. One shape differs: braces the source writes on the line below the tag are a description to `signature.throws`, but the hover renders them like braces right after the tag, so their type is read.

  `this.` calls inside a generic class (`(method) Store<T>.count()`) resolve to their member, and so do calls inside a static method, which reach the static `Class::m`. A method's call looks up a member of its own kind only, since TypeScript never lets `this.m` reach the other kind. A call the class Symbol holds, from a `static {}` block or a field initializer, resolves only when the class declares one kind of that name.

  Decorated methods, decorated exported classes and anonymous default exports get their `startColumn` / `endColumn`, and so does a method whose decorator closes on its own line (`}) list() {`). A decorated declaration starts after its decorators, at its first modifier or else at its name, so a decorator on the declaration's own line no longer gives the `@`'s column. A class whose IR line is its first decorator's own keeps that decorator's column.

  `inferredThrows` and the columns are not fingerprint inputs, but call edges are. A call that now resolves stayed unresolved before. A call from a static method resolved to an instance member of the name, and now reaches the static, or nothing when the static has no Symbol. A call from a static block or field initializer, in a class declaring both kinds of the name, resolved to the instance member and now has no edge. With an effect plugin loaded, the caller takes that callee's effects, takes another's or loses them, and so does every Symbol in its transitive callers' closure, so each one's `logic` fingerprint moves unless it already carries an effect on that target. An IR scanned before this release, compared with one scanned after, can therefore report any of them as changed. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed version and is unaffected.

- ad21560: A JSON file that opens with a UTF-8 byte order mark is now read as it would be without one. PowerShell 5's `Out-File` and `Set-Content` write that mark under `-Encoding utf8`, and Node's `require()`, npm and pnpm read past it, but Aburi handed it to the parser: a `package.json` that opened with one stopped `aburi scan` and `aburi init` with `Failed to parse JSON at <workspace>/package.json`, exit 1, and an `aburi.json` that did stopped `aburi scan` with `Failed to load Aburi config: Config at <path> is not valid JSONC: InvalidSymbol at offset 0 (len 1)`, exit 2. One leading mark is now read past by component detection in a package's `package.json` or `project.json`, and in the root `package.json`, whether detection or the workspace-root walk reads it (`pnpm-workspace.yaml`, `Cargo.toml` and `pyproject.toml` already were); by the config loader in `aburi.json` and `aburi.jsonc`, which reports a repeated key at the column the editor shows; by `parsePluginManifest` and `loadPluginManifest`; and by `aburi diff --base/--head` and `aburi explain --ir` in an IR file. A second mark, or one anywhere but the start, is refused with the same error code as before. A `package.json` or `project.json` detection cannot parse is now reported with the parser's own detail after the path, or, when the file opens with more than one mark, with `it opens with more than one byte order mark (U+FEFF), and only one is read past`, which an editor that hides the marks gives no other way to find. `@aburi/core` exports the `stripUtf8Bom` it reads them with, which is why it is `minor`, and `@aburi/framework-next` now finds a module's `"use client"` through it, with no change in what it finds.

  A repository with such a manifest could not be scanned before, so no stored IR of it changes. The one layout whose output moves is a tree with no `.git` below a `package.json` that declares `workspaces` and opens with a byte order mark: the root walk passed over that manifest, so the workspace root was the inner directory, and it is now the outer one, as it is without the mark. Every Symbol id and component root there gains the path between the two, so an IR scanned before this release, compared with one scanned after, reports those Symbols under new ids. That earlier root was wrong rather than previously correct output, so the other packages stay `patch`, as for the line-terminator fix. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with this release and is unaffected.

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

- eb4ab00: The `logic` fingerprint now reads a Symbol's propagated effects by target alone: sorted, each target once, and none of the targets its own locally-detected effects name. It read them as the IR stores them, ordered and merged by `(effectId, target)`, so an effect plugin reclassifying one call (`db.write` → `x-acme:create`, or two effect plugins swapped in the config) could change the `logic` of every transitive caller while the callee kept its own: by moving a target past another one, by making one target two entries while two callees classified it under different ids, or by keeping a propagated entry that a local effect on the same target drops once the ids agree. `aburi diff` then reported those callers as changed and tripped `--fail-on changed`. Locally-detected effects keep their call order and their repeats, and the IR is unchanged.

  Callers whose propagated targets were not already in that order, or that had a propagated target twice or a propagated target they also call themselves, get a new `logic` value once. An IR scanned before this release, compared with one scanned after, reports them as changed, and there is no `grammarRevision` counterpart for `logic` to warn you that a stored IR predates the release. If such a Symbol was also renamed, or moved to another file without a git rename to follow, it no longer shares a `logic` value with its old self, so the diff cannot pair it on `logic` and falls back to matching by name and signature, which can leave it added + removed. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides and is unaffected.

- d4fca12: Component detection now writes a `publicApi` entry only for a `package.json` value that names a file inside the package. `"main": "./"`, a legal npm value, and the folder-mapping form of `exports`, `"./": "./"`, used to give `publicApi: [""]`: `aburi scan` exited 0 having written an IR that fails its own schema. They now give no entry. Neither do `"."`, a directory value whose last segment is empty or `.` (`"./lib/"`, `"./lib/."`), an absolute path, one whose first segment reads as a Windows drive (`"a:index.js"`) or one with a `..` segment, which used to be written as `"."`, `"lib/"`, `"lib/."`, `"/dist/index.js"`, `"a:index.js"` or `"../shared/index.js"`. A value spelled with repeated or inner `.` segments or a doubled slash (`"././dist/index.js"`, `"dist//index.js"`) is written as the one path it names, `"dist/index.js"`, where it used to keep the extra `./` or slash. The integrity check now holds every `publicApi` entry to what the schema states for one, non-empty and free of backslashes, so a scan stops rather than write a Document that breaks it. A `publicApi` entry in `aburi.json` holding a backslash is refused with exit 2 naming the component; it used to be copied into an IR that failed its schema. `@aburi/core` exports `posixSpellingViolation`, the check `aburi scan` applies to such an entry.

  Only a package whose manifest spells one of those values sees a difference, and no Symbol does. A stored IR from before this release that holds an empty or backslashed `publicApi` entry is refused with exit 2 by `aburi diff` and `aburi explain`. One with any other affected value still reads, and compared with an IR scanned after this release reports that component's `publicApi` as changed. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with this release and is unaffected.

- 635be83: Report a registration's middleware as logic, by name

  Removing a middleware from an Express route (`router.get("/users", requireAdmin, h)` → `router.get("/users", h)`) was reported as a syntax-only change: the middleware is an argument, which is neither a rule nor an effect, so the only fingerprint it moved was `syntax`, and a route that lost its authorization check read in the report like a reformat. `--fail-on logic-changed` could not stop it.

  - **IR.** A Symbol carries an optional `middleware`: what a framework registration runs before its handler, by name, in order. It is omitted when the Symbol names none, never `[]`, so every other Symbol is written as before.
  - **Plugins.** `SymbolClassification` takes an optional `middleware`. The scan writes each name in Unicode NFC with every run of whitespace collapsed to one space and the ends trimmed, drops a name left empty, and keeps none on a dropped Symbol. The fingerprint and the delta below read the names as the IR holds them, so the two agree on what counts as one name.
  - **Fingerprint.** The `logic` fingerprint reads `middleware` when it is present, in order, so adding, removing, reordering or renaming one is a logic change. A Symbol without it hashes to the value it had. Middleware is not evidence that two Symbols are one: `logicNamesNothing` does not count it, so a route deleted and an unrelated one added behind the same guard are reported as removed and added rather than paired as a move.
  - **Diff.** A changed Symbol's delta carries `middleware: { added, removed, reordered }` when either side names any, the lists compared as multisets of names, and the report writes ``- middleware removed: `requireAdmin` `` (and `added`, and `reordered: before → after`) under Logic changes. The component page and `aburi explain` show a **Middleware** line.
  - **`@aburi/framework-express`** names a route's middleware as every handler argument but the last, and a `use`'s as every argument after the path, through arrays, spreads of arrays and every registration of a chain. An `all` with a later method in its chain (`app.route("/users").all(requireUser).get(listUsers)`) names every argument it takes, and a `use` path is skipped in every form Express reads as one: a string, a template, a regex, or an array of them. Names are read off the syntax tree, so line breaks, comments and quote style do not reach them: `requireAdmin`, `auth.required`, `requireRole("admin")` however the string is quoted, `rateLimit(…)` for an argument that is not a name or a literal, `...guards`, and `<computed>` for anything no name spells. An inline function is left out, its body being the registration's own.
  - **`@aburi/core`** exports the string-literal readers the TypeScript plugin used (`readStaticString`, `decodeStringLiteral`, `decodeStringLiteralOrRaw`, `decodeEscapeSequence`), so a framework plugin reads a literal's value the same way.

  **Logic values change once** for a route or `use` registration with a path that names middleware: an IR scanned before this release, compared with one scanned after, reports each as a logic change. Rescan the base rather than comparing against a stored IR; `aburi diff <base>..<head>` scans both sides and is unaffected.

- 463d616: Rule `condition`, `what` and `expr` strings are now written in the form the IR schema gives them: comments are taken out, whitespace is collapsed to one space, and a string longer than 120 characters is cut to its first 120 plus `...`. A long guard or return no longer makes the IR fail the schema's `maxLength`, a re-wrapped guard is no longer listed under "rules modified", and a comment inside a condition or return no longer moves the `logic` fingerprint unless it is the only thing between two tokens. The scan also applies the collapse and the cut at the plugin boundary, so every language plugin's rules fit the schema. `@aburi/core` exports `normalizeRuleText` and `normalizeRuleStrings` for plugins that want to write the form themselves.

  A baseline IR written by an earlier version, compared with one written by this one, reports every Symbol with a rule string longer than 120 characters or holding a comment as changed, once, with those rules under "rules modified"; a Symbol changed for another reason also lists there, that one time, any condition or throw value whose whitespace this version collapses. Regenerating the baseline settles it.

- 7830c96: The changes of test code are reported apart, and a gate can leave them out. A new config field, `testFiles`, names the files that hold test code: glob patterns in the syntax of `ignore`, defaulting to `**/*.test.*`, `**/*.spec.*`, `**/*.test-d.*`, `**/*.spec-d.*`, `**/__tests__/**`, `**/__mocks__/**`, `**/__fixtures__/**`, `**/test/**`, `**/tests/**` and `**/e2e/**`; a list given replaces the default one, and `[]` marks no file. As in `ignore`, a pattern that does not end in `*` names a directory as well, so `test` marks every file under the root's `test/`. A pattern that starts with `!` takes the files it names out of what the others mark, so `["**/test/**", "!src/test"]` leaves a production `src/test/` reviewed; a list of `!` patterns alone marks nothing. Those files are still scanned, so their calls stay in the dependency graph, and every Symbol of one carries `inTestFile: true` in the IR, an optional key no fingerprint reads.

  `diff.md` lists the changes of those Symbols by name, grouped like the sections of the report, in a folded `## 🧪 Test files` section at the end, and leaves them out of every section above it; the Summary line ends `· N in test files`. The call edges those Symbols gained or lost are listed in the same fold instead of `## 🔗 Dependency changes`. The Slice View leaves out a Slice made of test code alone, and a Slice that reaches beyond test code still draws its test members. A pair is placed by its head Symbol. On a pull request that only edits fixtures the report was a page of `➕ Added` entries for scratch variables; it is now the Summary line and one fold.

  `aburi diff --fail-on-scope non-test` makes every `--fail-on` clause count only the changes outside test files, and the tripped line says so: `--fail-on removed tripped (observed: 1 removed outside test files)`. The default, `all`, counts every change as before. The line naming the removed duplicates a `removed` clause did not count reads the same scope. The GitHub Action forwards a new `fail-on-scope` input. For library users, `evaluateClause` and `evaluateFailOn` take the scope as an optional third argument, `FailOnScope` is a new export, and `TrippedClause` carries a required `scope`, which `formatTriggered` reads.

  Compared with an IR scanned before this release, an IR scanned after it moves no Symbol, as no fingerprint reads the key. A removal is placed by its base Symbol, though, which the older IR does not mark, so a deleted fixture stays in `➖ Removed` and counts under `--fail-on-scope non-test`. `aburi diff <base>..<head>` scans both sides with this release, so neither happens there.

- 65c758f: A directory the scan cannot list now ends the run at exit 1 and names it, as a file the scan cannot open already did. The walk took a failed listing for an empty directory, so a permission, an exhausted descriptor table or failing storage removed every file under it from `symbols`, `stats.totalFiles` and `stats.skippedFiles` alike, and `aburi scan` exited 0: with `src/locked` unreadable beside `src/a.ts`, the IR held `src/a.ts` alone and nothing mentioned `src/locked/b.ts`. The same scan now stops with `Failed to resolve components: Directory "<workspace>/src/locked" could not be listed: EACCES: permission denied, scandir …. Exclude it in .gitignore, or let this process read it`, since the component census meets it first. A directory that is gone by the time it is listed is still passed over, and so is one that `.gitignore` excludes while `.gitignore` is honoured: git never lists it and none of its files can reach the IR, so a data directory a container owns does not stop a scan. With `respectGitignore` off its files are scanned, and failing to list it ends the run too.

  Component detection follows the same rule in its language census, in the nx detector's search for `project.json` and in the resolution of `pnpm-workspace.yaml` and `workspaces` patterns, where a directory that cannot be listed hides every package below it. That resolution follows links, as pnpm does, and a link it cannot resolve ends the run the same way, naming the link; one that dangles or loops is passed over. It never reads `.gitignore`, as pnpm and npm do not, so a git-ignored directory a pattern names ends the run when it cannot be listed. `aburi init` reports any of these at exit 1 rather than 2, after `Failed to detect components: `, since no edit to a config fixes it, and `aburi scan` reports them after `Failed to resolve components: ` whichever search meets them. `detectManagers` takes `{ respectGitignore }`.

  While `respectGitignore` holds, the nx detector no longer takes a `project.json` that `.gitignore` excludes for a project, as nx itself does not. An nx workspace holding one loses the Component rooted there and its entry in `managers[].roots`, and when it was the only project the workspace becomes one Component, as with no nx project. `aburi diff` against an IR scanned before this release reports that change; rescan the base.

  Otherwise a workspace whose directories can all be listed scans as before: `aburi diff` between an IR scanned before this release and one scanned after reports no change. An IR written before this release on a machine that could not list a directory lacks the Symbols under it, and `aburi diff` against it reports them as added; that machine's run now ends instead of writing it. Rescan the base where every directory can be listed rather than comparing against the stored IR.

### Patch Changes

- af4b970: `CallCandidate` gains an optional `receiverType`: the named type a call's receiver is declared with, type arguments aside. `@aburi/lang-typescript` sets it for a call through `this.<field>` when the class `this` is bound to declares the field with a named type, as a typed field or a constructor parameter property, so an effect plugin can recognise `this.eventEmitter.emit(…)` beside `constructor(private readonly eventEmitter: EventEmitter2)` by the type rather than by the field's name. A plain name, a field with no annotation and a type that is not a name (a union, an object type) leave it absent. It reaches no IR field, and the field itself moves no fingerprint; a plugin that classifies by it moves `logic` as any new effect does. `@aburi/core` puts it in NFC with the target before any effect plugin sees it, as it does the import edges, so a type compares equal to the name an import binds whichever spelling either was written in.
- 50ea5bb: `calleeName(call)` returns `{ name, leaf }` for a call whose callee is a name or a member access, and `null` for any other callee. `leaf` is the name called: the callee itself, or the member access's property. `name` is the bare name itself, or `<receiver>.<leaf>`, the receiver being the name the chain starts from, read through `unwrapValue`'s wrappers and through every call, member access and index on the way (`app.get` for `app.route("/x").get(…)` and `(app as Express).get(…)`), and `<computed>` when the chain starts from something that is not a name. `anyCallCalleeMatches` now matches `calleeName(call).leaf` rather than whatever followed the last `.` in the callee's text, so a call whose `.` ends a line or is followed by a comment matches as its one-line spelling does.
- 90fa1cb: `declaratorValue(statement, name)` returns the initializer of the declarator in a declaration statement that binds the plain identifier `name`, read through `unwrapValue`, and `null` when no declarator binds it, when it has no initializer, or when only a destructuring pattern binds it. `unwrapValue(node)` reads a value through parentheses, `as`, `satisfies` and `!`, and returns a node of the type it was given. It is the reader `@aburi/lang-typescript` names Symbols through, so a framework plugin classifying a `const` Symbol, whose node is the whole statement, reads the name's own initializer with `declaratorValue` as the Symbol's name reads it.
- b7a7148: A file whose extension is spelled in a different Unicode normalization form from the one a language plugin declares is now routed to that plugin; discovery kept such a file and the scan then dropped it as unroutable. Error messages no longer cite design-doc sections.
- 9c21737: Effect propagation now weighs the confidence of the calls inside a call cycle. A propagated effect carries the confidence of the weakest link on its strongest path, a call or the effect's own classification, but the members of a cycle all took one value for the whole cycle, the strongest any of them reached, so a call back into a caller raised the caller's confidence in an effect although the call opened the caller no better path to it. With `Service.run` calling `Store.save` across a namespace call resolved at component scope (`medium`), and `Store.save` writing through `prisma.invoice.create`, adding `if (n > 0) Service.run(n - 1)` to `Store.save` turned `Service.run`'s propagated `db.write` from `medium` to `high`, the Markdown projection dropped its `⚠ medium` badge, and every caller outside the cycle read the raised value too. Each member of a cycle now holds its own confidence in each effect, combined across the calls inside the cycle the way it is along any other path, and a caller outside the cycle reads the confidence of the member it calls: `Service.run` stays at `medium` with or without the call back. Which effects each Symbol carries, and their `plugin`, `derivedBy` and `derivedFrom`, are unchanged; only `confidence` moves.

  No fingerprint reads an effect's confidence, so no `api`, `logic` or `syntax` value moves and a diff across the upgrade reports no Symbol as changed for this. A Symbol in or above a cycle whose propagated effect was raised this way carries the lower `confidence` in an IR scanned after this release. Where such a Symbol is changed for another reason, a diff whose base IR was scanned before this release lists that effect under `effects modified`. The Markdown report does not print a propagated effect's `confidence`, so that row reads exactly as it would for the base's entry: it is the confidence that moved, as the Symbol's `before` and `after` in `diff.json` show, not a spurious entry. The row appears in every such comparison for as long as the base IR is one scanned before this release: rescan the base to keep it out of the report. `aburi diff <base>..<head>` scans both sides and is unaffected.

- ad04fff: Discovery no longer follows symlinks. Followed, a link gives a file one Symbol id per path reaching it and brings in files from outside the workspace: a linked directory such as `shared -> src` listed every file under it a second time, doubling every change `aburi diff` counted, a link out of the workspace put that machine's files into the Document, and a cyclic link was expanded once. No link, to a file or a directory, is a candidate for extraction now. Git keeps a link as an entry and never looks behind it; discovery goes no further. Component detection's language census and the nx detector's search for `project.json` make the same decision. Package patterns declared in `pnpm-workspace.yaml` or `workspaces` are still resolved through links, as pnpm and npm resolve them, so a package declared through a link stays a Component, one that now owns no file.

  Only a workspace that holds symlinks sees a difference. There, an IR scanned before this release, compared with one scanned after, reports the Symbols that were reached only through a link as removed, once, and a component's `languages` no longer counts files only a link reaches. A workspace where a link gave an nx project a second path loses the Component at the link, and the id-collision suffix the survivor carried goes with it, so its id changes too. Rescan the base rather than comparing against a stored IR, or a gate on `removed` trips once. `aburi diff <base>..<head>` scans both sides with this release and is unaffected.

- 107c1c6: `@aburi/types` exports the `derivedBy` tokens a language plugin writes for how a declaration is exported: `EXPORT_KEYWORD_DERIVED_BY` (`export-keyword`), `EXPORT_DEFAULT_DERIVED_BY` (`export-default`) and `EXPORT_CLAUSE_DERIVED_BY_PREFIX` (`export-clause:`, followed by the name a clause exports the declaration under). `@aburi/lang-typescript` writes them, and `@aburi/framework-next` and `@aburi/core`'s call resolution read them, so each is spelled once. Nothing a scan writes changes.
- 80be216: A JSDoc `@throws` tag without braces no longer records the first word of its description as a thrown type. `@throws If the id is unknown.` used to put `If` in `signature.throws`, so rewording the comment was reported as an API change and could trip `--fail-on api-changed`. A bare word now counts only when it is the tag's whole text and reads as a type name (`@throws PaymentDeclined`, `@throws Errors.NotFound`); anything else records nothing. TSDoc's `@throws {@link NotFoundError}` (and `{@linkcode …}`, `{@linkplain …}`) now records `NotFoundError` instead of `@link NotFoundError`, and a link that names no declaration, such as a URL, records nothing. A tag written later on the same line still ends the text before it, so `@throws A @throws B` records both.

  `throws` is an input of the `api` fingerprint and one of the three terms of the `signatureSimilarity` score that pairs a renamed Symbol with its old self. A codebase with brace-less prose `@throws` therefore sees api changes on the first run after upgrading, on Symbols nobody touched, wherever an IR scanned before this release is compared with one scanned after; and a rename whose pairing leaned on those words may pair differently, or not at all. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with this release and is unaffected. On this repository, which writes its `@throws` braced or as a single type name, scanning one tree with both versions moves no fingerprint.

  LSP enrichment keeps a reader of its own in `@aburi/core` for the `@throws` in a callee's hover, which fills `inferredThrows` and is not an `api` input. It now follows the same rule, so the two fields no longer disagree about what one tag declares.

- 50c0bd2: Scans now read source with CRLF and lone-CR line endings converted to LF, so a file the scan reads gives the same Symbols whatever line endings it was checked out with. A line break inside a multi-line template literal used to reach the `syntax` fingerprint as `\r\n` on a CRLF checkout (Git for Windows' default `core.autocrlf=true`, or a commit that only converts line endings), so `aburi diff` reported the Symbol as changed and tripped `--fail-on changed`; fields copied from source text, such as a guard's `condition` and a decorator's `raw`, kept the `\r` too. Line numbers and columns are unchanged on an LF or CRLF checkout; a file that breaks lines with CR alone, which used to read as a single line, now gains the lines it was written with.

  An IR scanned before this release from files saved with CRLF or a lone CR, compared with one scanned after, reports each Symbol with a line break inside a template literal or a string as a syntax-only change, once; `api` and `logic` do not move. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with this release and is unaffected.

- 36fd72f: A parameter's optional marker, default and rest marker now reach the `api` fingerprint. Each `Signature.inputs` entry can carry two new optional fields, written only when true: `optional` for a parameter written `a?: T` or with a default, and `rest` for `...ids: T[]`. The api fingerprint hashes them beside `type`, which stays the annotation alone; a rest parameter's `name` is now the bare binding (`ids` rather than `...ids`). Making an optional parameter required, dropping a default, or turning `T[]` into `...T[]` used to leave every fingerprint identical, so `aburi diff` reported no change and `--fail-on api-changed` passed. The diff now reports an api change and names the parameter under `signature.inputs modified`. The Markdown output prints the markers where TypeScript writes them (`a?: string`, `...ids: string[]`, and `limit?` for a default), and an untyped parameter as its name alone rather than `x: `. A parameter whose name a recovered parse left missing, such as `f(?: string)`, is named by the text the source wrote rather than by an empty string.

  Functions with an optional, defaulted or rest parameter get a new `api` value once. A parameter with neither carries no new key, so its hash is byte-identical. Scanning this repository, 191 of its 2,714 kept Symbols moved `api`, and none moved `logic`, `syntax`, `calls[].resolved` or `dependencies[]`. Those can move in one narrow case: a function calls, by its bare name, a Symbol that one of its own rest parameters also names, as in `function run(...save) { save() }` with a `save` declared in or imported into the module. The bare name now shadows that Symbol, as any other parameter's name does, so the call no longer resolves to it. The edge and the effects it carried leave the function, and because `logic` is computed after effect propagation, callers that inherited those effects move `logic` too. An IR scanned before this release, compared with one scanned after, reports the affected Symbols as changed; rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides and is unaffected.

- 6afef8b: A fault in the plugin set now exits 3 whichever error class carries it, and a refused plugin manifest names the `aburi.json` entry that loaded it.

  `aburi scan`, `aburi diff` and `aburi explain` exited 3 for an undeclared value only when the core's own vocabulary check found it. A plugin that refused a value through the registry it is handed (`ctx.registry.assertEffectDeclared` or `assertExtKindDeclared`) raised the registry's error under the same `vocab-undeclared` code, and the run exited 1, the code for a failure of the machine. So did the other two faults the core lets end the run, an effect plugin returning a Promise from `classify` and a language plugin stamping Symbol ids with no valid language prefix. All three now exit 3, recognised by code as the core recognises them; the registry's refusal does so under `--discover` too, since the registry does not read `strict`. `@aburi/core` exports the predicate it uses for this, `isPluginSetFault`, and `describeThrown`, which the CLI now prints the fault with: a plugin that throws a plain object carrying one of those codes is reported by what the object holds, not as `[object Object]`.

  A manifest the registry refuses at load already exited 3, with the registry's message alone, which names plugins by manifest name: `extKind prefix "framework:acme" is already declared by plugin "framework-one".` It now leads with the config entry, `Plugin "./plugins/framework-two.mjs" cannot be registered: …`, which also says which plugin is meant when the registry's message names none (a manifest value JSON cannot carry) or names the colliding manifest only (two entries loading plugins under one name).

  Nothing changes in an IR or a report: these runs write neither.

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

- 666f383: A deleted function is no longer reported as moved into an unrelated Symbol

  A logic fingerprint that names nothing (no effect, and no rule carrying a condition, a thrown
  value or an expression) is shared by unrelated bodies: one value for every class, enum and body
  that only calls something, another for every body that is one `for` loop over calls. Stage 3
  paired a lone base in such a group with whichever head was closest by name, with no similarity
  floor and no kind check. A deleted function and an unrelated class or function added anywhere
  became one `moved+changed`, so `summary.removed` stayed 0 and `--fail-on removed` passed.

  Stage 3 now groups by kind as well as logic fingerprint, and a group whose logic names nothing
  has no lone-candidate shortcut: a pair in it needs a name similarity of 0.85 and a name of more
  than one word on both sides. `@aburi/core` exports `logicNamesNothing`, which reads that off the
  fingerprint's own input.

  What stops pairing, without git rename information:

  - A move of such a Symbol whose name changed, or says one word. `class Invoice` that moved file,
    `InvoiceRenderer` renamed to `InvoicePrinter` and `DEFAULT_TIMEOUT` renamed to
    `REQUEST_TIMEOUT` are each added + removed: stage 4 does not read a Symbol without a
    signature. `Cls.getUser` renamed to `Cls.fetchUser` with a body that only calls something is
    refused by stage 4 as well.
  - A Symbol whose kind changes as it moves file, whatever its logic: a method extracted into a
    function in another file, or an `enum` rewritten as a `const` there.
  - An owner and its members are paired independently, so `class Invoice { render() }` that moved
    file reports the class as added + removed and the method as moved.

  Such a pair is labelled `logic-fingerprint+name-disambiguation` even when it had one candidate.
  It was a name floor rather than a choice between names, but a new `MatchRationale` value would
  be a breaking change to `aburi.diff.v1`.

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

- 2b85a00: An export of a namespace merged into a class is named as the class's static member, and a call through the class name reaches it

  `class C { m() {} }` beside `namespace C { export function m() {} }` produced one Symbol, `C.m`,
  carrying the method's range and both bodies' calls. The export is now `C::m`, the static member
  TypeScript resolves it as, and the method keeps `C.m`. Ids of every such export change from `C.x`
  to `C::x`, and so do the ids of everything declared under one (`C::Inner.g`). What the namespace
  does not export keeps the dot (`C.local`).

  Other effects visible in a Document or a diff against an older one:

  - The instance member no longer folds with the export, so it loses `declaration-merged` and its
    `mergedDeclarations`. Its syntax fingerprint changes, and a diff against an older Document
    reports it as modified though nobody touched it.
  - A namespace holding only types may be written before the class. There its `export type m`
    used to lead the fold, so the Symbol was a dropped `type` and the method's calls and effects
    went nowhere. They now appear on `C.m`, with `C::m` the dropped type.
  - A `static m()` beside `export function m()` in the namespace is now one Symbol, `C::m`,
    where it was two (`C::m` and `C.m`). A `static m()` beside `export type m` folds the same
    way, as a value and a type of one name do elsewhere.
  - In `@aburi/core`, file and import scope resolve `C.m()` to `C::m` when it exists: a class-name
    receiver reads the static side. A call to a real static method, which resolved to nothing,
    now gets an edge, and a call to a namespace export gets one again. Component and workspace
    scope still compare the target with `Symbol.name` verbatim. LSP enrichment now finds a
    static member's document symbol, which it looked up by the text after the last `.`.
  - In `@aburi/diff`, rename matching reads the member after the last separator of either kind,
    so `C::Inner.g` is matched on `g` rather than `Inner.g`.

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

- 1d09de8: Derive a component id from the package's own name and path, not from where it sits in the list

  `toIdFromNpmName` threw the npm scope away, so every `utils` in a workspace was the same id and
  the collision passes had to tell them apart. In the layout nearly every monorepo has — each
  package directly under `packages/` — they cannot: the parent-directory suffix is `-packages` for
  all of them, and the tie-break fell through to a positional `-2`, `-3`, … counter handed out in
  root order. Adding `@alpha/utils` at `packages/a-utils` therefore renamed its neighbours:
  `utils-packages` became `utils-packages-2`, and `utils-packages-2` became `utils-packages-3`.
  Component id is the key for `Symbol.component`, for both `Dependency` endpoints and for
  cross-revision comparison, so one new package read downstream as every component having been
  replaced.

  The scope is folded into the id instead of discarded: `@alpha/utils` is `alpha-utils`. It is the
  part of a published name that already distinguishes two same-named packages, and it is on the
  package rather than on the workspace around it. An unscoped name is unchanged, and `@scope/`
  still yields no id, so the next manifest is asked for one (`component-detect.md` §4.1 is a
  priority over sources). The fold is over the bare name's id rather than the raw string, so
  `@acme/---` still aborts with `invalid-component-id` naming the package instead of quietly
  becoming `acme`.

  What is left after that is a genuine collision, and it is now resolved from the component's own
  `roots[0]`. The suffix takes the parent directory as before, then one more step up the path for
  every id still shared, until each is unique or its root has no ancestors left:
  `team1/shared/pkg` and `team2/shared/pkg` are `pkg-shared-team1` and `pkg-shared-team2` rather
  than `pkg-shared` and `pkg-shared-2`. What the path cannot separate takes a short digest of
  `roots[0]` appended to the id it reached (`utils-packages-b9b98f98`), and every member of that
  group takes one: leaving the bare id with whichever component sorted first is the positional
  input this change exists to remove. Because that separates by digest rather than by
  construction, uniqueness is checked once on exit and a surviving duplicate aborts with the new
  `component-id-collision-unresolved` — `aburi init` writes `components[]` without building an IR,
  so the ir-schema.md §14 #2 invariant is not the one that would catch it.

  The promise is that an id never depends on a component's position among the others, not that an
  id never moves. A package arriving with an id already in use still moves whoever holds it — add
  `packages/x` named `shared-libs` and `team/libs/shared` becomes `shared-libs-team`. What has
  changed is the reach: before, any package under the same parent renumbered its neighbours; now
  only a package contending for the same id moves anything.

  **Migration.** Ids derived from a scoped name change: `@acme/billing-api` at `apps/billing` was
  `billing-api` and is `acme-billing-api`. Folding also erases the namespace boundary, so
  `@foo/bar-baz`, `@foo-bar/baz` and an unscoped `foo-bar-baz` now derive one id where the first
  two were distinct — which means a scoped package can newly collide with an _unscoped_ neighbour
  that was never involved before, and both come out of that collision with suffixed or hashed ids.
  A workspace that pinned any old spelling — `components[].id` in `aburi.json`, a slice, or a
  stored IR compared against a new scan — should either declare the component explicitly, which
  has always won over the derivation (`config.md` §6.1), or take the rename once.

- 664e993: Effect plugins see the receiver a decorator was written through

  `ClassifyContext.owner.decorators` carried only each decorator's `name` and `boundary`, so an
  effect plugin could not tell `@tsed.Post()` from a `@Post()` imported from another library — the
  receiver that framework plugins already resolve against the file's imports never reached it. Each
  entry now carries `qualifier` when the decorator had one (`tsed` here), and omits the key for a
  bare decorator, as `Decorator` does. The field is optional, so existing plugins and code building an
  `OwnerSummary` compile unchanged. The element type is exported as `OwnerDecorator`, for helpers
  that take one decorator.

- 07d0962: A `#`-private member keeps its `#` in its qualified name

  `v() {}` beside `#v() {}` produced one Symbol, `Q.v`, carrying both bodies and the visibility of
  whichever was written first. A qualified-name segment after a separator may now open with one
  `#`, and the private member is `Q.#v` (`Q::#v` when static). What changes for existing IR:

  - Ids and `Symbol.name` of every `#`-private member change from `Q.v` to `Q.#v`, and the api
    fingerprint's `shortName` from `v` to `#v`. Comparing IR built before this change with IR built
    after it reports those members as changed.
  - The LSP tier now resolves a call such as `this.#v()`: tsserver's hover names `C.#v`, which is
    now a Symbol, so the call gets an edge where it used to count as `memberNotFound`. Private
    members also get columns from document symbols.
  - A qualified name may not open with `#`, and `isQnameSegment` admits `#v` only when called with
    `{ privateName: true }`. A quoted `"#v"() {}` and an index `obj["#v"]` are still the public
    property with those characters: the first has no Symbol, the second a `<computed>` segment.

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

### Patch Changes

- 8187694: Relative imports written `./repo.js`, `.` or `..` resolve to the workspace file they name

  Call resolution joined a relative specifier to the caller's directory and probed only that path,
  `<path>.<ext>` and `<path>/index.<ext>`. A `node16`/`nodenext` project writes a relative import
  of `repo.ts` as `./repo.js`, so every call through a relative import in such a project was left
  unresolved (`no-match`: no call edge, no effect propagation) unless a later tier happened to
  rescue it. A specifier with an emitted extension now probes the sources that compile to it
  first, in TypeScript's order (`.js` → `.ts`, `.tsx`, `.js`, `.jsx`; `.jsx` → `.tsx`, `.ts`,
  `.jsx`, `.js`; `.mjs` → `.mts`, `.mjs`; `.cjs` → `.cts`, `.cjs`).
  The specifiers `.` and `..` are now read as relative (they were bucketed `external`), and a
  specifier that names a directory (`.`, `..`, or one whose last segment is empty, `.` or `..`,
  such as `./` or `./y/..`) probes only that directory's index, so `./` no longer reaches a
  sibling `src.ts`.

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

- d2ad0b0: The workspace-root walk now stops at the first `.git`.

  That is a `.git` directory, or a `.git` file opening with `gitdir:`, which is what a linked worktree or a submodule has; any other file of that name is passed over. So `aburi scan` and `aburi diff` root at the repository they run in rather than at an outer marker above it. `aburi diff` scanned the base revision in a worktree of the repository and the head from the outermost marker, so in a worktree kept inside the main checkout, in a nested repository or submodule, and with `TMPDIR` inside the repository, the two sides covered different trees (`component-detect.md` §11.1). A base scan that roots anywhere but its worktree now ends the diff as a bug in Aburi rather than being compared.

  A monorepo whose root holds its `.git` is unaffected. Config discovery still climbs past the workspace root, so a repository nested under a directory with an `aburi.json` keeps reading that config, and its relative paths now resolve against the inner repository.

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

- 81dadb6: One outcome per file, and one place a budget comes from

  `FilePipelineResult` spread a file's fate across `terminalParseFailure: boolean` and
  `parseTimeout: ParseTimeoutEvent | null`. Four combinations typechecked, three were reachable,
  and the fourth was forbidden by a rule that lived in a comment: the caller records one skip
  entry per file, so a result carrying both would have been labelled by whichever it tested
  first — a plugin's outright refusal reported as a file that was merely slow, sending the
  reader to raise a budget that was never the problem.

  It is a union of three now: `ExtractedFile`, `ParseFailedFile` and `ParseTimeoutFile`,
  discriminated on `kind`. The variants carry what they actually have, which the widened product could only
  describe as "empty here, present there": a withdrawn file has its `imports` and no `symbols` key
  at all, an abandoned one has neither and carries its `ParseTimeoutEvent` non-null.

  The type names are their discriminants, and the discriminant strings are
  `SkippedFile["reason"]`'s two withdrawal values, so `scan.ts`
  assigns `reason: result.kind` rather than restating them. Its two order-dependent `if`s become a
  `switch` whose `default` is a compile-time `never` — the exclusivity that was a paragraph of
  prose is what the type says now, and a fate added later is a type error rather than a file that
  reaches neither the IR nor the skip list.

  `FilePipelineInput.parseTimeoutMs` and `classifyTimeoutMs` are gone. They duplicated fields the
  `config` on the same input already carried and existed only so a test could pass a budget without
  building a `Config`, which meant the tested path and the production path were not the same path.
  Both budgets are read from `config` now, the two conditional spreads in `scan.ts` that maintained
  the duplication are gone, and the tests pass their budgets the way the CLI does.

  `CoreErrorCode` gains `scan-outcome-unhandled` for the switch's compile-time guard to raise if it
  is ever reached anyway.

- a358a5a: Name the field a diffed IR is missing, instead of crashing on it

  `buildDiff` is public API and ran no integrity check, so an IR a caller assembled in memory
  reached the matcher unverified. Every field the diff dereferences crashed it with a bare
  `TypeError` naming neither the record nor the field — measured, one field deleted at a time
  from a well-formed pair:

  | deleted                                                | crashed in                                                            |
  | ------------------------------------------------------ | --------------------------------------------------------------------- |
  | `symbols[].fingerprint`, `.source`                     | `classifyStatus`                                                      |
  | `symbols[].calls`, `.decorators`, `.effects`, `.rules` | `computeSymbolDelta`                                                  |
  | `components[].roots`                                   | `diffComponents`                                                      |
  | `stats`                                                | `dependencySideView`, which reads `stats.skippedFiles` off every side |

  That list is the shape of the class rather than the whole of it: it is one matcher change
  away from being out of date, which is the argument for a gate that is not scoped to it.

  `buildDiff` now runs `checkDocumentShape` on each side before the identity pass. The refusal
  is a `DiffError` with code `ir-shape-invalid`, naming the side, the record and the field:
  `headIR.symbols[3]: "fingerprint" is absent, not an object.` A breach at the top level has no
  index to name and says so — `headIR: "stats" is absent, not an object.`

  **Invariant #20, and only #20.** The semantic invariants are statements about a Document whose
  answer the diff does not depend on — an unsorted `symbols[]` diffs correctly, because stage 1
  keys by id — so running them would withhold an answer the matcher can give, and `aburi diff`
  would re-pay the full checker on a Document `readIR` already checked. It re-pays the structural
  walk instead: 1.8ms per side at 1,000 Symbols, 17ms at 10,000.

  **This refuses IRs that used to produce an answer.** A Symbol missing `visibility`, `name` or
  `kind` was diffed happily, because nothing in the matcher dereferenced it; so was a Document
  with no `generator` or `workspace`. The gate is scoped to what the `IR` brand asserts rather
  than to what today's matcher touches: a scope that moved with the matcher would leave a
  caller's Document conditionally valid, and `integrity-shape.ts` makes that argument for itself
  while naming this consumer.

  `DiffErrorDetail` gains `violations?: readonly IntegrityViolation[]`, matching
  `CoreErrorDetail`. The message quotes the first breach and counts the rest, which is enough to
  start on and not enough to finish; the array carries all of them, each subject prefixed with
  the side it came from. Additive — no existing field changed.

  `checkDocumentShape` and `DOCUMENT_SUBJECT` are now exported from `@aburi/core`. The first was
  module-exported only, reachable solely through `checkIRIntegrity`, which runs it and then the
  semantic checks this deliberately avoids. The second is what tells a root-level breach from a
  nested one, and a hand-copied literal on the diff side would go quietly wrong if core renamed
  it.

  The messages are the ones `checkDocumentShape` writes, subject naming the record and message
  naming the field, rather than a second wording for the same breach — including the empty
  `$schema`, which is `buildDiff`'s own requirement and now reads in the same shape. Callers
  matching on `DiffError.message` for a malformed Document see the new form; `code` is unchanged.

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

- 6676ca7: Read a quoted class member name as the name it spells, instead of losing the file

  `class C { "ok"() {} }` and `class C { 1() {} }` are legal TypeScript — the member is addressed
  as `C["ok"]` / `C[1]` — and both cost the file every Symbol it had. The plugin handed the name
  node's _source text_ to the Symbol-id builder, which refuses anything that is not an identifier;
  the throw was caught at the per-file boundary, and the file was named in `stats.skippedFiles`
  with `reason: "extraction-failed"`. Widening the qualified-name grammar to ECMAScript's
  IdentifierName closed this for a Japanese or accented declaration; a quoted or numeric property
  name is a `PropertyName` and was outside that widening by construction.

  A written name and a qualified-name segment are two different things now. One function answers
  what segment a member's name maps to, or `null` when the grammar has none for it — which is the
  answer `ir-schema.md` §3.2 already gives a computed name: **no Symbol, no diagnostic**, and the
  body stays on the class, where its calls and rules are still reported.

  **A quoted name that decodes to an identifier is that identifier.** A property key is a string,
  so `"ok"() {}` and `ok() {}` declare the same property — `tsc` calls the pair TS2393, a
  duplicate _implementation_ — and they fold onto one Symbol the way a field and a method of
  the same name already do. The literal is decoded rather than unquoted, so an escaped spelling
  names the member it spells.

  **A name the parser guessed at is refused**, and it arrives in two shapes. A literal that parsed
  in part keeps its node and is read as incomplete. One that did not parse at all leaves no
  literal behind: recovery re-emits the surviving characters as a plain name, so `"\uZZZZ"() {}`
  used to record a member called `ZZZZ` — a name the source does not spell. Both now have no
  Symbol, which makes the second the one case where this removes a Symbol the previous release
  produced. What says the name is a guess is an ERROR among the member's own children, so a
  member whose _body_ fails to parse keeps its Symbol as before.

  Two things follow from having one answer rather than two:

  - **`"constructor"() {}` is the constructor.** A class element whose property name is
    `constructor` is the constructor whatever the spelling. Read as a method it took the instance
    qualified name, where it collided with a real constructor's. Two spellings that carry the
    segment stay off the construction path, because neither is a property name: a `static` member,
    and a `#`-private one, whose `#` is exactly what the segment drops.
  - **A field holding a function is gated the same way a method is.** The field gate refused every
    name not written as an identifier, because a name the id builder refuses was a lost file. That
    reason is gone, so `"ok" = () => {}` is now the member `ok` — a Symbol where there was none.

  One diagnostic is corrected on the way past. A module specifier written as a line continuation
  followed by an escape the grammar refuses — `import x from "\<newline>\uZZZZ"` — was reported as
  naming no module, on top of the syntax errors that already said why the name could not be read.
  The continuation contributes no character, so the read came back empty and was indistinguishable
  from an empty literal; reading whether the literal was _wholly_ read tells them apart.

  `@aburi/core` exports `isQnameSegment`, the single-segment predicate a producer needs to ask
  _before_ it builds. `isQualifiedName` is the wrong one for that question and fails quietly: it
  answers about a finished name, so it admits `.` and `::`, and a caller vetting one member name
  with it would accept `"a.b"` and mint the nested qualified name `C.a.b` out of a single member.

- e7f1d49: A receiver hint is spent on the call it was produced for

  `makeReceiverHintKey` keyed an LSP receiver hint by file and line, while
  `makeCallSiteKey` — the key for the other side channel of the same call sites —
  deliberately carries the target too, because "line alone collides in
  `a().b(c().d())`". For a hint channel that collision is not a near-miss.

  **A hint applied to a line applied to every call on it.** `this.charge()` beside
  `sendPaymentToBank()` resolved the second call to `Svc.charge`: an edge no source
  line justifies, a `Dependency` the reader cannot find in the file, and one fewer
  entry in the `unresolved` diagnostics that would have shown the mistake. The
  fabricated edge reached `propagateEffects` like any other, so the effects
  attributed to the caller were wrong in the same direction — an external function
  contributing whatever the class method touches.

  **And when both calls on the line were `this.*`, the hint that survived was
  whichever hover answered last.** `this.foo(this.baz())` resolved `this.foo` to
  `C.baz` against a fast server and to `C.foo` against a slow one — the same input,
  the same server configuration, different `calls[].resolved` and different
  `dependencies[]`. The module docstring claimed LSP arrival order never affects
  output; the jobs it credited for that were not sorted, and sorting alone would
  not have helped while the last write won.

  Hints are now filed and read under `makeCallSiteKey(file, line, target)` — one
  key function for both channels, so they cannot drift apart again — and
  `resolveViaLspHint` additionally checks the hint's `kind` against the receiver
  its call names. The `kind` derivation moved next to the key as `receiverHead`
  for the same reason the key did: both halves of the handshake are computed in
  one place, and a hint that disagrees on either is discarded without a word.

  **A third source of the same fabricated edge is closed by not asking.** The pass
  locates a callee by searching the source line for `<receiver>.<method>`, which
  for `this.emitter.emit` is `this.emit` and matches inside `this.emitter`. The
  server answers about the property, the pass still believes it asked about the
  method, and the hint that comes back is well-formed, correctly keyed,
  `kind`-consistent — and names a callee the call site never reaches. No check on
  a hint can see that, because the hint's target is right and only its position
  was wrong. `this.*` targets of more than two segments therefore issue no hover
  at all; such a call keeps the `null` and the `dynamic` diagnostic it has with LSP
  off, which is the honest answer until the locator can address a whole receiver
  chain.

  Every response for a file is held until all of its jobs have stopped and applied
  in job order (Symbol id, then call line, then target), so what a file produces is
  decided by the sort and not by the server's pace, and the first hint for a call
  site wins. Each apply carries its own `catch`: a throw from inside a `finally`
  replaces the exception unwinding through it, which would erase the server-side
  failure that caused the unwind. A file's responses are still applied on the way
  out of a thrown job, so a per-language fallback keeps what it had already earned.

  `makeReceiverHintKey` and the `ReceiverHintKey` type are gone from the public API;
  `makeCallSiteKey`, now exported from its own module alongside `receiverHead`,
  replaces both. A caller building `receiverHints` by hand must key with it — and
  because both spellings are `string`, a map keyed the old way would compile,
  type-check, miss every lookup, and lose the LSP tier with nothing to show for it.
  `resolveCallGraph` now raises `receiver-hint-key-malformed` on a non-empty map
  keyed any other way rather than handing back a graph quietly missing its typed
  tier.

- 3e180e8: Every Symbol says which Component it belongs to

  `Symbol.component` was `null` on every Symbol the scan produced, and the views that count by it
  said so. A workspace of nineteen Symbols reported `0` against each of its components in
  `workspace.md`, the effect-surface table's `components` column was `—` on every row, and
  `out/components/api.md` was four header lines with nothing beneath them — reviewing a change at
  the level of module boundaries did not work, which is the point of the per-component views.

  The scan attributes each file to the Component whose `roots[]` entry is the longest whole-segment
  prefix of it, and `null` stays the answer for a file under no root at all. Longest rather than
  first, because nesting is ordinary: a workspace root that is a package of its own has
  `roots: ["."]` containing every other component's root, so "the first root that matches" would
  give the whole monorepo to it. Roots are matched by path segment, so `packages/api` does not
  claim `packages/api-legacy/`, and two Components declaring one root are separated by the lower
  `Component.id` rather than by the order the config listed them in.

  The question is asked once per file rather than once per Symbol, which is also what puts the
  answer in front of the plugins: an effect classifier reads it as `owner.component`, and the call
  resolver's component-scope tier keys on it. That tier used to see every Symbol in one "no
  component" bucket, so call resolution moves in both directions on a multi-package workspace:

  - A qualified name declared in **two packages at once** now resolves, inside the caller's own
    component. The two candidates used to make both the component tier and the workspace tier
    ambiguous, so the call resolved to nothing at all — visible in `symbols[].calls[].resolved`,
    in `dependencies[]`, and in the `ambiguous` bucket of `stats.callResolution`.
  - A qualified call **crossing a package boundary** now falls through the component tier to the
    workspace one, so its edge carries `low` confidence where it carried `medium`. The callee is
    the same and the tier is internal — `CallEdge.confidence` is not serialized — but it is the
    weaker claim, and the honest one: nothing about two packages says they are one scope.

  Dropped Symbols are attributed like kept ones — a drop describes a Symbol's shape, not where it
  lives. A Symbol whose component changed with no edit to its code stays `unchanged`, since status
  is decided by the fingerprints and the path: re-rooting a package in the config must not report
  every Symbol under it as a change somebody made.

  `FilePipelineInput` gains a required `component: ComponentId | null`, and
  `buildComponentAttribution` is exported for callers driving the pipeline themselves. Required
  rather than optional because "outside every Component" and "this caller never said" are different
  facts, and an optional key would spell them the same way — attributing a whole scan to nothing on
  a caller that simply forgot it.

- a4d3cff: Keep a file that names things legally

  Three shapes fed something that is not a name into the Symbol-id builder, which threw — and
  the throw cost the file every Symbol it had, not the one declaration:

  | source                                             | before       | now             |
  | -------------------------------------------------- | ------------ | --------------- |
  | `export const { GET, POST } = handlers`            | file skipped | `#GET`, `#POST` |
  | `export const [a, b] = pair`                       | file skipped | `#a`, `#b`      |
  | `export function ユーザー取得() {}`                | file skipped | `#ユーザー取得` |
  | `export function café() {}`                        | file skipped | `#café`         |
  | `export class A { [Symbol.iterator]() {} m() {} }` | file skipped | `#A`, `#A.m`    |

  The last row states it sharpest: one member nobody can name cost the class and every sibling.

  **The qualified-name grammar is ECMAScript's IdentifierName.** `[A-Za-z_$][A-Za-z0-9_$]*`
  becomes `[$_\p{ID_Start}][$\p{ID_Continue}]*`. Only `$` and `_` are named:
  `$` is in neither property, `_` is in `ID_Continue` and not `ID_Start`, and ZWNJ and ZWJ —
  which ECMAScript names separately — are already inside `ID_Continue` here, measured. `schema/aburi.ir.v1.json#/$defs/SymbolId` already accepted every
  one of these, so this closes a gap between the two rather than opening one. What it still
  refuses is what is not a name — a pattern's text, a computed member's brackets.

  **A destructuring declaration produces one Symbol per binding.** `{ a: b }` binds `b`, not the
  key `a`; `{ a = fallback }` and `[a = fallback]` bind `a` and read `fallback`, which is a name
  from another file and not a declaration here. Each binding is a `const` carrying
  `destructured-binding` in `derivedBy` — declared in the plugin manifest alongside the other
  language-level rationales — and that token is what explains several Symbols sharing one source
  range.

  A node type the pattern walk does not model is **refused** rather than passed over. Binding
  nothing for an unmodelled wrapper is indistinguishable from a pattern that declares nothing,
  and a binding lost that way leaves no Symbol, no diagnostic and no `skipped` entry — which is
  worse than the throw this change replaces, because that one was at least named.

  **A class member with a computed name produces no Symbol, and no diagnostic.** Mangling the
  brackets into a segment would invent a name the source does not contain, and two different
  computed keys can collapse onto one segment. A computed name is not a name static analysis can
  record — the position `lang-plugin.md` LP26e takes on a computed module specifier.

  **One integrity consequence.** `symbols[].name` was excluded from invariant #19 (Unicode NFC)
  because the qualified-name grammar was ASCII and NFC leaves ASCII alone. Measured, that no
  longer holds — `isQualifiedName("cafe" + U+0301)` is `true` now — so the field moves onto #19's
  list, which is what the exclusion said should happen if the grammar widened. `symbols[].id`
  stays excluded on a reason that does still hold: `symbolIdViolation` checks NFC in its own
  right rather than as a side effect of an ASCII grammar.

  No existing Symbol id changes: measured by scanning the `nestjs-billing` fixture before and
  after and diffing the id sets — 38 ids, identical.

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

- 6d4730f: Keep a throw inside LSP enrichment from ending the scan and stranding the server

  `enrichWithLsp` called `processLanguage` with nothing around it, so anything thrown between
  starting a language's server and shutting it down left that server running — a real
  `typescript-language-server` child process with neither `shutdown` nor the SIGKILL behind it
  ever reached. The same throw travelled out of the pass and ended the whole scan, over an
  enrichment that is optional by design and whose every value has an untyped-tier one already
  written underneath it.

  `didOpen`, `didClose` and each request were individually guarded; the code that _applies_ their
  results was not. `applyDocumentSymbols` recursed over the server's `DocumentSymbol` tree without
  a bound, and a tree deeper than the JavaScript call stack — a depth the server chooses — arrived
  as `RangeError: Maximum call stack size exceeded` thrown out of the pass.

  Both halves are closed. The language body now runs in a `try`/`catch`/`finally` that opens once
  the server exists and before it is asked for anything: a throw is the per-language tier of §6.1
  — warn once, disable the language, keep going — and the `finally` shuts the server down on every
  exit, including the two that previously each had their own call. Whatever the language enriched
  before the throw is kept, per §6.2. A `shutdown` that itself fails is now warned about rather
  than silently swallowed; it means a server that may still be running, which is the whole thing
  that call prevents.

  `applyDocumentSymbols` walks an explicit stack instead of recursing, so the depth is the
  server's to choose again. Children are pushed in reverse so the visit order is unchanged —
  pre-order, parent before children, siblings in source order — because matching takes the first
  entry at a given line and name, and the order decides which columns a Symbol gets. The shape is
  the server's to choose too: a `children` that is `null` rather than absent reads as no children,
  the way the recursion's `?? []` did.

  `runJobsWithConcurrency` no longer settles on the first rejection. `Promise.all` cancelled
  nothing, so the surviving workers went on calling a client that had been shut down and writing
  into Symbols the pass had already returned — which is the determinism guarantee in §10.6, not
  untidiness. Workers now record their failures instead of rejecting, every worker is awaited, and
  the lowest-indexed failure is rethrown. Running the remaining jobs rather than abandoning them
  keeps the set of writes a failing file produces the same on a rerun.

  `safeShutdown` is bounded. It was the only client call in the pass without a deadline, awaited
  from a `finally`, so an injected client whose `shutdown` never settled stopped the scan with
  nothing to read. A hang now reports the same "it may still be running" line a failure does.

  `lsp-enrichment.md` §6.2 gains the rule the retention rests on — columns already written when a
  fallback fires are kept, which is not what "remain `null`" says — and §6.1 cites it. §6.3 names
  the third per-language condition's rules: the pass must not propagate an exception, a started
  server must be shut down exactly once on every exit, a shutdown warning is not counted by rule
  3, and the pass must not write to the Document after it has returned.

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

- 74aa475: Refuse a `.gitignore` rule by its length rather than by asking a regex engine

  **A `.gitignore` rule between 4,097 and roughly 32,000 characters worked before and now fails
  the scan.** That is a break rather than a fix, which is what this note is for.

  Where a regex engine's code-size limit falls, and what reaching it costs, is the engine's
  business. Measured on Node 24 with `ignore@7.0.6`: V8 accepts a 32,000-character rule in 433 ms
  on Windows and refuses one of 33,000 in 348 ms, while a macOS CI runner spent **forty-three
  seconds** on a 40,000-character rule. A workspace holding such a line could therefore scan on one
  machine and fail on the next — the property the Document exists to avoid — and the scan that did
  fail paid most of a minute for it.

  So a rule longer than 4,096 characters is refused outright, with the file and the line named,
  before any engine sees it. No real pattern reaches that: a gitignore rule is a path glob, and
  4,096 is `PATH_MAX` on Linux — the platform with the most generous limit of the three, so a
  bound that clears it clears macOS's 1,024 and Windows' 260 as well.

  Shorter rules are still compiled when the file is read, so one an engine refuses for another
  reason — `a/[/b` is five characters and unterminated — still cannot escape as a bare
  `SyntaxError` at a later candidate.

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

- 060d7a5: Read the `.gitignore` in every directory, the way git does

  Discovery read one file — the workspace root's — so `packages/app/.gitignore` holding
  `fixtures/` did nothing and those files were parsed into the IR. That is the ordinary way to
  say a package's fixtures are not source, and the workspace was saying it to nobody.

  Git consults a `.gitignore` in each directory from the repository root down to the file's own,
  and the deepest file with an opinion decides — whichever direction it points. Twenty-eight
  verdicts were measured against `git check-ignore` and are hardcoded as tests.

  **This changes which files are in the IR, in both directions.** A package-local exclusion now
  drops files, so a diff against an IR produced before this reports them as removed; a nested
  `!` line now re-includes files, which appear as added. Neither is a change in the workspace —
  run `aburi scan` on both sides before reading such a diff.

  - A nested file's patterns are relative to its own directory: `/local.ts` in `packages/app`
    anchors to `packages/app/local.ts` and leaves `packages/app/sub/local.ts` alone.
  - Nothing re-includes a file under a directory that was excluded, across files as within one:
    a root `gen/` cannot be undone by `gen/.gitignore` holding `!keep.ts`. A root `gen/*` can,
    because it never excluded the directory.
  - `$GIT_DIR/info/exclude` and `core.excludesFile` are still not read, deliberately: both are
    per-machine, and the Document must not depend on who ran the scan. `.git/.gitignore` is not
    a rule file to git and is not one here.
  - A `.gitignore` that is not a regular file is no patterns rather than a read failure that
    ended the run: a **directory** of that name, and a **symlink**, which git refuses to follow
    whether or not it resolves. Anything else that is not a regular file goes the same way,
    rather than blocking forever on a FIFO as git does.
  - A `.gitignore` that exists as a regular file and cannot be _used_ still ends the run, naming
    the file **and the line** — which is stricter than git's own warn-and-continue and is the
    point: a rule list that silently came up empty puts excluded files in the Document. Every
    rule is compiled when the file is read rather than when a candidate happens to reach it, so
    a pattern the regex engine refuses can no longer escape as a bare `SyntaxError` hundreds of
    files later, naming neither.
  - Rule files are opened by descending to them, as git finds them. One under a directory with
    no surviving candidate — dropped by the Category A globs, excluded by an outer `.gitignore`,
    or inside `.git` — is never opened, so it can neither apply nor fail.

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

- baa6857: Resolve a declared package against its manifest, so `packages: ['.']` names the workspace root

  A pnpm or npm workspace pattern names a directory that holds a `package.json`, and is now
  matched as `<pattern>/package.json` — the directory holding each match is the candidate. That
  is what both managers mean by their patterns, measured with `pnpm ls -r`, and it is the rule
  the nx detector already followed with `project.json`.

  Matched as directories instead, two patterns meant something else entirely:

  - `'.'` is a glob that reaches every directory in the workspace. A two-package workspace holding
    `src/` and `a/b/c/d/` produced seven components — six of them named after incidental
    directories — and the workspace root, the one directory `'.'` names, was not among them.
  - A literal path swallowed its own subtree: `'tools/build'` also produced `tools/build/nested`.

  Four further changes fall out of the rule:

  - A matched directory with no manifest is no longer a component, because it is not a package to
    the manager that declared the pattern. Where _no_ matched directory holds one, detection falls
    through to the single-project fallback and the whole repository becomes one component.
  - Only `package.json` is recognized. pnpm also accepts `package.yaml` and `package.json5`; a
    package declared in either was a manifest-less candidate before and is not detected now.
  - `WorkspaceCandidate.manifestPath` is no longer nullable, since a candidate is now found by
    finding its manifest.
  - A `**` pattern reaches ten directory levels rather than eleven, which is the ceiling the glob
    conventions always documented.

  Which of the resolved directories become components is unchanged and is Aburi's own rule: the
  workspace root is a component when a pattern names it, where to pnpm the root is a workspace
  project whether or not one does.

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

- 836b05a: Decide `.gitignore` the way git decides it

  `.gitignore` was translated line by line into globs and handed to the file walk's ignore list.
  A negation cannot do anything there: a directory the walk skipped never produces the file a
  later `!rule` would have put back, so an explicit un-ignore was dropped silently — while the
  function's own docstring said negation was preserved.

  Measured against real `git check-ignore` over 18 pattern sets, the translation agreed on 13,
  and every disagreement lost a file git keeps:

  - `assets/*` with `!assets/keep.ts` — the directory itself was never excluded, so git reaches
    the negation and keeps the file
  - `*.log` with `!keep.log` — the same shape without a directory
  - `src/` followed by `!src/` — a directory put back
  - a file literally named `a[1].ts` — brackets are a character class, so the literal name is not
    what the pattern matches
  - `*` with `!src/` and `!src/a.ts` — everything excluded, then one directory and one file put
    back

  The file is now compiled into a matcher and every discovered candidate is asked about it, and
  the glob translation is gone. Git's two rules pull opposite ways — a later `!rule` re-includes,
  and nothing re-includes under a directory excluded outright, because git never descends into it
  — and both hold now, which is what a pruned walk could not do.

  The cost is that a `.gitignore`d directory is walked rather than skipped. What such a file
  usually names — `node_modules`, `dist`, `build`, `out`, `target`, `coverage`, `.venv` — is in
  the core drop list and is still pruned there.

  Matching is case-sensitive, against the matcher's own default. Git folds case only where
  `core.ignoreCase` says so — false on ext4, true on NTFS and APFS — so no single setting agrees
  with git everywhere; folding would drop a file git keeps wherever git is case-sensitive, which
  is the direction that loses data and the one the glob translation being replaced already got
  right.

  Unchanged: `config.ignore` and language-plugin drop patterns are globs by contract and still go
  to the walk, so no `.gitignore` negation can rescue a file they exclude.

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

- 630460f: Make the effect-propagation sweep order sub-quadratic

  `reverseTopoOrder` re-sorted the ready set on every dequeue and shifted off its front. Both
  are linear in the size of that set, and the set is large in the ordinary case: most symbols
  call nothing, so nearly every SCC is ready from the start and the set grows to the size of
  the graph. That put the pass at `O(V² log V)` on the most common workspace shape.

  Measured on out-degree-zero symbols, before and after:

  | symbols | before    | after  |
  | ------- | --------- | ------ |
  | 5,000   | 223 ms    | 27 ms  |
  | 10,000  | 810 ms    | 54 ms  |
  | 20,000  | 3,923 ms  | 72 ms  |
  | 40,000  | 14,196 ms | 148 ms |

  A binary min-heap answers the same question the sort did — smallest ready index — bringing
  the pass to `O((V + E) log V)` and leaving the emitted permutation unchanged.

  `reverseTopoOrder` is now exported. The tie-break it implements is not observable through
  `propagateEffects`, because the SCC aggregation is commutative and both `derivedFrom` and
  the propagated entries are sorted explicitly afterwards — so pinning the permutation
  requires calling the function directly.

  `effect-propagation.md` described the pass as `O(V + E)`, which the previous implementation
  did not meet and this one still does not: the log factor is unavoidable while the spec
  mandates a deterministic minimum-index tie-break. The document now states the real bound.

- c825c74: Normalize Unicode before ordering, so canonical output is canonical

  `serializeCanonical` sorted object keys in whatever Unicode form the caller held and then
  wrote them normalized, which broke the property the function exists to provide:

  - two objects whose keys differed only in composition (`é` as one code point versus `e`
    plus a combining acute) produced different bytes, and therefore different fingerprints,
    for the same logical value;
  - keys that were distinct strings but identical once normalized were both written,
    producing JSON a parser silently collapses — an entry lost on the next read;
  - the emitted key order did not match the emitted bytes.

  Keys are now normalized first and ordered afterwards, and a post-normalization collision
  is rejected with a `CoreError` rather than written, matching how the serializer already
  treats other lossy coercions.

  Paths are normalized where they enter the process, in `toPosixRelative`. Which Unicode
  spelling a path arrives in depends on how the name was created — an archive, an HFS+
  volume, a Finder rename — and it survives copying to any platform, so one source tree could
  produce two spellings for a file and every cross-platform diff reported spurious changes.
  Normalizing at that single point keeps `symbol.source.file`, `components[].roots` and the
  Symbol id built from the same string spelled identically; normalizing inside the id
  constructor alone would have left them disagreeing, which silently degrades a rename into
  a delete-plus-add in `@aburi/diff`.

  `makeSymbolId` and `trySymbolId` normalize their parts too, before validating rather than
  after, so the ids `isSymbolId` accepts are exactly the ids the constructors can mint. That
  also keeps the id in memory and the id on disk the same string: the integrity sort check
  compares the in-memory form, so an un-normalized id could pass it and still land on disk
  out of order.

  `serializeCanonical`'s new refusal has its own error code, `canonical-key-collision`.
  Reusing `non-plain-json` would have been wrong — each key is perfectly representable, and
  it is their coexistence that is not.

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

- Updated dependencies [b2f4382]
- Updated dependencies [df2f3ec]
- Updated dependencies [2c5366d]
- Updated dependencies [14bcd59]
- Updated dependencies [c913783]
- Updated dependencies [f56e21b]
  - @aburi/types@0.2.0

## 0.1.0

### Minor Changes

- 8510fb1: Introduce the `@aburi/core` foundation package. Bundles the five primitives the extraction pipeline will sit on top of:

  - **Symbol ID generator** — composes `<language>:<file>#<qualified-name>` deterministically, refuses anonymous position-dependent qualified names (the `<anon@L42>` family), refuses Windows backslashes / absolute paths / `..` ascents, and reserves `<default>` as the sole sentinel for unnamed default exports.
  - **Canonical JSON serializer** — NFC-normalizes every string, sorts object keys by Unicode codepoint, preserves array order, and throws `non-plain-json` on functions / symbols / bigint / Map / Set / Date / class instances so silent coercion cannot corrupt downstream fingerprints. Supports `pretty` (2-space indent + LF) and `compact` modes.
  - **IR integrity checker** — runs the 11 invariants enumerated in the IR schema in one pass (uniqueness, referential integrity, conditional shape, enum membership, extKind pattern, POSIX paths, array sort order), returns every violation as a structured list, and offers a throwing variant that aggregates them into one `CoreError`.
  - **Workspace root + manager detection** — walks parents to find the outermost workspace marker (`.git`, `pnpm-workspace.yaml`, `turbo.json`, `nx.json`, `lerna.json`, `go.work`, workspace-aware `package.json` / `Cargo.toml` / `pyproject.toml`), then resolves pnpm / npm / yarn / bun / turbo / nx into `WorkspaceManager[]` and a flat candidate list.
  - **Component autodetect (JS/TS)** — derives one `Component` per workspace candidate (id from `package.json#name`, name kept verbatim, languages from depth-3 extension frequency, frameworks from dependency manifests, publicApi from `exports` / `main` / `module` / `types`), resolves id collisions via parent-directory suffixes, and falls back to a single-project Component when no manager fires.

  Public API: `makeSymbolId` / `makeMemberQname` / `makeNestedQname` / `makeTopLevelQname` / `toPosixRelative` / `DEFAULT_EXPORT_QNAME` / `isDefaultExportQname`, `serializeCanonical`, `checkIRIntegrity` / `assertIRIntegrity`, `detectWorkspaceRoot` / `detectManagers`, `detectComponents`, plus `CoreError` with discriminated codes (`anonymous-symbol-id-attempted` / `non-posix-path` / `invalid-language-id` / `non-plain-json` / `integrity-violation` / `workspace-root-not-found` / `workspace-manifest-malformed`).

- 969c4eb: Add the fingerprint module (`@aburi/core/fingerprint`). Computes the three axes of `Symbol.fingerprint` per the design contract: `api` (declaration facets + decorators sorted by name/line + type-only signature shape, deliberately excluding `Symbol.language` and the class-scope prefix of `Symbol.name`), `logic` (rules in source order + effects by `target` only, ignoring `Effect.id` so plugin-classification churn does not perturb the hash), and `syntax` (SHA-256 over a language-plugin-supplied normalized AST string).

  Every axis returns 12 lowercase hex characters (SHA-256 truncated to the first 6 bytes); every string field is NFC-normalized and whitespace-collapsed before hashing; the canonical JSON serializer from `@aburi/core` provides the deterministic byte input. Dropped Symbols short-circuit to `ZERO_FINGERPRINT` (`"000000000000"`) on every axis so cross-IR comparisons treat them as unchanged.

  Public API: `apiFingerprint`, `logicFingerprint`, `syntaxFingerprint`, `computeSymbolFingerprint` (all-axes orchestrator with `dropped` short-circuit), `hashCanonicalObject`, `hashRawString`, `lastQnameSegment`, `normalizeFingerprintString`, `ZERO_FINGERPRINT`, plus `ComputeFingerprintOptions`.

- f8598d1: Add the scan orchestration layer under `packages/core/src/scan/` — the wire that turns a workspace + configured plugin set into a canonical IR. Delivers the full scan-orchestration contract end-to-end:

  - **File discovery** (`discoverFiles`) — glob-driven, respects the core Category A ignore set (`node_modules/`, `dist/`, `*.d.ts`, snapshots, framework caches …), `config.ignore[]`, `.gitignore` (togglable via `respectGitignore`), language-plugin `fileDropPatterns`, and `config.maxFileSizeBytes` with a 2 MiB default. Returned paths are POSIX-relative to the workspace root and sorted asciibetically for determinism.
  - **Language routing** (`buildLanguageRouter`) — case-insensitive extension → LanguagePlugin dispatch. Extension collisions across two plugins throw at build time with a `CoreError("language-routing-collision")`.
  - **Soft classify timeout** (`classifyWithTimeout`) — wall-clock enforcement around `EffectPlugin.classify`. Timeouts return `null` (the next plugin gets a chance) and fire an `onTimeout` hook that populates `stats.effectClassifyTimeouts[]`. A classifier that violates the sync contract by returning a Promise is treated as a timeout instead of stalling the scan.
  - **Category B drop** (`decideSymbolDrop`) — interface / type-alias / empty function body / re-export marker. A boundary decorator always overrides the shape rule.
  - **Category C drop** (`buildDropCFilter`) — core `console.*` / `process.std{out,err}.write` prefixes, `config.suppress[]` additions, effect-plugin `dropCallees[]` additions, `config.keep[]` exceptions. Precedence: keep > suppress > core / plugin. Prefix matching honors identifier boundaries (`console` does not match `consoleWrap`).
  - **Per-file pipeline** (`runFilePipeline`) — parse → extractSymbols → framework classifySymbol (first-match-wins, merges extKind + decoratorBoundaries + derivedBy) → drop-B check → walkBody → drop-C call filter → effect classifySymbol (first-match-wins with timeout) → normalizeAst → `computeSymbolFingerprint`. Dropped Symbols carry `dropped: true` + `dropReason` and receive the ZERO fingerprint on every axis.
  - **Top-level scan** (`scan`) — assembles the IR (Symbols + Components + Dependencies + Stats + Workspace + Generator + Plugins), sorts every array per the schema's ordering rules, and runs `assertIRIntegrity`. The 11 invariants pass before the IR is handed back to the caller.
  - **Canonical output** (`writeCanonicalIR`) — writes the IR to `<output-dir>/aburi.ir.json` via `serializeCanonical`, so the file is byte-stable across runs.

  ### Public API

  `scan`, `writeCanonicalIR`, `discoverFiles`, `buildLanguageRouter` / `LanguageRouter`, `buildDropCFilter` / `DropCFilter`, `decideSymbolDrop`, `runFilePipeline`, `classifyWithTimeout`, plus supporting types (`ScanInput`, `ScanResult`, `DiscoverOptions`, `DiscoverResult`, `FilePipelineInput`, `FilePipelineResult`, `ClassifyTimeoutEvent`, `ClassifyWithTimeoutOptions`, `DropCFilterInput`) and constants (`DEFAULT_MAX_FILE_SIZE_BYTES`, `DEFAULT_CLASSIFY_TIMEOUT_MS`, `CLASSIFY_TIMEOUT_MIN_MS`, `CLASSIFY_TIMEOUT_MAX_MS`).

  Two new `CoreError` codes: `language-routing-collision`, `scan-plugin-misconfigured`.

  ### Tests

  38 new unit tests across `test/scan/{discover,route,drop-b,drop-c,timeout}.test.ts` cover every leaf module. End-to-end coverage lives in a new `@aburi/scan-e2e` private package with 7 tests that drive the full pipeline through the real `@aburi/lang-typescript`, `@aburi/framework-next`, and `@aburi/effects-prisma` plugins — the e2e package is a separate workspace to keep `@aburi/core`'s build graph acyclic.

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

- 115be7a: Add `packages/e2e-integration` (with its `fixtures/nestjs-billing/` project) — the end-to-end suite
  for the v0.1 release.

  ### Fixture

  `fixtures/nestjs-billing/` (inside the package) is a handwritten NestJS-shaped billing service (10 `.ts`
  files under `src/`, two modules × controller × service, one DTO, a shared logger).
  Structured to exercise every axis the diff engine care about: 6 boundary-decorated
  route handlers, 3 `@Injectable()` providers with real method bodies, module classes,
  and a service (`BillingService`) with 12 non-boundary methods that scenario B mutates
  into empty bodies. TS type correctness is deliberately loose in the mutations —
  Aburi parses via tree-sitter and never invokes tsc, so `void`-return bodies on
  methods declared to return an object are fine as scanner input.

  ### Test package

  `packages/e2e-integration` is a private test package. It drives `runInit` from the
  CLI directly (autodetect exercises no plugin resolution), then drives the scan +
  diff paths via `@aburi/core` `scan` + `@aburi/diff` `buildDiff` with workspace
  plugins imported as ES modules — bypassing `runScan`'s `pnpm dlx` plugin
  resolution because the fixture is copied to a bare tmpdir without `node_modules`.
  Plugin-name resolution is already covered by `packages/cli/test/plugin-loader.test.ts`,
  so this suite focuses on integration correctness of the scan → diff pipeline
  end-to-end.

  Snapshots are structural (component/route counts, per-status distribution, gate
  outcome) rather than byte-exact — a full IR snapshot would rot on every plugin
  tweak.

  ### Scenarios
  - **Init** (4 tests): autodetect lands on 1 component with `ts` + `nestjs`, writes
    `aburi.json` with the schema URL, refuses to overwrite without `--force`, honours
    `--force`.
  - **Scan** (5 tests): every source file is discovered (no discovery-time skips),
    IR integrity passes, controllers land under `framework:nestjs:controller` with
    boundary routes, services under `framework:nestjs:provider` with all methods
    kept, modules under `framework:nestjs:module`.
  - **Diff scenario A** — a single `throw` added to `BillingService.applyRefund`.
    Two `changed` Symbols surface (the method itself and the enclosing class whose
    fingerprint mixes member ASTs), `--fail-on changed` trips.
  - **Diff scenario B** — every `BillingService` method body reduced to `{}`. Eleven+
    `dropped-toggled:to-dropped` changes fire (`empty body` drop hint per
    `lang-typescript` drop-hints), `--fail-on dropped-toggled:to-dropped:>10` trips.
    An earlier draft expected "exit 1", which pre-dates the CLI exit-code table; the
    test asserts against the settled contract (`EXIT.GATE = 3`).
  - **Diff scenario C** — `common/logger.service.ts` moves under `common/logging/`
    with importer paths updated. Stage-3 logic-fingerprint matching pairs the moved
    Symbols: `moved > 0`, `added/removed/droppedToggled = 0`, and
    `--fail-on removed,dropped-toggled` does NOT trip.

  ### `@aburi/core` bug fix (patch)

  Building the e2e suite uncovered a real integrity violation in `buildKeptSymbol`
  (`packages/core/src/scan/pipeline.ts`): only `rules[]` was line-sorted before
  entering the IR, while `decorators[]` / `effects[]` / `calls[]` were kept in
  their producer's order. That order comes from either language-plugin AST
  traversal (which is _usually_ source order but not contractually guaranteed)
  or `classifyCalls`'s `byTargetThenLine` (which prioritises target-alpha and
  disregards line). Both violate IR invariant #11 (`decorators/rules/effects/calls[].line`
  monotonic — `integrity.ts:284-311`) the moment a Symbol has two entries whose
  producer-order disagrees with source order.

  The BillingService methods were the first surface long enough to trigger the
  `calls[]` failure; earlier unit tests happened to pass because their method
  bodies had ≤ 1 call. The `effects[]` and `decorators[]` siblings shared the
  same latent bug — surfaced by PR review — and would trip any Symbol that
  classified two effects with target-alpha vs source-line disagreement.

  Fixed in one place: `buildKeptSymbol` now stable-line-sorts all four arrays.
  Same-line entries retain their producer order (schema §17 phrases the
  same-line contract as "appearance order"; JavaScript's stable sort preserves
  that). A caveat: for `effects[]` / `calls[]` the "producer order" is
  `byTargetThenLine`'s output, so same-line entries land in target-alpha order
  rather than tree-sitter emission order — the integrity check only asserts
  line monotonicity, so this is a documented deviation from the strictest
  reading of §17, not a runtime issue.

  Guards: 4 new unit tests in `packages/core/test/scan/pipeline.test.ts` cover
  calls / effects / decorators reverse-line-order inputs plus same-line stable
  sort. Written against `runFilePipeline` so a regression fires here — long
  before the fixture-level integration test does.

  ### Tooling
  - `biome.json` — `!fixtures` added to `files.includes`. Fixture source is
    intentionally shaped (unused decorator-consumed parameters, non-`import type`
    refs) and must not be judged against production lint rules.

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
