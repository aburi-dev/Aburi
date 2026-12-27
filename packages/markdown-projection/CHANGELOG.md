# @aburi/markdown-projection

## 0.11.0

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
- 1825781: A check edited where it has a name is a logic change. `const canEdit = isOwner(user) && !order.locked` losing its `!order.locked` left `if (!canEdit)` as it was, so the report filed it under Other code changes, which `--fail-on logic-changed` passes. A guard, a branch, a loop or a `switch` now carries in `given` what the names in its condition were given by a `const` of the body, or in Rust by a `let` without `mut`, through at most one more name. The `logic` fingerprint reads it, and the report writes it: `- guard !canEdit given canEdit = isOwner(user) && !order.locked`.
  
  A schema is read check by check. A field dropped from a `z.object({ … })`, a `.strict()` removed or a `.min(8)` made `.min(1)` moved no axis but `syntax`, since a constant whose value is a call had no `value` rule. A module-level constant now states one for each chain of a schema and one for each field, for Zod, Valibot, Yup, Joi, Superstruct, TypeBox, ArkType, io-ts, Runtypes, the schemas of Drizzle's packages, `@hono/zod-openapi` and `astro/zod`, wherever in the value the schema is written: a tRPC procedure's `input`, `createEnv`'s `server`. A schema too long for one rule is stated call by call and entry by entry, so a check at the end of a long chain is read as the first one is: `password: ….regex(/[0-9]/, "Needs a digit")`.
  
  A `throw` states what it throws with: `throw new HttpError(403, "locked")` is `HttpError(403, "locked")`, not `HttpError` alone, so a status or a message edited is a logic change. `signature.throws` still names the class.
  
  A name a CommonJS module takes from one it loads, `const { a } = require("./m")`, is no Symbol of its own unless the module exports it, as an `import` is none: adding one to the list reported every other name of the statement as edited. The same holds for any names one statement declares, `const { a, b } = useStore()`: one added is one added Symbol. A barrel that writes `module.exports = { a }` re-exports what it requires, so a call through it reaches the declaration.
  
  `ImportEdge` gains `loaded`, optional and set by lang-typescript: such a declaration's edge binds what loading the module gives, so a call of a member the module does not declare is still searched for in the rest of the component and the workspace.
  
  Compared with a stored IR, each such condition, schema and `throw` reports its Symbol's logic modified once, each name that shared a statement its syntax, and each name taken by a `require` a removed Symbol.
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
- eb88990: What a Rust type derives, and the attributes on it and on its fields, are part of its shape. A struct of fields is dropped as a data model, and its attributes with it, so a `#[derive(Clone)]` taken out, or a `#[serde(rename = "id")]` changed, was in no report, though the one breaks whoever clones the value and the other whoever reads the JSON. Each is now a member that `--fail-on shape-changed` counts: `- member     #[derive(Clone)]`, `+ member     #[serde(rename = "id")] pub id: u32`. A tuple struct's field is written with its visibility. Attributes only a tool reads (`doc`, lint levels, `clippy`, `rustfmt`, `rustdoc`) are left out.
  
  The `shape` fingerprint of a Rust type with attributes moves once.
- a80e796: **framework-fastify** declares the URL each route is served at, through the prefixes of every file that registers its plugin. A plugin in `routes/users.ts` registered with `{ prefix: "/users" }` by a file the server registers with `{ prefix: "/v1" }` has `GET /v1/users/{id}` in its `routes`, a `fetch` of that URL gets an edge to it, and a prefix changed in either file changes it. Plugins are followed through an import, `import("./users")`, `require("./users")`, `module.exports`, `fastify-plugin` and a call that hands a function the instance (`registerUsers(app)`).
  
  What registers a plugin by reference names it in its `middleware` after its full prefix (`"register /users" users`) and with whatever else its options hand it (`"register" rateLimit, { max: 100 }`), so taking a plugin out, moving its prefix or raising the limit is a logic change of the code that registers it. Against a stored IR each such registration is reported changed once. A function that makes the instance itself (`function build() { const app = Fastify(); … }`) is classified `framework:fastify:factory` and read as a plugin is, and a path or a prefix named by a `const` string is read as that string.
  
  **core** exports `loadedModule`, the module a `require(…)` or an `import(…)` loads, and the readings of what a function's own scope binds (`callsRunBy`, `namesBoundIn`, `namesDeclaredBy`).

### Patch Changes

- Updated dependencies: `@aburi/types@0.13.0`

## 0.10.0

### Minor Changes

- 28e1d3e: A changed constructor now says who builds its class. `new GitError(args)` resolves to the class, so the constructor's own entry read "**Callers**: none resolved" however many places built it, and the Slice View listed it among the standalone changes. Its callers and entry points are now read off its class as well as itself, and `slices[]` joins a changed constructor to the changed code that builds its class, which the Slice View draws one under the other.
  
  `@aburi/types` exports `constructedClass`, the class a constructor's id is nested in, and `constructorsOf`, the constructors of a list of Symbols by the class each builds.
- 827589c: The effect surface of `workspace.md` counts, for each effect, the Symbols that perform it themselves, as the graph view does. It counted every entry of every Symbol's `effects`, propagated ones included, so one `fetch` reached through two services and two routes read as `5` where the graph view of the same scan said `1`, and an effect at the bottom of a deep call chain ranked above one performed in many places. A Symbol that performs an effect at several calls counts once, and `components` lists the Components of the Symbols counted. `@aburi/markdown-projection` exports `ownEffectIds`, which both views count with.
- 41fecaa: The report's **Entry points**, in an entry, the Overview and the annotations, are now written by the label the Slice View heads a Slice with: `POST /orders`, `page /orders/[id]`, `mutation createOrder`, `@Cron Jobs.sweep`. They were written by Symbol name, which for an Express registration is a made-up one (`app__post__$orders__d0`), so one report named one route two ways. An entry point with no such label keeps its Symbol's name, and two that read alike are told apart by file, and by line where they share the file.
- d165e36: An Express `use` is a mount wherever it mounts a Router. Only `use(path, x)` with a literal path and exactly two arguments was one, so `app.use("/admin", requireAuth, adminRouter)`, `app.use(["/v1", "/v2"], api)`, `app.use(API_PREFIX, api)` and `app.use(api)` were `framework:express:middleware`, and putting a guard ahead of a router changed what the registration was. A Router the module binds, or a factory's call, now makes the `use` a mount wherever it stands, and after a path so does a last handler that is a name the module does not declare as a function, or a `require(…)`.
  
  A route registered at a path the module holds in a `const` is served there: `const ITEMS = "/api/items"` beside `app.get(ITEMS, listItems)` declared no route, while `app.use(ITEMS, items)` already read the name.
  
  A router a `use` loads in place is served where it is mounted: `app.use("/users", require("./users"))` and `require("./users").router` left the router's routes under `*/`, a prefix no file says. A framework plugin's mount declaration says so with the new `module`, the specifier of the module loaded in place, beside `name`, what is read off it.
  
  Handlers listed in an array are read too, `app.use([requireAuth, audit])`, in a file that imports `express` or on a Router or an app the module binds, so `echarts.use([BarChart])` stays unclassified. A mount is an entry point in the diff report, which names what a changed guard stands ahead of.
  
  A mount a test file writes of the application's router no longer adds a route: `app.use(router)` on a test's own app served the router's routes at `/` as well.
  
  Compared with a stored IR, these registrations report a changed role or changed routes once.
- 565d05b: Express routes registered in a function are read. A function that registers on an app or a router it is handed (`export function registerRoutes(app: Express) { … }`, `export default (app) => { … }`) or makes itself (`createApp()`) is a `framework:express:registrar`. Its `middleware` names each route and `use` it registers with what guards it, `"delete /users/:id" requireAdmin`, it calls the handlers it names, and it serves its routes where the module hands it the app. Removing `requireAdmin` from such a route was reported as syntax-only, and `--fail-on logic-changed` passed it.
  
  A diff against a stored IR reports these functions as logic changes once, and the effects of the handlers they name as added. The impact report counts such a function as an entry point. A function that only hands the app on to another gains a `framework:express:handed:` entry in `derivedBy` and no extKind.
  
  For plugin authors: `@aburi/core` exports `declaredFunction`, the function a Symbol declares, `statementCall`, the call a statement makes, and `importBindsLocal`.
- 6d56acb: `--filter` leaves out the dependency changes the Symbol changes it leaves out make. `--filter removed` listed every call an added module makes under Dependency changes, although the module itself was not in the report. An edge only one revision read goes with its caller too. An edge an unchanged Symbol makes, or one between Components, stays, and the note counts those that left: `3 other Symbol changes and 5 dependency changes they make are left out of this report`.
- 28e1d3e: `diff.md` lists the API changes of a TypeScript or JavaScript Symbol no other module can name apart from the rest. The `api` fingerprint reads any Symbol's signature, so an unexported helper's edited parameter or a `#private` method's return type stood under ⚠ API changes, which asks the reviewer to check every caller, and on many pull requests filled it. Such an entry is now under 🔧 Logic changes when its logic changed too, under 🧬 Type changes when its members did, and otherwise in a section of its own, 🔩 Internal API changes, after them. A `protected` member, a public member of an unexported class, a handler a framework calls, an unexported Symbol of a module that marks no export the scan reads, as a CommonJS one, and every Symbol of another language stay under API changes. An entry of the new section has a row in the Overview and none in `annotations.json`.
  
  This change leaves `diff.json` and what `--fail-on` counts as they were. A projection without the head's Symbols (`projectDiff` with no `head`) lists every API change as before.
  
  `@aburi/types` exports `isReachableByName`, whether code outside a Symbol's module can reach it by name.
- 32807e6: A Python parameter no argument is passed to by position, one after a bare `*` or after `*args`, and `**kwargs`, carries `keywordOnly: true` in `signature.inputs[]`. The report does not say that a parameter was put in front of one, since no caller's arguments shift. No fingerprint reads the field.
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
- 32807e6: A parameter added in front of the others is the one parameter a diff reports. Parameters were paired by position and name, so the ones after it were each reported as removed and added again. They now pair by name, in order, and the report says which parameter an added or removed one stands before, since that shift is what breaks a caller that passes arguments by position: `+ param tenantId: string  # before customerId`.
- af6d874: A request sent to another endpoint, or with another method, is now a logic change. The `logic` fingerprint reads the `protocol`, `method` and `path` of the request each locally detected effect sends beside its target, as the IR holds them, and the diff compares an effect with them, so `fetch(url, { method: "POST" })` → `"DELETE"` or `` `/api/invoices/${id}` `` → `` `/api/archive/${id}` `` lists the `fetch` effect as `modified`, files the Symbol under Logic changes and trips `--fail-on logic-changed`, where before it was a syntax-only change with no effect delta. A URL the core records no request for, one naming a host outside the workspace or one the source does not spell, stays out of both. Neither reads `servedBy`, which the routes of other Symbols decide, and `effectsReordered` follows the same sequence, so two requests on one target that trade places are a reorder. `@aburi/core` exports `canonicalLocalEffect`, a locally detected effect as `logic` reads it, and its types `LogicEffect` and `LogicRequest`.
  
  `diff.md` writes the endpoint beside an effect that sends a request, `network.http fetch → HTTP DELETE /api/invoices/*`, on its effect lines and its order lines. The `aburi explain` page names a protocol no producer wrote before as the IR holds it, where it printed `undefined`, and an effect whose request cannot be read writes no line in `diff.md`, as an effect missing its line does.
  
  `@aburi/types` carries the regenerated descriptions of `EndpointRequest` and `SymbolDelta.effectsReordered`.
  
  The `logic` fingerprint moves once for every Symbol whose effects carry a request, with no change to its source. An `aburi diff` against an IR an earlier version wrote reports them as changed; one that scans both sides with this version does not.
- a8d5b85: `aburi diff` keeps a route one Symbol when a parameter in its path is renamed along with its body or its middleware. A registration is named by its path, so `router.delete("/users/:id", requireAdmin, …)` edited to `router.delete("/users/:userId", …)` was a `removed` Symbol beside an `added` one, and the dropped `requireAdmin` showed on the removed side alone. Two Symbols of one file, or of a file git renamed, are now paired where they serve one endpoint, parameter names aside, and no third Symbol serves it. A route whose mount prefix no file says is paired only within the router or the class it is registered on. That holds for every framework whose plugin declares routes: a `.route(path)` chain that gained or lost its last method, which renames it, and a NestJS method renamed under its decorator are paired too. The rationale is `name-signature`, and the entry carries `throughRoutes`, the number of routes the two share. A path changed any other way, `/v2` in front of it included, is still one route removed and one added, unless a later stage pairs the two on their logic.
  
  `@aburi/diff` exports the stage as `matchStageServedRoutes`, and `@aburi/core` the prefix such a route opens with as `UNKNOWN_HTTP_PREFIX`.
  
  `diff.md` names the endpoint under the heading of an entry whose Symbol serves one, ``**Route**: HTTP `DELETE */users/{id}` ``, and a pair whose routes differ gets `- route` and `+ route` lines, a method that lost its route decorator among them. The annotations hold it first in `details`.
- 6d56acb: A builder chain no longer fills a report's widest rows. A call's target holds every call before it, so a CLI definition read `new Command().option.option.option…` twenty times over. A segment repeated three times or more in a run is written once with its count, `option×21`, and a target still longer than 120 characters keeps its start and the member it calls. This holds for `diff.md` and the component pages; the IR and `aburi explain` keep each target whole.
- 6d56acb: The Slice View draws a Slice from the code that changed, not from the tests that call it. A tree opened at each caller, so a one-line fix three cases reach was a Slice named after three test titles, with the function at the bottom. The rows, the name, the languages and the `Files` line now come from the members outside test files and whatever those call. The other test members are counted: in the heading, `(5 symbols, 3 in test files)`, and under the member they reach, ``3 test symbols in `test/svc.test.ts` reach this``, or `no longer reach this` where the head lost the test or its call. `slices[]` in `diff.json` holds every member as before.

### Patch Changes

- 41fecaa: `evaluateFailOn`, `formatFailOnClause`, `formatFailOnTriggered`, `FAIL_ON_STATUSES` and the types beside them are deprecated, and will be removed from `@aburi/markdown-projection` in the next major version. They are not what `aburi diff --fail-on` runs: they take another grammar and read the summary, so a gate built on them can disagree with the CLI's. Use `parseFailOn`, `evaluateFailOn` and `formatFailOnMessage` of `@aburi/cli`.
- 32807e6: A diff written before Slices were recorded validates against `aburi.diff.v1.json` again, and the report, the graph view, `aburi serve` and the MCP server read one. The schema required `slices`, which releases before 0.2.0 never wrote. `DiffResult.slices` of `@aburi/types` is optional, and `buildDiff` still always writes it.
- 41fecaa: `workspace.md` counts the files a scan could not analyse as `3 not analysed`, in the **Symbols** line and under Files not analysed. It said they `produced no Symbols`, which is also true of a file that was read and declares nothing, and those are not in the count.
- 6d56acb: An unresolved call to a name the caller itself declares, a parameter or a local, carries `local: true` in the IR, and the Slice View no longer marks it as a call that may reach another Slice. `warn("…")` in a function that destructures `warn` from its options was flagged beside every changed function named `warn`. The key is optional and absent everywhere else, and a call through a local receiver (`repo.save()`) carries none, since its method may still be a Symbol's.
- 41fecaa: `workspace.md` no longer writes a Component dependency's endpoint into the Mermaid graph as it is. An endpoint can be any text in an IR a scan did not write, so one holding a newline and a fence closed the block and wrote Markdown of its own, and a space broke the graph. An edge is now drawn only between two endpoints of a Component id's shape; every other edge is in the list below the graph.
- Updated dependencies: `@aburi/types@0.12.0`

## 0.9.0

### Minor Changes

- 7dbb751: `diff.md`'s 🔗 Dependency changes no longer repeats a call edge its caller's entry already writes: every call of an Added or Removed Symbol, and each call an API, Logic, Moved + Changed or Confidence entry writes as gained or lost, a call that now resolves elsewhere included where its entry prints what it resolved to before. The section opens with how many it left out, ``_N call edges are left out: each caller's entry writes the call. `diff.json` holds every edge._``, and is not rendered when nothing else is left; when `--max-bytes` shortens one of those entries, the note sends the reader to the full report. It keeps the Component-level edges, every edge that is not a call, and the call edges no entry writes: a caller whose code did not change while its callee did, a Syntax-only change, a caller a `--filter` leaves out, and a call that now resolves elsewhere whose entry does not say what it resolved to before. `diff.json` is unchanged.
- e0f7287: Add `aburi diff --annotations`, which also writes `annotations.json`: every API, logic and type change, each added Symbol a framework calls or that has effects, and each removal that duplicates nothing, at its Symbol's file and lines, with what changed in the words the report notes a changed callee with, the report's diff lines, its callers and entry points as label and text pairs, and the commit each side was read from. The schema is `aburi.annotations.v1.json`; `@aburi/types` exports its types and `ANNOTATIONS_SCHEMA_URL`, and `@aburi/markdown-projection` exports `projectDiffAnnotations`.
  
  The GitHub Action takes `annotations: check | review` to post them beside the code: as a check run's annotations (`Aburi annotations`, followed by the working directory in parentheses when it is not `.`, concluding `neutral`) or as a review's line comments, which each push keeps, rewrites or removes, each `working-directory` among its own. An entry goes on a line only where the pull request's head holds the file the report read, and a review is posted only while that commit is still the pull request's head. `post-annotations: false` places them for a `workflow_run` companion to post with `scripts/post-annotations.mjs`, given the event's head commit as `HEAD_SHA`, as a fork's pull request needs; the outputs `annotations-path` and `annotations-id` say what was placed and posted.
- 2e1943a: Add `aburi diff <base>..<head> --base-config <path>`, which scans the base with a config of its own: a file, or `base` for the base revision's own copy of the config the head reads. A branch's `aburi.json` edits then show in the diff. When the two configs differ, `diff.json` records each side's under `base.config` and `head.config`, `diff.md` notes it under the Summary, each scan's `pluginOptions` warning is labelled by side, and a warning names each plugin only one config lists. A base copy that is missing, is not a file, or does not load is refused before anything is checked out.
  
  The MCP server's `diff` tool takes `baseConfig`, and the GitHub Action takes `base-config`, both forwarded to `--base-config`.
- bcc3d2a: `diff.md` shows each entry as a `diff` block of what Aburi extracted, and says who each change reaches. A changed Symbol's body is `-` lines for what the base had and `+` lines for what the head has, which GitHub colours red and green: `- returns Promise<Order>` / `+ returns Promise<Receipt>`, `+ guard x > 0  L12`, `- effect db.write prisma.user.delete  L5 [effects-prisma]`, a modified element's base above it where it can be told and `# changed` where it cannot. An Added or Removed entry is the Symbol's every part on lines of one sign. A call line names what the diff did to the function it calls (`+ call arrowAround  # new function`); calls are grouped by target and by what they resolve to, so the unresolved calls of a bucket share one line, each target once with `×N`, with no line numbers. `projectDiff` takes the head's call graph as `head`, which `aburi diff` passes: each changed entry then says `**Callers**: 11 in 5 files · 1 changed here · 2 in tests` and `**Entry points**:`, the handlers a framework calls (a Next.js page, route, server action or middleware, an Express route or middleware registration, a NestJS route, a tRPC procedure, or a non-class Symbol with a boundary decorator) and the public Symbols no resolved call reaches that its callers lead up to. A hook, component, provider or base procedure is walked past, not stopped at; a name other head Symbols share is followed by its file (`` `POST` (`orders/route.ts`) ``); a walk that reaches its limit of 10,000 Symbols says so; and a head with no resolved call adds neither line. A report of three or more API, logic or confidence changes opens with a `## 📋 Overview` table of them, their rule, effect and call counts, callers and entry points, which the size cap leaves out first, naming it in the note. `→` is gone from `diff.md`: Dependency changes writes `` `billing` imports `payments` `` and groups the Symbol-level edges by pair of files, `` from `src/a.ts` into `src/b.ts`: `caller` calls `callee` ``, folded under their count of edges; a move reads `` from `a.ts` to `b.ts` ``; a renamed file not compared reads `` `b.ts` (renamed from `a.ts`) ``; a Component's or a names-only row's value reads `(was …, now …)`; and a signature is spelled `(id: string): Promise<User>` on every page. On one of Aburi's own pull requests the report with the overview and the impact lines came to 57.5 KB against 56.8 KB before.
- 32699ba: A scan joins each request a Symbol sends to the Symbols whose routes serve it, across languages and frameworks. Framework plugins declare `routes` on a classification: endpoints (`{ kind: "endpoint", protocol, method, path }`), mounts of what another Symbol serves under a path (`{ kind: "mount", protocol, path, name }`), and the routers and apps routes are registered on (`{ kind: "scope", protocol, root? }`), with `on` naming the router or app an endpoint or mount is registered on. Effect plugins declare `request` beside an effect (`{ protocol: "http", method, url }` with the whole URL, or `{ protocol: "trpc", method, path }`). The core resolves `on` and each mounted name where the declaring Symbol is written, as it resolves the head of a call, composes the mounts, writes each kept Symbol's endpoints to `Symbol.routes`, records the request on the effect as `Effect.request` with the path its URL asks for, lists the Symbols serving it as `servedBy`, and draws one `via: "http"` Dependency per sender and server. A router no mount the scan reads reaches is served under a prefix no file says (`*/`), never at the root, which only an app, a Next.js route handler and a tRPC root router are served from. A declaration outside the grammar is left out with a warning.
  
  HTTP paths match segment by segment, a `*` from a template matching within a segment and a prefix the source leaves to a substitution matching any leading segments, and a request joins the routes that match it most closely: the most literal segments equal, then the most matched around a substitution, then the most parameters, so a written route is preferred to a parameter and a parameter to a catch-all. tRPC paths match exactly. A URL to a named host, around a substitution or on any port, asks for nothing. A request to a route its sender serves joins no other route, and a test file's route serves only a test file's request. `matchEndpoints: false` in `aburi.json` keeps the routes and requests and matches none. The IR's invariant 26 matches every request again against the routes the Document records and holds `servedBy` and the edges to that answer. The schema leaves an endpoint's `protocol` open to later protocols and checks each protocol's path grammar.
  
  NestJS route methods declare their controller's paths joined with their topmost route decorator's behind `*/`; Express apps and Routers declare scopes, registrations the paths their chain names on the app or router it starts from, and `use` a mount of each handler at its path, at `*/` where the path is one the module does not spell; Next.js route handlers a root scope and the path their `app/` directories spell for each verb they export; tRPC routers each procedure at its key path with the routers they hold or merge as mounts, the root router where its own file writes its type for clients, makes callers of it or hands it to an adapter. A tRPC router's `calls` include each router or procedure it holds by name. `effects-fetch` and `effects-axios` declare the method and the whole URL a request sends, axios's joined to a `baseURL` the call's own config writes, and `effects-trpc` the family and path of a client call. `spelledArgument` and `spelledMember` take `{ whole: true }` for a spelling that is not cut.
  
  `aburi diff` clusters a request's two ends into one Slice where both changed, from a request either revision matched, and the Slice View draws a request under the member that sends it, marked *(request)* or *(request removed)*, with a heading that names the languages of a Slice holding more than one (`(3 symbols in py and ts)`). `aburi explain` lists a Symbol's `## Routes`, its `## Requests` with what serves each, and the Symbols it is `## Requested by`.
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
- 9aa8fc0: `diff.nameSignatureThreshold` in `aburi.json` sets the score a renamed or moved Symbol must reach for `aburi diff` to pair it by name and signature, in place of the automatic threshold that follows the member name's length (1 for one token, 0.95 for two, 0.85 for more): `{ "diff": { "nameSignatureThreshold": 0.75 } }`. It takes a number from 0 to 1 in hundredths, and `null`, the default, keeps the automatic threshold; a value with more decimal places is a config error naming `/diff/nameSignatureThreshold` and the two hundredths either side of it. Only that stage moves: a one-word name and a Symbol with no signature are still not paired by name, and logic-fingerprint pairing keeps its own bar. At 0.5 or below the stage compares every pair of Symbols of a kind, since two names sharing no word can then pair, and a configured threshold that leaves more than a million candidate pairs is refused with `name-signature-candidates-exceeded` (exit 2) rather than running out of memory. A diff paired under a configured threshold records it in `diff.json` as `matching.nameSignatureThreshold`, and `diff.md` says so under the Summary. `buildDiff` takes it as `nameSignatureThreshold` and refuses a value it would have to round with `invalid-name-signature-threshold` before any stage runs; `nameSignatureThreshold` in `@aburi/diff` reads it as the fraction `matchStageNameSignature` takes, and `thresholdInHundredths` in `@aburi/types` is the check the config and the diff share. `aburi diff --base/--head` now reads the config even when `--output-dir` is given, so a config that is invalid, does not parse, or that `--config` names and is missing is exit 2 there too.
- 71cf0bc: `@aburi/framework-next` reads the Pages Router. Under `pages/` or `src/pages/` of a Next.js project, the default export of a page is `framework:next:page`, of `pages/api.*` or a file under `pages/api/` `framework:next:api-route`, of `_app` `framework:next:app`, of `_document` `framework:next:document`, of `_error` and `500` `framework:next:error`, and of `404` `framework:next:not-found`, whether it is a function, a class component or a call's result (`withRouter(Page)`, `NextAuth(options)`). `getServerSideProps`, `getStaticProps` and `getStaticPaths` a page, `404` or `500` exports, and the static `getInitialProps` of a class in any of them but an API route, are `framework:next:data`, with `framework:next:data:<name>` in `derivedBy`, and a page's or an API route's `config` export is `framework:next:config`. Each carries `framework:next:pages-router` beside its role. An API route declares `*` at the path its directories and name spell, so a request of any method to it is matched. Because `pages/` is a common name outside Next.js, a file there is read only where its package records `nextjs` or it imports `next`.
  
  `@aburi/markdown-projection` counts the API route, the data functions, the custom App and the custom Document as entry points, and names a Slice after a Pages Router page (`page /invoices/[id]`), API route (`ALL /api/invoices/[id]`) or data function (`getServerSideProps /invoices/[id]`), leaving unnamed only `_app`, `_document` and `_error`, which no request reaches by a path of their own.
- ca63901: Add `output.format`, `output.compact`, `output.mermaid` and `output.emoji` to `aburi.json`. `format` and `compact` stand in for `--format` and `--compact` when no flag is given, and the new `--no-compact` overrides a `compact: true` for one run. `mermaid: false` lists the Component dependencies of `workspace.md` without a Mermaid graph, and `emoji: false` names every section of `diff.md` in words alone: its heading, the Overview, the size cap's note, the section named beside an entry written elsewhere and a generated file's count of dropped changes. The ⚠ of a badge or warning stays.
  
  `aburi diff` now reads the config with IR files and `--output-dir` too, since the config decides what the report holds: a config there that does not parse or is invalid fails the run with exit 2. The scans of a ref diff and of `aburi explain` keep their IR whatever `output.format` says, and `aburi explain --no-rescan` names a config's `"md"` format when it finds no IR. The MCP server asks every scan and diff for both formats, so a config that leaves one out does not leave a tool without its answer.
  
  `projectDiff` takes `emoji` and `projectWorkspace` takes `mermaid`, both defaulting to `true`.
- c9ec800: Renaming a class field no longer files every method that reads it as a logic change. `aburi scan` now writes the data members each kept class declares as `Symbol.fields`, each `{ name, text, static? }` with its declaration in canonical text; no fingerprint reads them. A language plugin sets them as `SymbolCandidate.fields`, and `@aburi/lang-typescript` lists a class's properties, auto-accessors and constructor parameter properties. `aburi diff` writes `delta.logicRenames` on every changed pair: the renames that alone account for its logic change, each `{ kind, from, to }`. A `field` is a class's data member read as `this.<name>`, taken where the class declares the old name in the base alone and the new one in the head alone, alike but for the name, no member reads the old name any more or read the new one before, and the members line it up with the new name and with no other. A `symbol` is one the diff paired under another name, read as `this.<name>` by its class's members, or by its bare name where every call by that name resolves to it on both sides and no parameter binds it. A `parameter` is one renamed in place in its signature. The rename has to reproduce the head's rules, effect targets and middleware exactly, names inside strings, templates and regular expressions left as written, so a body that also changed, or that starts reading another field or variable, is still a logic change. `diff.md` lists those changes in a folded `🏷 Rename-only changes` section with the renames on each row, the Slice View reads them as `renames only`, and `--fail-on logic-changed` leaves them to the new `logic-changed:renamed`, printing on stderr the ones it did not count. `logicChangedOnlyByRenames` in `@aburi/types` is the one test the report and the gate share.
- 4008780: `diff.md` says which revision a line number is from, and can link every location. A location read in the base is marked: a removed Symbol's `` `src/a.ts:9` (base) ``, an Unknown one the head skipped and its rule and effect lines, `(base L7)`, a `-` line's `base L12` in a diff block, and the base side of a move within a file, ``from `Repo.save` (base L12) to `UserRepo.save` (L30)``; every other line number is the head's. `projectDiff` takes `sourceUrl`, called with each location's revision, file and line, and writes it as `` [`src/a.ts:9`](…) ``, which `aburi diff --source-url <template>` builds from a URL with `{commit}`, `{path}` and `{line}`, each side's commit filled in (`{commit}` is refused beside `--base`/`--head` IR files, which name none, as is a brace outside a placeholder). The action passes `<server>/<repo>/blob/{commit}/{path}#L{line}` for the repository it runs in, unless its new `source-links` input is `false`, and passes nothing to a CLI without the flag; one `diff --help` now decides both `--max-bytes` and `--source-url`, and a probe that could not run warns naming both. Under a size cap the links go first, all at once, before any section shrinks, and the note opens `**Locations are not linked**` where the report had any. A moved and changed Symbol is written in full once: under API changes or Logic changes, with a **Moved** line under its **File** line, when it lands there, and named in a row after Moved + Changed's own entries, `` · 🔧 Logic changes ``; one whose only change is its confidence is written in Moved + Changed and named under Confidence changes. The Slice View writes a member's file beside a name that does not tell it apart, `` `init.test.ts <module>` ``, in the heading and in the tree.
- 770e304: The part of a scan that follows extraction is faster, and every byte it writes is unchanged. On a 5,000-file workspace with 113 Components it takes about 2 s less. `componentPageInputs(ir)` gathers every Component's page input in one pass over the IR, and `aburi scan` renders its pages from it, where filtering the IR's Symbols and dependencies once per Component grew with the number of Components. `serializeCanonical` skips NFC for a key or string with no code unit past U+007F, which NFC leaves unchanged. `serializeCanonical` also writes each member's quoted key, line break and indent from a cache. `checkIRIntegrity` spells a record's path only for a violation that names it.
- 33d9295: Name each Slice in the Slice View after the entry point it holds or is reached from, read from what the framework plugins recorded: `POST /invoices/:id/refund` for an Express, NestJS or Next.js route, `page /invoices/[id]` for a Next.js page, `mutation refund` for a tRPC procedure, `@OnEvent invoice.paid` for a NestJS handler. A Slice reached from one through the head's call graph reads `Reached from …`; several read `2 entry points under /invoices` where their paths share a prefix, or the first and a count. A route whose method or path the IR does not hold whole (a template path with a substitution, a route chained onto another call, a Next.js intercepting route) names nothing rather than a guess, and a Slice with no named entry point keeps the `From …` heading naming the members its calls start from. Two Slices that would read the same heading add `via` and the members that tell them apart. The Slice ids and `slices[]` are unchanged.
- cf72ca1: A field made optional, a union that took one more value, or a DTO that lost a property is now a change `aburi diff` reports, where before every interface, type alias and class of fields was dropped with zero fingerprints and stayed `unchanged` whatever its members became. A language plugin may implement `describeShape`, which `@aburi/lang-typescript` does: the scan records the members of a Symbol's data shapes as `Symbol.shape` (`{ name, text }`, normalized and sorted) and hashes them into `fingerprint.shape`. A dropped data model carries them beside its three zero fingerprints, and so does a kept Symbol an interface is merged into, as `interface Invoice` beside `namespace Invoice { … }` or a class of behaviour, beside its own three. The diff compares that hash, sets `delta.shapeChanged`, and lists the members added, removed or written otherwise in `delta.shape`; the pair is `changed`, or `moved+changed` where it also moved. `diff.md` writes these under a folded `## 🧬 Type changes` after Logic changes, as `- member amount: number` / `+ member amount?: number` lines, each entry with a **Named by** line counting the head's signatures that name the type, and the **Entry points** above them. `--fail-on shape-changed` gates on them alone; they count under `changed` as well, so a gate meant for code alone writes `api-changed,logic-changed`. `aburi explain` lists a Symbol's members and their hash.
  
  A `describeShape` answer that is neither null nor a list of string `name` and `text` pairs withdraws its file with `code: "shape-malformed"`, naming the plugin and the Symbol, and `readIR` refuses a Document whose `fingerprint.shape` is not the hash of its `shape`.
  
  A base IR written before this release carries no shape, so comparing it with a new head reports every Symbol that declares a data shape as changed, each member added, and `diff.md` says so beside them. The canonical spelling of a class field written with `!` loses the space before it (`createdAt!: Date`), which reaches the rule text, and so the `logic` fingerprint, of a function that returns a class expression holding such a field: against an IR stored by an earlier release, that function reports a logic change. A `base..head` diff scans both sides with one release and is unaffected.

### Patch Changes

- Updated dependencies: `@aburi/types@0.11.0`

## 0.8.0

### Minor Changes

- 6b2682e: `diff.md` says which fingerprint moved when nothing it shows explains it. Each row now explains only the axes whose fingerprint reads what it records, and each flagged axis no row explains gets its own `- <axis> fingerprint changed; no field-level detail was recorded`. A logic row beside an API change no row records no longer hides the API one, and a decorator, visibility, return type, `async`, type parameter or name row beside a body edit no longer hides the syntax one: of those, only a parameter is in the syntax fingerprint. An effect row explains logic only where the effect targets logic reads differ, and a `calls modified` row, which says only what a call resolves to, explains nothing. A Symbol whose `kind` or `extKind` changed gets a row for each (``- kind: `function` → `class` ``, ``- extKind: `framework:react:component` → none``).
  
  Under `--max-bytes`, a section of whole Symbols too long to fit even as names is no longer omitted outright: after every other section is placed, it lists as many of its names as the room left holds, in order, under a line saying how many of how many, and ends with `- … and N more`, and the note says it was cut short. A full list below it gives way to its names-only form, as below a names-only section. A diff removing 1,200 functions now names most of them in a 65507-byte comment, where it named none.
- df8cbc5: Read the conditions and values a body decides on into its `logic` fingerprint. Three rule types join the IR's `Rule.type`: `branch`, an `if` whose consequence does not leave early, by its condition (`if (user.isAdmin) openVault(user)`); `case`, a `switch` clause by its label, `default` for the default clause; and `value`, what a declaration holds rather than computes: a constant's initializer (`export const TIMEOUT_MS = 5000`), each entry of an object a constant holds that is not a Symbol of its own, and each member of an enum. A `loop` rule now carries its header as `condition`: a `while` or `do` loop's condition, or everything between a `for` statement's parentheses (`let i = 0; i < n; i++`, `const x of xs`). So `if (user.isAdmin)` → `if (!user.isAdmin)`, `i < n` → `i <= n`, `case "admin"` → `case "guest"`, `TIMEOUT_MS = 5000` → `5` and a changed, removed or reordered enum member or object key are logic changes, where before they were syntax-only and passed `--fail-on logic-changed`. A value that holds a function, a call, a `new` or an `await` anywhere in it is no `value` rule: what a call is handed moves `syntax` alone, in a constant as in any body.
  
  The Markdown report writes the new rules as `branch: …`, `case: …`, `value: …` and `loop: … (for)`, and the folded Syntax-only section's summary now says its Symbols were `edited outside the API, rules, effects and middleware` rather than that nothing changed: an operator outside a rule, which function a call outside a rule calls, an `await` and a `break` that lets a `case` fall through still move `syntax` alone.
  
  `logicNamesNothing` reads a `value`, `loop` or `branch` rule as naming nothing, since `true`, `const item of items` or `enabled` recur across unrelated declarations, and the diff groups such a Symbol by its shape, `logicShapeFingerprint`, a new export of `@aburi/core`: its declared values left out and every other rule's text removed. So a constant whose value changed, an enum that gained a member, and a body of branches whose condition changed still pair by name when they move file, while a deleted body of branches no longer pairs with an unrelated one added elsewhere.
  
  The `logic` fingerprint moves once for every Symbol that has one of these rules, with no change to its source: 23% of the kept Symbols on the pinned `cal-com` checkout and 13% on `express`. An `aburi diff` against an IR an earlier version wrote reports them as changed; one that scans both sides with this version does not.

### Patch Changes

- Updated dependencies: `@aburi/types@0.10.0`

## 0.7.0

### Minor Changes

- f8f49e2: Name a logic change that only reorders a Symbol's effects. `SymbolDelta` gains `effectsReordered`, true when the locally detected effects both sides hold appear in a different order, each read by its target as the `logic` fingerprint reads it; propagated effects, which the fingerprint reads sorted, are left out. The `logic` fingerprint reads effects in source order, so swapping `await prisma.account.update(…)` and `await prisma.audit.create(…)` moved it while every effect paired and `delta.effects` held nothing: the report said `logic fingerprint changed; no field-level detail was recorded`, and `--fail-on logic-changed` tripped with nothing to say why. The report now writes ``- effects reordered: db.write `prisma.account.update`, db.write `prisma.audit.create` → db.write `prisma.audit.create`, db.write `prisma.account.update` `` after the effect rows. The field is optional in the schema so older diffs stay valid, and this version always writes it, `false` included.
- 0d77020: Mark the Symbols of a generated file with `inGeneratedFile: true`, and count their calls apart. A file is generated when one of the comments it opens with says so: the `@generated` tag, `this file` or `this code` said to be (auto-)generated, or a header's `Generated by …` beside `do not edit`. Such a file is scanned as before, its calls resolved and its effects propagated, but `stats.callResolution.generated` holds the census of its calls, and the census line `aburi scan` and `aburi diff` print counts the authored code and ends with the generated files' calls. `@aburi/types` exports the census's type as `CallCensus` and the authored census as `authoredCallCensus(stats)`.
  
  `aburi diff` reports the changes of generated files on one line, in a last `⚙ Generated files` section, instead of in the sections above it: each file with its changes counted by status, an `unknown` change with the skip that made it, and the count of their edges. The Summary line counts them as `· N in generated files`. A generated test file goes there too, so it leaves `🧪 Test files` and `· N in test files`. `--fail-on` still counts every change of a generated file.
  
  The integrity check now refuses a document in which the Symbols of one file disagree on `inTestFile` or on `inGeneratedFile`.

### Patch Changes

- 6e1e180: Declare `engines.node` as `>=24`, the Node.js version the documentation already requires, so a package manager can say so on an older Node instead of the package failing at run time.
- f500b3e: Record what a parameter is written with beside its type. A `Signature.inputs` entry gains `modifiers` (`public`, `private`, `protected`, `override`, `readonly`, in source order) for a constructor's parameter property and `decorators` (each as its text after `@` reads on one line, so a formatter breaking its arguments over lines changes nothing) for a decorated parameter, both omitted when there are none. The api fingerprint hashes them, a parameter's decorators sorted as a Symbol's are, so `constructor(private s: S)` turning `public s`, or `@Param("id")` turning `@Query("id")`, is an api change on the member where it used to move only its `syntax`. `aburi diff` names such an input as `modified`, comparing its decorators in any order, refuses an IR whose `modifiers` or `decorators` is not a list of strings, and the report prints the input as written: `@Inject(TOKEN) private readonly repo: Repo`.
  
  A constructor with a parameter property and a method with a decorated parameter get a new `api` fingerprint with no change to their source: 29 of the 5,580 Symbols in this repository, every one a constructor or a NestJS handler, and no `logic` or `syntax` fingerprint moves. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed plugin and is unaffected.
- Updated dependencies: `@aburi/types@0.9.0`

## 0.6.0

### Minor Changes

- ed8231e: Add `--quiet` to `aburi scan` and `aburi diff`, and `--filter` to `aburi diff`
  
  `aburi scan --quiet` prints the two census lines alone, and `aburi diff --quiet` the glyph line alone; stderr, the files written and the exit code are unchanged.
  
  `aburi diff --filter <statuses>` lists only the changes of the statuses named in `diff.md`, with a note under the Summary saying how many it left out. A Slice holding a kept change is drawn whole, and component changes, dependency changes and Not compared are listed in full, except a dependency change from test code whose caller the filter left out, which the note counts. `diff.json`, the glyph line and `--fail-on` still read every change, and when a tripped `--fail-on` clause counted changes the filter leaves out, stderr says how many and of which statuses. An empty value, an empty segment or a word that is no status exits 2. `runDiff` takes the filter as that string or as a list of statuses.
  
  `projectDiff` takes the filter as its `statuses` option, and `@aburi/types` exports every `SymbolChange` status as the frozen `SYMBOL_CHANGE_STATUSES`, with its type `SymbolChangeStatus` and the guard `isSymbolChangeStatus`.
- f74ae9d: An effect plugin can now decline a call it recognises but cannot classify: `classify()` may return `{ declined: reason }` (`EffectDecline`) instead of `null`. A declined call that no later plugin classifies stays in `calls[]`, and the IR names it in the new `stats.declinedCalls` — plugin, owning Symbol, target, line and reason — so a call left unclassified on purpose can be told from one no plugin recognised. An empty or non-string reason, or an answer carrying both `effectId` and `declined`, fails the run with `scan-plugin-misconfigured`, and the integrity check refuses a `stats.declinedCalls` entry whose call its Symbol does not carry.
  
  `@aburi/effects-trpc` declines the `query` terminal in a file that imports `@trpc/server` (`effects-plugin:trpc:server-file-query`), `@aburi/effects-prisma` declines `$queryRaw`, `$executeRaw` and the other raw-query methods (`effects-plugin:prisma:raw-query`), and `@aburi/effects-drizzle` declines `.execute(statement)` on a Drizzle client (`effects-plugin:drizzle:raw-sql`). `aburi explain` lists a Symbol's declines under `## Declined effects`.
- a61aa54: The diff report says when an owner was paired on its members. A `moved` or `moved+changed` entry carrying `throughMembers` ends its route ``(`name-signature` through 2 members)``, `1 member` for one, on its **Moved** line and on its folded row, which stays apart from the row its members moved along.

### Patch Changes

- 2b3bab3: Keep a backslash in front of a pipe as written inside a table's code spans, and a value of spaces alone whole in a code span
  
  A call target or a component root holding `\|` showed up in the `aburi explain` call-resolution table and the `workspace.md` Components table with one backslash too many: the cell doubled the backslash run in front of a pipe, as if GFM paired backslashes there, and GFM takes exactly one off every `\|` in a row, code spans included. `tableCell` now gives every pipe exactly one backslash, so a code span holds the value byte for byte and the text around it reads as it does outside a table. It finds a cell's code spans as CommonMark does, to write a line ending inside one as the space CommonMark reads it as rather than `<br>`, and it drops a backslash in front of a line ending, which made the cell show a literal `<br>`: the break is what that backslash asked for.
  
  `inlineCode` no longer pads a value made of spaces alone, which CommonMark keeps whole, so `" "` renders as one space rather than three.
- Updated dependencies: `@aburi/types@0.8.0`

## 0.5.1

### Patch Changes

- 7c14949: `@aburi/types` exports `lastSegment`, the last segment of a qualified Symbol name that the api fingerprint hashes (`InvoiceService.createInvoice` → `createInvoice`, `C::Inner.g` → `g`). The core's `lastQnameSegment`, the diff's name matchers and the Markdown report's name-row check each carried their own copy of it; they now read this one, so the report cannot call a name change explained while the fingerprint disagrees. No fingerprint, pairing or report line moves.
  
  `@aburi/diff` no longer exports `lastSegment`. Import it from `@aburi/types`, which answers the same for every qualified name a language plugin writes and gives `""` for an empty one, as the diff's copy did.
- Updated dependencies: `@aburi/types@0.7.0`

## 0.5.0

### Minor Changes

- b2155c1: A changed Symbol's delta says which export names it gained and lost. `SymbolDelta` gains `exportedAs`, an `ArrayDelta` of the names the module exports the Symbol under compared as a set, the Symbol's own name included: `export { handler as GET }` becoming `export { handler as GET, handler as DELETE }` gives `added: ["DELETE"]`, and `export default function Page` becoming `export function Page` gives `added: ["Page"], removed: ["default"]`. `aburi diff` writes it for every changed and moved+changed entry, empty included, so a reader can tell a diff with nothing to report from one written before the field existed. The Markdown report renders it after the decorator rows as `- export name added: …` and `- export name removed: …`, and those rows explain the API flag, so the "no field-level detail was recorded" note no longer follows an API change that only the export names made.
- b7a7148: Removes `inlineCodePath` and `inlineCodeValue`, the deprecated aliases of `inlineCode`; call `inlineCode` instead.

  The Slice View note about unresolved calls and two refusal messages no longer cite design-doc sections. A Slice with no members is now refused instead of being left out of the Slice View without a word, and both of the Slice View's refusals throw `ProjectionInvariantError`, naming the field and the Slice, like the projection's other invariant violations.

- b4e6a5f: `diff.md` leaves the `<sub>api=… logic=… syntax=…</sub>` line out of Added, Removed and Unknown entries, which have one side and so nothing to compare the hashes with; the component pages keep it. `renderSymbolBlock` takes `{ fingerprint: false }` to render a block without it.
- 635be83: Report a registration's middleware as logic, by name

  Removing a middleware from an Express route (`router.get("/users", requireAdmin, h)` → `router.get("/users", h)`) was reported as a syntax-only change: the middleware is an argument, which is neither a rule nor an effect, so the only fingerprint it moved was `syntax`, and a route that lost its authorization check read in the report like a reformat. `--fail-on logic-changed` could not stop it.

  - **IR.** A Symbol carries an optional `middleware`: what a framework registration runs before its handler, by name, in order. It is omitted when the Symbol names none, never `[]`, so every other Symbol is written as before.
  - **Plugins.** `SymbolClassification` takes an optional `middleware`. The scan writes each name in Unicode NFC with every run of whitespace collapsed to one space and the ends trimmed, drops a name left empty, and keeps none on a dropped Symbol. The fingerprint and the delta below read the names as the IR holds them, so the two agree on what counts as one name.
  - **Fingerprint.** The `logic` fingerprint reads `middleware` when it is present, in order, so adding, removing, reordering or renaming one is a logic change. A Symbol without it hashes to the value it had. Middleware is not evidence that two Symbols are one: `logicNamesNothing` does not count it, so a route deleted and an unrelated one added behind the same guard are reported as removed and added rather than paired as a move.
  - **Diff.** A changed Symbol's delta carries `middleware: { added, removed, reordered }` when either side names any, the lists compared as multisets of names, and the report writes ``- middleware removed: `requireAdmin` `` (and `added`, and `reordered: before → after`) under Logic changes. The component page and `aburi explain` show a **Middleware** line.
  - **`@aburi/framework-express`** names a route's middleware as every handler argument but the last, and a `use`'s as every argument after the path, through arrays, spreads of arrays and every registration of a chain. An `all` with a later method in its chain (`app.route("/users").all(requireUser).get(listUsers)`) names every argument it takes, and a `use` path is skipped in every form Express reads as one: a string, a template, a regex, or an array of them. Names are read off the syntax tree, so line breaks, comments and quote style do not reach them: `requireAdmin`, `auth.required`, `requireRole("admin")` however the string is quoted, `rateLimit(…)` for an argument that is not a name or a literal, `...guards`, and `<computed>` for anything no name spells. An inline function is left out, its body being the registration's own.
  - **`@aburi/core`** exports the string-literal readers the TypeScript plugin used (`readStaticString`, `decodeStringLiteral`, `decodeStringLiteralOrRaw`, `decodeEscapeSequence`), so a framework plugin reads a literal's value the same way.

  **Logic values change once** for a route or `use` registration with a path that names middleware: an IR scanned before this release, compared with one scanned after, reports each as a logic change. Rescan the base rather than comparing against a stored IR; `aburi diff <base>..<head>` scans both sides and is unaffected.

- 659f00c: The diff report names the Symbol a removal duplicated. A `removed` entry whose `duplicateOf` names a head Symbol carries ``**Duplicate of**: `<id>`, which holds the same body`` under its **File** line, its names-only row ends ``(duplicate of `<id>`)``, and the Summary line reads `-N removed (M duplicates)` when `summary.removedDuplicates` is non-zero, `(1 duplicate)` for one. The glyph line `projectDiffSummaryLine` writes is unchanged.

  `FailOnStatus` and `FAIL_ON_STATUSES` gain `removed:duplicate`, so an exhaustive `switch` over `FailOnStatus` needs the case. `evaluateFailOn` reads `removed` as the removals that are not duplicates, as the CLI's gate does, so a `removed` threshold no longer counts every removal. It throws on a summary whose `removedDuplicates` exceeds `removed` rather than gate on a negative count.

- 7494e52: A workflow that matches the first line of `diff.md` verbatim needs backticks around a branch or tag name: the title now reads `` # Aburi diff: `main`..`feat/_wip_` ``. A ref that is a commit SHA, 7 to 40 lowercase hex digits, stays bare and keeps GitHub's commit link, so the title of a comment the GitHub Action posts from the two SHAs it resolves reads as before.

  A value the report quotes from the IR, the diff or the config is now in a code span wherever a row names it, so Markdown inside it is shown rather than rendered. Seven places wrote it bare. The thrown types after a signature, `throws ApiError<NotFound>`, lost `<NotFound>` to GitHub's sanitizer. The direct sources of a propagated effect, `[propagated from ts:src/__generated__/client.ts#save]`, rendered `generated` in bold and named a different path. A Component's `name` on its page could start a heading with a newline, or fold the rest of the page away with a `<details>`. A component-level dependency endpoint on the component page and in the `workspace.md` edge list, and the generator's name and version and the generation time in the `workspace.md` header, are free text the schema holds to no grammar. A drop reason on the component page, in Dropped changes and in `aburi explain` turned a `frameworkHints` glob such as `class *Payload*` into italics, and, on GitHub, a decorator hint's `@AcmeDto` into a mention. And a branch in the `diff.md` title, `main..feat/_wip_`, rendered `wip` in italics. These now read ``throws `ApiError<NotFound>` ``, ``[propagated from `ts:src/__generated__/client.ts#save`]``, ``**Name**: `Payments <beta>` ``, ``- `billing` → `pricing` (via `import`)``, ``**Generated**: `@aburi/core` `1.0.0` at `2026-06-21T15:30:00Z` ``, ``— `pure DTO` `` and the title above. A line break inside one of these values shows as a space, as in every other span, so `aburi explain` no longer keeps the line breaks of a multi-line drop reason. The exported `signatureLine`, `effectRow` and `renderSymbolBlock` return the new form.

  A Component `name` holding a lone carriage return, then a fence line, could close the mermaid block in `workspace.md` and write the rest of the name as Markdown. Every line ending in a node label is now `<br/>`, as a newline already was.

- 6068bca: `aburi scan` now removes what an earlier run left in the output directory and this run does not write. A Component renamed or removed since loses its `components/<id>.md`; the old page used to stay beside the current ones, so anything reading `components/*.md` read a Component the IR no longer held. `--format json` (or `--no-md`) removes `workspace.md` and the component pages, and `--format md` (or `--no-json`) removes `aburi.ir.json`, which `aburi explain --no-rescan` used to answer from, finding a Symbol under the name it had before a rename. `aburi.ir.json` and `workspace.md` are recognised by name alone, so a file of your own under either name goes too. In `components/` only Aburi's pages go: a page is a file named after a Component id whose first line is its `# Component: <id>` heading, so a README, notes or a subdirectory there stays.

  Every removal comes after the run's last write, so a scan that stops before it has written everything removes nothing, and a `--format md` run that cannot write `workspace.md` keeps the earlier `aburi.ir.json`. A removal that fails ends the run with the files before it already removed; the next scan that completes removes the rest. A path that cannot be removed, a `components/` that cannot be listed and a page whose first line cannot be read are refused like a path that cannot be written, and the message names the step: `aburi scan could not list the components directory at …`, `could not read the Markdown for component "beta" at …`. A directory standing where an earlier run's file would be is described that way, by `aburi diff` too, rather than as one standing where the file would go. Only `aburi scan` removes anything: the scan `aburi explain` runs when it finds no IR, and `runScan` called with another `command`, remove nothing. `--log-level info` prints an `info: Removed <artefact> at <path>` line for each file removed, the discovered-vocabulary record a strict scan removes included.

  `@aburi/markdown-projection` exports `componentHeading`, the line a component page opens with.

  The IR and the pages are unchanged, so an IR scanned before this release, compared with one scanned after, reports nothing it did not before.

- b4e6a5f: The Slice View draws each Slice as the calls that join it, says in words what happened to each member, and marks only the unresolved calls that could have joined two Slices.

  A Slice was a heading made of its id, ``### `slice:ts:src/ctl.ts#Ctl.route` (3 members)``, over its members in id order, three lines each, with a `---` after it. It now reads from where its calls start, each member on one row with its callees indented under it in the order it calls them:

  ```md
  ### From `Ctl.route` (3 symbols)

  Files: `src/ctl.ts`, `src/repo.ts`, `src/svc.ts`

  - `Ctl.route` — logic changed · `ctl.ts:42`
    - `Svc.op` — logic changed · `svc.ts:88`
      - `Repo.save` — new method with db.write · `repo.ts:15`
  ```

  A tree starts at each member no other member calls, and at each ring of members calling one another that nothing outside the ring calls. The `Files` line gives each path once, and a row writes a file by the fewest trailing segments that tell it apart from the others in the Slice. A member reached a second time reads _(see above)_, a chain deeper than five levels carries on from a `*(continued)*` row, and a call only the base made, which still joined the Slice, reads _(call removed)_ after the calls the head makes.

  A member's wording reads `API and logic changed`, `syntax only` or `moved: <route>; logic changed` where it listed `delta.apiChanged, delta.logicChanged, delta.syntaxChanged`, and an added or removed member names its kind and its effects, `new method with db.write`, where it read `new symbol`. A member whose dropped flag flipped reads `now dropped` or `no longer dropped`. The status in italics is gone, since the wording says it.

  The ⚠ marker counted every call with `resolved: null`, so a call to `join`, `push` or a library function marked the member: on Aburi's own pull requests three members in four carried one, and of the 2,719 calls counted, 76 named a changed symbol at all. A member is now marked only for an unresolved call, in either revision, that could be a call to a member of another Slice: one ending in that member's name and written the way it is called. A bare call can reach a plain function; `this.save()` and `super.save()` a method, from a method; `this.db.query()` any method; and a call through any other receiver a method whose class shares a word with the receiver, as `getRepo` does with `UserRepo` and `e` or `user` does not with `Repo`. The marker names the target, ``⚠ unresolved call to `getRepo.save` ``, where it gave a count, and the note under the heading counts those calls and says the Slices they connect may belong together.

  The Standalone changes fold writes each singleton on one row, ``- `formatMoney` — syntax only · `src/util.ts:3` ``, where it wrote the singleton's Slice id beside the name, and its summary reads `1 symbol with no resolved call to or from another symbol in this view` where it read `1 singleton slices (no in-Node call-graph neighbours)`.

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

- b4e6a5f: A changed Symbol's `component`, `visibility`, `signature.async`, `signature.generator` and `signature.typeParameters` rows in `diff.md` now give the value before and after, ``- visibility: `internal` → `public` ``, ``- component: `framework-express` → `core` ``, ``- signature.typeParameters: none → `<N extends SyntaxNode>` ``, `- signature.async: false → true`, where they read `changed` or `toggled` and left the reader to open both revisions to learn what moved. A Symbol outside every Component, a signature without type parameters, and the `async` or `generator` of a side that has no signature at all, read `none`: a `const` that became an `async function` reads `- signature.async: none → true`, not `false → true`. The values come from each entry's `before` and `after`, so a `diff.json` written by an earlier version renders the new rows too.
- b4e6a5f: Dependency changes in `diff.md` name a Symbol end by its name and file, ``- `exitsFrom` → `scopeInside` in `src/walk-body.ts` (via `call`)``, where they wrote both Symbol ids in full and, for an edge inside one file, the path twice.
- b4e6a5f: The folded sections say what they count, in the singular for one (`1 moved (no semantic change)`, `1 entry`, `3 symbols (implementation refactor only, no semantic change)`), and the Moved list writes the Symbols that moved between the same two files under their own names on one row.
- b4e6a5f: A Symbol block's **Calls** list writes a target called from several lines on one row, ``- `logger.warn` (L12, L30, L44)``, where it wrote a row per call. `aburi explain` groups its **Calls** list the same way; its **Call resolution** table still gives each call a row.
- 3499bce: The component diagram in `workspace.md` now writes every mermaid node id with a `c_` prefix, in node declarations and edges alike (`billing-api` → `c_billing_api`). Ids were written bare, and mermaid's flowchart grammar reads several valid component ids as keywords: a workspace package named `graph`, `flowchart`, `subgraph`, `end`, `style`, `class` or `interpolate`, or `click`, `call` or `href` at either end of an edge, made GitHub show a parse error in place of the whole diagram, and `click` at the start of an edge (`click --> api`) parsed as a click statement that dropped the edge. Component detection takes the id from `package.json#name`, or from the directory name when the manifest has none, so no configuration was needed to hit it.

  The `Fallback list:` now follows every diagram, and the note that replaces a diagram past 100 nodes, also when the IR holds no Component edge, where it reads `_No Component edges recorded._`. It was emitted only when there was an edge, so a diagram that failed to render left no text form, and the note's "See list below." pointed at nothing. `aburi scan` writes Symbol edges only, so every scanned `workspace.md` with a component gains that list and sentence. A workspace with no component and no Component edge reads `_No Component edges recorded._` where it read `_No inter-component dependencies._`.

  This change touches `workspace.md` alone: nothing in the IR, its fingerprints, the component pages or `diff.md` depends on the diagram's node ids or its list. A `workspace.md` kept under version control shows every node and edge line of its diagram changed once.

- 18d4a87: A modified rule, effect, call, decorator or input in `diff.md` now shows what changed about it. A loop row names its kind, and under `rules modified` the kind it had, ``loop (`for` → `while`) (L3)``, where it read `loop (L3)` whatever the kind. An effect row carries its plugin and confidence badge in every bucket, as on the component page, and a modified one shows each differing field's base value beside the new one, ``db.write: `prisma.user.create` (L5) [effects-prisma] ⚠ medium (was high)``, where it read the same as the effect nobody touched. A rewritten guard, switch, match, throw or return gives its old payload before the new one; a modified call names what it resolved to before and after, ``resolved: `ts:src/hooks.ts#useInvoices` → none``; a modified decorator prints its written form on both sides, arguments included, where it printed only its name and receiver; and a modified input gives its old spelling. The base value is the one the diff paired the element with, found by setting aside the base elements that were removed or that an unchanged element equals. Where several elements of one kind were edited at once and their base values differ, that field shows the new value alone.

  Nothing in the IR or `diff.json` changes. The base values are read from each entry's `before` and `after`, so a `diff.json` written by an earlier version renders the new rows too. A propagated effect with no direct sources, which the schema does not allow, now writes no delta row, as an effect with no line does, where it failed the whole report.

- 36fd72f: A parameter's optional marker, default and rest marker now reach the `api` fingerprint. Each `Signature.inputs` entry can carry two new optional fields, written only when true: `optional` for a parameter written `a?: T` or with a default, and `rest` for `...ids: T[]`. The api fingerprint hashes them beside `type`, which stays the annotation alone; a rest parameter's `name` is now the bare binding (`ids` rather than `...ids`). Making an optional parameter required, dropping a default, or turning `T[]` into `...T[]` used to leave every fingerprint identical, so `aburi diff` reported no change and `--fail-on api-changed` passed. The diff now reports an api change and names the parameter under `signature.inputs modified`. The Markdown output prints the markers where TypeScript writes them (`a?: string`, `...ids: string[]`, and `limit?` for a default), and an untyped parameter as its name alone rather than `x: `. A parameter whose name a recovered parse left missing, such as `f(?: string)`, is named by the text the source wrote rather than by an empty string.

  Functions with an optional, defaulted or rest parameter get a new `api` value once. A parameter with neither carries no new key, so its hash is byte-identical. Scanning this repository, 191 of its 2,714 kept Symbols moved `api`, and none moved `logic`, `syntax`, `calls[].resolved` or `dependencies[]`. Those can move in one narrow case: a function calls, by its bare name, a Symbol that one of its own rest parameters also names, as in `function run(...save) { save() }` with a `save` declared in or imported into the module. The bare name now shadows that Symbol, as any other parameter's name does, so the call no longer resolves to it. The edge and the effects it carried leave the function, and because `logic` is computed after effect propagation, callers that inherited those effects move `logic` too. An IR scanned before this release, compared with one scanned after, reports the affected Symbols as changed; rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides and is unaffected.

- 3b60893: A Symbol paired across a change of name now shows its old name. Every delta body of a pair whose name changed opens with a `name` row; a move between files gives each path with its name in the Moved + Changed entry, the folded Moved list and a Slice member's follow-up line; and the pair's names-only rows say where it came from, `(from <old name> in <path>)` or `(from <old name> at L<line>)`, in API changes, Logic changes and Confidence changes as well as Moved + Changed, so the old name stays in the report whichever of those sections `--max-bytes` keeps. A change of the name's last segment explains the API flag, so the "no field-level detail" row no longer follows it.
- 1739845: `projectDiff` with `maxBytes` (and `aburi diff --max-bytes`) now counts the size-cap note when choosing between a section's full and names-only forms. A section with one or two thin entries stays whole where that makes the report no larger, also below a names-only section, where it used to be named only in a longer report or omitted although it fit. A section is no longer left out while the finished report has room for it.
- b4e6a5f: A signature with no outputs prints nothing after its inputs, `(x: number)`, where it printed `(x: number) → void`: an empty `outputs` means no return type was written or inferred, not `void`.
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

## 0.4.0

### Minor Changes

- ffb08d4: A decorator whose receiver changed is reported as modified

  `@nest.Post("/x")` → `@tsed.Post("/x")` reported the decorator list as unchanged while the
  api fingerprint moved, because `decoratorsEqual` compared only the name and arguments. It
  compares `qualifier` now, and the Markdown names a modified decorator with its receiver
  (`@tsed.Post`). Two Documents written before `qualifier` existed report nothing new; a base
  stored by such a producer and passed with `--base` against a newer head reports each qualified
  decorator as modified, once.

- 9c1f498: Keep a value inside the Markdown construct that was meant to contain it

  Three places where a value out of the IR escaped its construct, none of them needing an unusual
  input to do it.

  A rule payload over 80 characters renders as a fenced block, and `ruleRow` embedded that block in
  the middle of `- guard: … (L5)`. A fence at column 0 ends the list item it sits in, so the `(L5)`
  became a paragraph of its own and the rules below it restarted as a second list. Such a payload
  now takes a second row shape — `- guard (L3):` with the fence indented two spaces into the item —
  because the line tag has to move for the block to be last. Boolean guards above the threshold are
  routine; ir-schema.md §8.2 truncates a payload only past 120 characters.

  Every code span was written as `` `${value}` ``, which a value containing a backtick closes early:
  `` guard: `key === `x-${plugin}:write` `` left its interior in the row as Markdown, and template
  literals are everyday TypeScript. `inlineCode` is now the single way this package opens a span. It
  takes one more backtick than the longest run inside the value, pads a space at each end when the
  value itself opens or closes with a backtick or a space — which separates the value from the
  delimiter run, and is safe because CommonMark strips one space from each end again when the
  content both begins and ends with one — and collapses newline runs to a space because a span is
  one row. Every call site routes through it, and `codeFragment`'s block fence widens the same way,
  so a source that contains a fence no longer closes the block early.

  Table cells interpolated values whose schemas permit `|`: component roots in the workspace
  Components table, and call targets and candidate ids in `aburi explain --debug-resolution`. GFM
  splits cells before it parses inlines, so one pipe in a path shifted every column after it, code
  span or not. `tableCell` escapes `|` as `\|` — doubling any backslash run in front of it, which
  would otherwise pair with the escape and hand the pipe back to the row scanner — and maps newlines
  to `<br>`. Cells now reach a row only through `tableRow` / `tableHeader`, which escape every one
  of them and keep the delimiter row as wide as the header.

  **What changes in the output.** For a rule payload over 80 characters or holding a newline, the
  row takes the fenced shape above. For any value that contains a backtick, the span around it is
  wider; for one that opens or closes with a backtick or a space, it gains padding; for one holding
  a newline, the newline is now a space rather than a broken row. For a table cell holding a pipe or
  a backslash before one, the cell is escaped. A value that is present but empty renders as
  `(empty)` where the row it belongs to previously showed two literal backticks — or, in the diff's
  `signature.throws added` family, vanished entirely along with its row. Anything else renders byte
  for byte as before.

  **API.** `inlineCode`, `fencedBlock`, `tableCell`, `tableRow`, `tableHeader`, `fitsInline` and
  `EMPTY_VALUE` are exported. `codeFragment` takes an `indent` so the block it returns can sit
  inside a list item. `ruleRow` returns the lines of the row (`string[]`) rather than one string,
  because a fenced payload occupies four of them and every caller joins its array with newlines.
  `inlineCodeValue` and `inlineCodePath` are deprecated aliases of `inlineCode`, removed in 1.0.0.
  Minor rather than patch: new exports, one changed signature, and a user-visible change to the
  rule row shape, with nothing removed.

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

- f9f9d76: A folded summary counts the entries it folds, not the lines it renders

  The Dropped changes fold prefixes each direction group with a heading and separates the groups
  with a blank line, and those rows were counted as entries. Moved and Syntax-only render one row
  per entry, so their output does not change.

- c39bfa8: Show a move within one file by its names and lines, not the same path twice

  The diff counts any change of id in a matched pair as a move, so a rename or a new owner inside
  one file is a move whose two paths are equal. `diff.md` printed it as `` `src/output-file.ts` → `src/output-file.ts` ``,
  which read as a rendering bug and hid the one thing a reader needed: the name the Symbol had
  before. It now reads ``within `src/output-file.ts`: `isADirectory` (L40) → `outputIsADirectory` (L60)``
  in the Moved + Changed entry and the folded Moved list, which no longer opens with the head name
  the route already gives. A names-only row ends ``(from `isADirectory` at L40)``.

  A `moved+changed` Slice member's follow-up line now opens with its route, in either form, before
  the delta axes it already listed: ``↳ moved: `src/old.ts` → `src/new.ts`; delta.logicChanged``.
  It used to list the axes alone, so a member that had moved did not say so. A move between files
  is otherwise unchanged.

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

- 05ced63: A Symbol block's `**Effects**:`, `**Calls**:` and fingerprint lines no longer render inside the bullet above them

  The block wrote each section label straight after the previous list, so CommonMark read it as a
  continuation of the last bullet: `**Effects**:` showed up attached to the last rule. After a
  fenced rule the same label did end the list, so where it landed depended on the length of a
  condition. A blank line now follows each list section that something comes after, as §5.2 of the
  design doc already showed. Every `components/<id>.md` changes by those blank lines.

- 57c1d54: Report an effect as modified when its propagation flag or direct provenance changes, and render
  propagated effect deltas with their direct sources when the containing Symbol is already routed to
  an API or logic section. Provenance-only changes remain available in `diff.json`; fingerprint-based
  Markdown section routing is unchanged.
- Updated dependencies [aedc9fd]
- Updated dependencies [5a9ebda]
- Updated dependencies [0f168b1]
- Updated dependencies [c28f20c]
- Updated dependencies [664e993]
- Updated dependencies [41a75a0]
- Updated dependencies [09fc3b3]
- Updated dependencies [3dd0dd0]
  - @aburi/types@0.5.0

## 0.3.1

### Patch Changes

- 1364ca1: A component that is renamed, given a language, or given a description is a component that changed

  `diffComponents` decided a Component had changed by asking the three questions its `delta`
  answers — roots, publicApi, frameworks. A Component carries three more fields. Rename one, add a
  language to it, write it a description, and the diff said `componentsChanged: 0` with an empty
  `changed[]`: not a quiet entry a reader could miss, but no entry at all, so the Markdown layer
  did not even have the before/after pair it would have rendered from.

  Two questions had been answered with one list. Whether a Component is `changed` is now decided
  over the whole record — every field the document carries, compared canonically, so a field added
  to `v1` later counts without this decision being revisited. Which fields the `delta` summarises
  is unchanged: the same three booleans, naming the axes a reviewer scans for architectural
  movement. A `changed[]` entry whose three booleans are all `false` is the well-formed shape of
  "something else about this component moved", and it needs no schema change, because `before` and
  `after` were always there.

  Two spellings of "no value" are reduced to one before the comparison, scoped to the fields that
  license it rather than to a class: a `description` that is `null` compares equal to an absent key
  (Class A, where `ir-schema.md` §1.1 requires a reader to treat the two alike), and a `publicApi`
  or `frameworks` that is `[]` compares equal to an absent key (those two fields' own writer rule
  is "omitted when empty"). Class B does not say that in general — §1.1 is explicit that "absent"
  and "empty" are different facts there — so a future Class B field whose presence is itself
  information has to be added deliberately. Key order and Unicode form do not make a change either:
  the comparison is the canonical serializer the fingerprints are built on, not a second answer to
  the same question. A Component it cannot compare — only a hand-assembled one reaches that —
  raises `DiffError("ir-shape-invalid")` naming the component and the side, rather than a
  `CoreError` leaving the package by a different door on a different exit code. Two things widen
  with it: the serializer now sees every matched pair rather than only the components that reach
  `changed[]`, and a `--format md` run no longer skips it.

  The 🧱 Component changes section reads the fields it lists off `before` / `after` rather than off
  `delta`, which is the same conflation on the reviewer-facing side. Those all-`false` entries
  exist for the first time with this fix, and a renderer reading only the booleans would draw one
  as a row whose colon is followed by nothing — so both halves had to move together. A rename and a
  description carry their before → after inline, since for a scalar that is the whole change; the
  list-valued fields name themselves as they always have.

  Both scalars are free-form text out of the config file and the row reaches a pull request comment
  body, so they now render through a code span no value can break out of: newlines collapse to a
  space, and the fence widens past the longest backtick run inside the value. An absent description
  reads `none` and a present but empty one reads `(empty)`, which are different answers from the
  config author. A component whose only difference is in a field this version of the projection has
  no rendering for is named on its own rather than dropped.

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

### Patch Changes

- 39ef5b9: Render the `modified` bucket of every `SymbolDelta` array

  `ArrayDelta` has three buckets and `@aburi/diff` fills all three — `differentiate` routes
  an element whose identity key matched but whose content changed into `modified` — while
  the projection read it in exactly one place, for decorators. Everything else was dropped:

  - a rewritten guard condition (`rules.modified`),
  - an effect whose confidence was downgraded (`effects.modified`),
  - a call that stopped resolving (`calls.modified`),
  - and, because `signature.inputs` keys on `${index}:${name}`, every parameter whose type
    changed — the most common breaking API change in TypeScript.

  Those symbols rendered as a heading and a file link with no body, so the CI gate fired on
  a change whose explanation was blank.

  `signature.outputs` and `throws` gain the same treatment, though `diffStringList` and
  `diffStringSet` never populate those buckets — they are rendered so a document from another
  producer is not silently truncated, not to close a live gap.

  `signature.inputs` added / removed now name the parameter and its type instead of reporting
  a count, and a delta that renders nothing while claiming a change says so in one line
  rather than leaving the section empty. That covers `syntaxChanged` as well, because
  moved+changed entries render regardless of which flag is set and a syntax-only move is the
  case least likely to carry field-level detail.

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

- 57064a8: Emit diff.md section headings in English only (`## ⚠ API changes`, `## 🔧 Logic
changes`, `## 💧 Dropped changes`, `## 🎨 Syntax-only changes`) and use
  `N entries` in fold-out summaries. Previously these four headings mixed
  Japanese words; headings are stable identifiers CI and reviewers may match on,
  so this is a breaking change for anyone grepping the old strings.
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

- 7a6cfeb: Add the deterministic Markdown projection engine — `@aburi/markdown-projection` — that turns any `aburi.ir.v1` document (and, optionally, an `aburi.diff.v1` output) into human + AI-readable Markdown views, following `docs/design/markdown-projection.md` end to end.

  ### Projections
  - **`projectWorkspace(ir)`** (§4 — `workspace.md`) — Managers / Languages / Symbol counts header, Components table (with per-component symbol counts), `graph LR` mermaid dependency diagram with an always-attached text fallback and a `MERMAID_NODE_LIMIT` (100) auto-fallback for oversized graphs, and the top-`EFFECT_SURFACE_TOP_N` (10) effect surface table sorted by count.
  - **`projectComponent({component, symbols, dependencies})`** (§5 — `components/<id>.md`) — Component header (Roots / Languages / Frameworks / Symbols counts), Public API list, Dependencies list, `## Symbols` grouped by file with §3.2 ordering (`startLine` primary, `id` tiebreaker), and a `## Dropped` `<details>` fold-out (§3.6). §5.3 section-omit rules are applied: empty `decorators` / `signature: null` / empty `rules|effects|calls` skip the row, zero fingerprints skip the `<sub>` line.
  - **`projectSymbolExplain(symbol)`** (§7 — `aburi explain`) — Stand-alone Symbol view with dedicated `## Boundary` / `## Decorators` / `## Signature` / `## Rules` / `## Effects` / `## Calls` / `## Derived by` / `## Fingerprint` sections. Dropped Symbols fall back to a 3-line summary (name + drop reason + IR-contract note).
  - **`projectDiff(diff)`** (§6 — `diff.md`) — Ten sections in importance order: `## ⚠ API changes` / `## 🔧 Logic changes` / `## ➕ Added` / `## ➖ Removed` / `## 🔀 Moved + Changed` / `## 🔀 Moved` (fold-out) / `## 🧱 Component changes` / `## 🔗 Dependency changes` / `## 💧 Dropped changes` (fold-out) / `## 🎨 Syntax-only changes` (fold-out). Changed entries are routed by delta priority (`apiChanged` > `logicChanged` > `syntaxChanged`) into exactly one of the top three sections; `moved+changed` entries are surfaced both under `Moved + Changed` and their delta-priority section by design (§6.2), so a reviewer can see the move context and the impact simultaneously. Empty sections are dropped entirely so PR comments stay tight.
  - **`projectDiffSummaryLine(diff)`** (§6.3) — Compact `+A -R ~C ↔M ⤴MC` string for CLI stdout.

  ### Confidence badges & shared formatters
  - `confidenceBadge` (§3.5) — `high` → no badge, `medium` / `low` → `⚠ <level>`.
  - `signatureLine`, `ruleRow` (§5.6 seven RuleType shapes), `effectRow` (§5.7), `callRow` (§5.8), `fingerprintLine` (§5.9), `decoratorRows` (§5.4), `codeFragment` (§3.4 inline vs. fenced) — pure text primitives reusable across projections.

  ### Sanitisation (§8)
  - `sanitizeSymbolId(id)` — `:` / `/` / `#` / `.` → `-`, consecutive dashes collapse, leading/trailing dashes trim.
  - `collisionSuffix(id)` — deterministic `SHA-256(UTF-8(id))` first 3 bytes as 6-char hex.
  - `withCollisionSuffix(id)` — always-append form.
  - `assignSymbolFilenames(ids)` — batch resolver: keeps base names on unique inputs, appends `-<hash>` to both sides of a collision.

  ### `--fail-on` formatter
  - `FailOnClause` — discriminated union `{kind: "bare"} | {kind: "threshold", comparator, count}` so a threshold clause cannot be constructed with only half its shape. Sub-directions `dropped-toggled:to-dropped` / `dropped-toggled:to-kept` are supported.
  - `formatFailOnClause` → argument-form string (`changed:>10`).
  - `formatFailOnTriggered(clause, observed)` → stable CI-log phrasing.
  - `evaluateFailOn(clause, summary, breakdown?)` → `{triggered, observed}` with strict `>` / `>=` / `==` / `<=` semantics.

  ### Tests

  37 tests across `test/{mp-properties, sanitize, fail-on}.test.ts` cover MP1..MP12 verifiables, sanitisation + collision (MP9), and every `--fail-on` comparator / bare-status combination.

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
