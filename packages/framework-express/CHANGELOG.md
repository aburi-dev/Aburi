# @aburi/framework-express

## 0.9.0

### Minor Changes

- c166827: The options of a middleware are part of its name, so changing one is a logic change. `cors({ origin: "https://app.example.com", credentials: true })` was `cors(…)`, and rewriting its `origin` to `"*"` or a rate limit from 5 to 5000 was listed under Other code changes, where `--fail-on logic-changed` does not look. The name now holds what the middleware is handed: `cors({ credentials: true, origin: "*" })`. It is composed from the syntax tree, with an object's members in key order and strings in double quotes, so a formatter, a comment or two keys swapped change nothing. A function among the options is `…`, since its body is read as code of the route. The report cuts a name past 200 characters around the option that changed.
  
  A route handler, page, data function or server action in Next.js, a route module's export in React Router, a `load`, handler, action or hook in SvelteKit, and a Nitro route name the functions of your own they are wrapped in, each with its options: `export const POST = withAuth(async (req) => { … }, { role: "admin" })` lists `withAuth(…, { role: "admin" })` as its middleware. Handing the wrapper another role is a logic change, where it was a change of syntax. In Next.js, React Router and SvelteKit a function handed to a wrapper by name (`withAuth(listUsers)`) is called by the symbol too, so its effects reach the route.
  
  `@aburi/core` exports `wrappingOf` and `wrappingOfDeclared`, which give a framework plugin the names of such wrappers and the calls that go with them, and `wrapperName`, `curriedArguments`, `heldValue` and `canonicalNumber`, which read one call, one binding and one number.
  
  The stored `logic` fingerprint of a symbol with such middleware moves, so a diff against an IR an earlier release wrote reports those symbols as changed once.

### Patch Changes

- Updated dependencies: `@aburi/core@0.13.0`, `@aburi/types@0.13.0`

## 0.8.0

### Minor Changes

- d165e36: An Express `use` is a mount wherever it mounts a Router. Only `use(path, x)` with a literal path and exactly two arguments was one, so `app.use("/admin", requireAuth, adminRouter)`, `app.use(["/v1", "/v2"], api)`, `app.use(API_PREFIX, api)` and `app.use(api)` were `framework:express:middleware`, and putting a guard ahead of a router changed what the registration was. A Router the module binds, or a factory's call, now makes the `use` a mount wherever it stands, and after a path so does a last handler that is a name the module does not declare as a function, or a `require(…)`.
  
  A route registered at a path the module holds in a `const` is served there: `const ITEMS = "/api/items"` beside `app.get(ITEMS, listItems)` declared no route, while `app.use(ITEMS, items)` already read the name.
  
  A router a `use` loads in place is served where it is mounted: `app.use("/users", require("./users"))` and `require("./users").router` left the router's routes under `*/`, a prefix no file says. A framework plugin's mount declaration says so with the new `module`, the specifier of the module loaded in place, beside `name`, what is read off it.
  
  Handlers listed in an array are read too, `app.use([requireAuth, audit])`, in a file that imports `express` or on a Router or an app the module binds, so `echarts.use([BarChart])` stays unclassified. A mount is an entry point in the diff report, which names what a changed guard stands ahead of.
  
  A mount a test file writes of the application's router no longer adds a route: `app.use(router)` on a test's own app served the router's routes at `/` as well.
  
  Compared with a stored IR, these registrations report a changed role or changed routes once.
- 565d05b: Express routes registered in a function are read. A function that registers on an app or a router it is handed (`export function registerRoutes(app: Express) { … }`, `export default (app) => { … }`) or makes itself (`createApp()`) is a `framework:express:registrar`. Its `middleware` names each route and `use` it registers with what guards it, `"delete /users/:id" requireAdmin`, it calls the handlers it names, and it serves its routes where the module hands it the app. Removing `requireAdmin` from such a route was reported as syntax-only, and `--fail-on logic-changed` passed it.
  
  A diff against a stored IR reports these functions as logic changes once, and the effects of the handlers they name as added. The impact report counts such a function as an entry point. A function that only hands the app on to another gains a `framework:express:handed:` entry in `derivedBy` and no extKind.
  
  For plugin authors: `@aburi/core` exports `declaredFunction`, the function a Symbol declares, `statementCall`, the call a statement makes, and `importBindsLocal`.
- d165e36: A route path with an optional part is served at both of its spellings. Express's and NestJS's `/items/:id?` and `/users{/:id}/posts` declared no route at all, so a request to `/items` or `/items/42` joined nothing, and an Express mount at such a path served its router under a prefix no file says. The route now lists `/items` and `/items/{id}`. A path with more than four optional parts, an escaped character, a repeated parameter or a regular expression still declares none.
  
  `@aburi/core` exports `routePathsOfPattern`, which gives every path a pattern is served at. `routePathOfPattern` still gives the one path of a pattern that has one, and `null` for a pattern that has several.

### Patch Changes

- db941f4: Source that nests thousands of levels deep no longer overflows the stack. A union of thousands of members, a string concatenated from thousands of lines, a long `&&` condition and a long `else if` chain each nest one level per term in the syntax tree, and the plugins read them one call per level, so such a file was withdrawn with every Symbol in it and `aburi scan` exited 3. The four language plugins now read a tree of any depth, and so do the Express, Hono, React and React Router plugins that classify what it declares.
  
  A long chain of calls is read once instead of once per call: a chain of 1,000 calls took a Go file 14 seconds, past the default `parseTimeoutMs`, and takes a tenth of a second. Resolving the calls of such a chain neither overflows the stack nor grows with the cube of its length.
  
  `@aburi/core` exports what the plugins read deep source with: `walkNodes`, a walk down a tree of any depth; `Descent`, `descend` and `resultOf`, for a walk that goes on with a level once what is below it is read; and `isStringValue`, whether an expression is a string however many `+` join it.
  
  What the IR holds of a file that was read before is unchanged, but for two things in Rust. A body that ends with a block or a `match`, a comment and then a `;` no longer has its last value read as what the function returns. An `if` whose block returns, panics or exits only from inside the value an inner loop's `break` carries (`break match it.next() { Some(v) => v, None => return 0 }`) is a `guard` rather than a `branch`.
  
  A Python annotation that joins names with an operator other than `|` (`a + b`, `Optional[A & B]`) names no type, where it withdrew the file.
- a8d5b85: The README no longer lists a method added after a `.route(path)` chain's last, or its last dropped, as a route `aburi diff` reports removed and added: the chain is one Symbol, paired on the routes it still serves.
- 565d05b: A file of a few thousand Express, Hono or Fastify registrations is scanned in time proportional to its length. Each registration used to read the whole module again, so past about 2,000 routes a file ran out of `parseTimeoutMs` and left the IR whole, with a warning and exit 3.
  
  For plugin authors: `@aburi/core` exports `oncePerModule`, which reads a module for the first of a file's Symbols and remembers the answer for the rest, and `oncePerFile`, the same for what needs no syntax node. `asSyntaxNode` no longer reads a node's `text`, `children` and `namedChildren` to check them, only that they are there.
- 353b1ff: Every first-party plugin's manifest now carries the version of the package it ships in, where each said `0.0.0`. The IR's `generator.plugins[]`, `aburi vocab` and `aburi doctor` name the release that ran, and `aburi diff --base <ir> --head <ir>` warns when the two sides loaded different releases of a plugin, whose changed classification otherwise read as edits. A stored extraction cache is filled again once, since its entries are checked against the manifests.
  
  `defineEffectsManifest` of `@aburi/plugin-registry/plugin-input` takes the plugin's version as a required third argument, and `EffectsPluginManifest["version"]` is a `string`. A call without it is refused when the plugin loads.
- d165e36: A catch-all that needs a segment no longer serves the path without one. Next.js's `app/docs/[...slug]/route.ts` and Express 5's `/docs/*slug` answer `/docs/a` and not `/docs`, but both were recorded as `/docs/{slug...}`, which takes any number of segments, so a request to `/docs` was joined to them. They are now `/docs/{slug}/{...}`. Next.js's `[[...slug]]` and Express's `{*slug}`, which do serve `/docs`, stay `/docs/{slug...}`.
  
  A request that both a route and a catch-all below it answer, `/docs` beside `/docs/{slug...}`, joins the route alone, as a router prefers it. It was joined to both. Compared with a stored IR, a Next.js `[...slug]` handler and an Express or NestJS route at `*name` report their changed path once.
- f071b6b: `@aburi/lang-typescript` reads a call with type arguments that an `await` or a prefix operator is written before as TypeScript reads it. The grammar binds the operator to the callee alone (`await axios.get<User>(url)` is `(await axios.get)<User>(url)` to it, and so are `void`, `!`, `typeof`, `-`, a prefix `++` or `--`, and several of them stacked), so such a call was recorded as a call to `<computed>`: no effects plugin saw it, a workspace callee did not resolve, and nothing propagated to the caller. The callee is now what the operators are written before (`axios.get`), and each call of the chain written on its result is on the line that callee starts on. An `await` nearest the callee sets `inAwait` on the end of that chain, as it does on an untyped chain, and a `return` of it keeps its `return` rule and its text. Statements and values read as the untyped code does: a statement registers where one `await` or one `void` is the only operator written, declares a test where one `await` is, and a `const` holds the awaited call where one `await` is.
  
  `@aburi/core` exports `calledNode`, the callee a call is made on read past such operators, `prefixBoundToCallee` and `prefixOperand`, which find the outermost operator and what an operator applies to, and `TYPED_CALLEE_PREFIX_TYPES`, the node types the grammar binds there. `calleeName`, `calleeText` and `walkReceiverChain` read through `calledNode`. `@aburi/framework-express`, `@aburi/framework-fastify` and `@aburi/framework-hono` read a registration's callee through it, so `await app.register<Opts>(plugin, opts)`, `await app.get<Ctx>("/users", handler)` and `void app.route<P>("/users").get(auth, handler)` are classified, with their prefixes, hooks and middleware, as the same statements without type arguments are.
  
  A stored IR of code written this way reports the Symbols holding such calls as changed: their calls, effects and rules now say what the code does. An awaited or `void` registration statement written with type arguments at a file's top level is now a registration Symbol of its own, reported as added, and the `<module>` that held its call as changed.
- Updated dependencies: `@aburi/core@0.12.0`, `@aburi/types@0.12.0`

## 0.7.0

### Minor Changes

- 32699ba: A scan joins each request a Symbol sends to the Symbols whose routes serve it, across languages and frameworks. Framework plugins declare `routes` on a classification: endpoints (`{ kind: "endpoint", protocol, method, path }`), mounts of what another Symbol serves under a path (`{ kind: "mount", protocol, path, name }`), and the routers and apps routes are registered on (`{ kind: "scope", protocol, root? }`), with `on` naming the router or app an endpoint or mount is registered on. Effect plugins declare `request` beside an effect (`{ protocol: "http", method, url }` with the whole URL, or `{ protocol: "trpc", method, path }`). The core resolves `on` and each mounted name where the declaring Symbol is written, as it resolves the head of a call, composes the mounts, writes each kept Symbol's endpoints to `Symbol.routes`, records the request on the effect as `Effect.request` with the path its URL asks for, lists the Symbols serving it as `servedBy`, and draws one `via: "http"` Dependency per sender and server. A router no mount the scan reads reaches is served under a prefix no file says (`*/`), never at the root, which only an app, a Next.js route handler and a tRPC root router are served from. A declaration outside the grammar is left out with a warning.
  
  HTTP paths match segment by segment, a `*` from a template matching within a segment and a prefix the source leaves to a substitution matching any leading segments, and a request joins the routes that match it most closely: the most literal segments equal, then the most matched around a substitution, then the most parameters, so a written route is preferred to a parameter and a parameter to a catch-all. tRPC paths match exactly. A URL to a named host, around a substitution or on any port, asks for nothing. A request to a route its sender serves joins no other route, and a test file's route serves only a test file's request. `matchEndpoints: false` in `aburi.json` keeps the routes and requests and matches none. The IR's invariant 26 matches every request again against the routes the Document records and holds `servedBy` and the edges to that answer. The schema leaves an endpoint's `protocol` open to later protocols and checks each protocol's path grammar.
  
  NestJS route methods declare their controller's paths joined with their topmost route decorator's behind `*/`; Express apps and Routers declare scopes, registrations the paths their chain names on the app or router it starts from, and `use` a mount of each handler at its path, at `*/` where the path is one the module does not spell; Next.js route handlers a root scope and the path their `app/` directories spell for each verb they export; tRPC routers each procedure at its key path with the routers they hold or merge as mounts, the root router where its own file writes its type for clients, makes callers of it or hands it to an adapter. A tRPC router's `calls` include each router or procedure it holds by name. `effects-fetch` and `effects-axios` declare the method and the whole URL a request sends, axios's joined to a `baseURL` the call's own config writes, and `effects-trpc` the family and path of a client call. `spelledArgument` and `spelledMember` take `{ whole: true }` for a spelling that is not cut.
  
  `aburi diff` clusters a request's two ends into one Slice where both changed, from a request either revision matched, and the Slice View draws a request under the member that sends it, marked *(request)* or *(request removed)*, with a heading that names the languages of a Slice holding more than one (`(3 symbols in py and ts)`). `aburi explain` lists a Symbol's `## Routes`, its `## Requests` with what serves each, and the Symbols it is `## Requested by`.

### Patch Changes

- 67196dd: Add `@aburi/framework-fastify`. It classifies Fastify instances, routes (the shorthand methods and `route()`), hooks, plugin registrations with their prefixes, error and not-found handlers, and plugin functions. A plugin function is one written in place in a `register`, one wrapped by `fastify-plugin`, one typed `FastifyPluginAsync` / `FastifyPluginCallback`, or one that registers on its first parameter.
  
  A route's middleware names the `onRequest`, `preParsing`, `preValidation` and `preHandler` hooks its context and its options add, in the order Fastify runs them once its plugins have loaded, so a child's own hook runs ahead of one its parent adds after the child's `register`. What a route's options may add and are not read leaves a mark (`...name` for a spread or options held in a name, `<computed>` for a computed key). A plugin names each route it serves as `"<method> <path>" <name>`, the route quoted so that renaming a handler and its path together is no rename, under the full path a prefix written in the same file gives it. A plugin the file declares and registers by name takes the prefix and hooks of where it is registered, a const holding `fastify-plugin`'s wrapper or a function handed to it adding its hooks to its parent's routes, and `fastify-plugin`'s `encapsulate: true` is honoured. Each route calls the hooks and the handler Fastify runs for it, so their effects reach it.
  
  `@aburi/lang-typescript` now reads a top-level `register`, `addHook`, `setErrorHandler` or `setNotFoundHandler` as a registration Symbol of its own, where it used to read it as a statement of `<module>`. A registration's body now holds the functions an object or array argument written in place holds, as well as those it is handed directly, so a hook among a route's options is read where the handler is inline too; and a top-level registration written after `void` is read as one written after `await` is.
  
  `@aburi/core` exports `isHandlerShaped`, the check a framework plugin makes of what may be a route's handler, which `@aburi/framework-express` now uses. `middlewareNames` and `referenceCalls` read a property written as its name alone (`{ handler }`) as that name, and `middlewareNames` leaves a method written among options out as it leaves an inline function out.
  
  The impact walk now stops at a Fastify route, hook, plugin, error handler or not-found handler.
  
  `aburi init` proposes the plugin for a workspace that depends on `fastify`.
- dff03ec: New package `@aburi/framework-sveltekit` classifies the exports of a SvelteKit app's route modules under `src/routes` and of its hooks files, each as `framework:sveltekit:<role>`: a `+server` module's request handlers (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`, `HEAD`, `QUERY` and `fallback`), the `load` of `+page`, `+layout`, `+page.server` and `+layout.server`, a `+page.server` module's `actions` and each of its form actions (`actions.default`, `actions.create`, …), `entries`, the page options (`prerender`, `ssr`, `csr`, `trailingSlash`, `config`), and the hooks `handle`, `handleFetch`, `handleError`, `handleValidationError`, `init`, `reroute` and `transport`. `derivedBy` names each role's export and the `route-path:<path>` a route module serves, with groups dropped and `[x+..]`/`[u+..]` escapes decoded. The actions object is followed through the module's bindings (`actions = acts`, a spread of an object the module declares), and an export initialised with a function by name (`export const DELETE = wipe`) calls it. A `handle` built with `sequence(...)` from `@sveltejs/kit/hooks`, nested ones included, names the handles it runs as middleware, with a call to each, so their effects reach it and removing one is a logic change; an `if` around `error(...)`, `redirect(...)` or `invalid(...)` from `@sveltejs/kit` is a guard. The project is the nearest `package.json`'s directory, or the Component's root where the Component is rooted below it outside `src/`. Every role but a page option counts as an entry point in the report.
  
  Component detection now records `sveltekit` for `@sveltejs/kit`, apart from the `svelte` it implies, and `aburi init` writes `framework-sveltekit` for it, and no longer warns of no plugin for a framework its component records beside one whose plugin builds on it (`svelte` beside `sveltekit`). A component that declares its frameworks in `aburi.json` and lists only `svelte` for a SvelteKit app now rules the SvelteKit plugin out: list `sveltekit` too. `@aburi/core` exports helpers for framework plugins: `parentNode` and `moduleRoot`, which walk up a syntax tree, `topLevelValue`, which reads what a top-level binding is declared with, `moduleExportNames`, which maps a module's local bindings to the names it exports them under at run time (`default` for `export default`, overloads once, type-only exports left out), `propertyKeyName`, which reads the name of an object property's key, `projectRoot`, the directory a framework's file conventions are read from, and `IMPLIED_FRAMEWORKS`. The tRPC, Express and NestJS plugins use them in place of their own copies.
- bcc3d2a: The READMEs quote a removed middleware as `diff.md` now writes it, `- middleware requireAdmin`.
- Updated dependencies: `@aburi/core@0.11.0`, `@aburi/types@0.11.0`

## 0.6.0

### Minor Changes

- 3a7c63c: An Express registration calls every handler and middleware it names, so their effects reach the route and swapping a route's handler for one that writes is a logic change that reports the write. `use` and mounts call what they hand over. An inline function, a factory call, a computed member, a member of `this` and a spread whose contents the statement does not show (`...guards`) add no call.
  
  Where one Symbol holds several routes, as a `.route(path)` chain or a statement chaining several registrations does, each of its routes' middleware entries is prefixed with the method it guards (`put:requireAdmin`), and a route that takes none is marked (`get:`). A `.route(path)` chain is prefixed and marked even while it holds one method. Moving a guard to another method, adding a method or dropping one moves `logic`. What `use` takes keeps bare names. `derivedBy` names every method of a chain, the one the Symbol is named after first.
  
  `@aburi/core` exports `referenceCalls`, the reading framework-trpc used for the base procedure and middleware a procedure is built on, now shared by both plugins.
- a9d3aac: `options` and `head` are route methods: `app.options("/users/:id", cors())` and `app.head(…)` are
  `framework:express:route`, and a chain ending in either (`app.route(p).get(…).options(cors())`) is
  a call Symbol, as one ending in `.get` is, rather than calls on `<module>`. The language plugin
  promotes a module-level `x.options(…)` or `x.head(…)` statement by its method name alone, as it
  does `x.delete(…)`, so a non-Express one (`yargs.options({…})`, `$.head("x")`) is a call Symbol
  too, and its calls move off `<module>` to that Symbol's id.
  
  A `use` handed a call (`app.use(cors())`, `app.use(express.json())`,
  `app.use("/static", express.static("public"))`) is `framework:express:middleware` at `medium`,
  and its `middleware` names that call (`cors()`).
  
  A mount is `high` only when the file imports Express and the module binds the name it hands over
  to a `Router()` / `express.Router()` of its own, or hands over that call itself. Any other name is
  a mount at `medium`, so a mount of an imported Router (`import users from "./routes/users"` then
  `app.use("/users", users)`) drops from `high` to `medium`; a `require(…)` is a mount at `medium`
  as well. A name the module declares as a function, or binds to an arrow or a function expression,
  is middleware at `medium`. `UseArgumentShape.mounted` (`MountedArgument`), the name or call a
  `(path, x)` use hands over, replaces `secondArgIsIdentifier`.

### Patch Changes

- 8735e88: Read a CommonJS `require("…")` as an import. The TypeScript plugin now records an import edge for every call of `require` with one static specifier, unless a function binds that `require` itself, so the effect and framework plugins that gate on a file's imports classify a `.js` or `.cjs` file as they classify an ESM one: `prisma.user.create()` below `const { PrismaClient } = require("@prisma/client")` is a `db.write`, a tRPC server reached through `require("@trpc/server")` is classified at `high`, and the workspace report draws a Component dependency for the module.
  
  At the top of a file, `const m = require("./m")`, `const { a, b: c } = require("./m")` and `const R = require("./m").Router`, exported or not, also bind their names, as `import m = require("./m")`, `import { a, b as c }` and `import { Router as R }` would, and call resolution reads such a declaration through its import first: `createUser()` below `const { createUser } = require("./users")` now reaches the function `users.js` declares, and takes its effects, where it used to stop at the `const`. A member the import does not find is still looked for in the rest of the workspace, as before, and a name the import binds from a package outside it still resolves to the `const`. A `require()` anywhere else records only that the file loads the module.
  
  On the pinned `express` benchmark repository this resolves 52 more calls (2,133 → 2,185) and moves 4 from the local `const` to the function it names; `cal-com` gains 18 Prisma effects in its CommonJS scripts.
  
  A caller whose calls now resolve picks up its callees' effects as propagated effects, so its `logic` fingerprint moves with no change to its source. An `aburi diff` against an IR an earlier version wrote reports those callers as changed; one that scans both sides with this version does not.
- Updated dependencies: `@aburi/core@0.10.0`, `@aburi/types@0.10.0`

## 0.5.2

### Patch Changes

- 6e1e180: Declare `engines.node` as `>=24`, the Node.js version the documentation already requires, so a package manager can say so on an older Node instead of the package failing at run time.
- b56e5d9: Name the middleware a tRPC procedure or base procedure runs: the base procedure its chain starts from, what each `.use(…)` on its own chain is handed and the builder each `.concat(…)` joins, in the order they run. Removing `.use(isAuthed)` from a procedure declared as a `const`, or building that procedure on `publicProcedure` instead of `protectedProcedure`, is now a logic change the report names (`middleware removed: isAuthed`) rather than a reformat, and swapping two is one with `reordered: true`. A procedure or base procedure that names any, every procedure built on a named base procedure among them, now carries `middleware`, so compared against an IR from an earlier version its logic fingerprint moves. `@aburi/core` exports the naming framework-express used as `middlewareNames`, and both plugins name middleware through it.
- Updated dependencies: `@aburi/core@0.9.0`, `@aburi/types@0.9.0`

## 0.5.1

### Patch Changes

- Updated dependencies: `@aburi/core@0.8.0`, `@aburi/types@0.8.0`

## 0.5.0

### Minor Changes

- 3b3d306: Move the documentation site and the JSON Schemas to `aburi.dev`
  
  The four schemas now identify themselves as `https://aburi.dev/schema/...`, and that is the `$schema` an IR, a diff, an `aburi init` config and every bundled plugin manifest carries. The site, including the schemas under `/schema/`, is served from `https://aburi.dev`.
  
  Nothing written before has to change. Each schema's `$schema` now accepts the `aburi.kage1020.com` URL it carried until now beside the `aburi.dev` one, so an existing `aburi.json`, a plugin manifest naming the former host, and a committed IR all stay valid v1: `aburi diff` and `aburi explain` read such an IR, and a base and head that differ only in which host they name are diffed as one schema version. The former host keeps answering, so an editor resolving an old `$schema` line still finds the schema.
  
  `@aburi/types` exports the URLs Aburi writes — `IR_SCHEMA_URL`, `DIFF_SCHEMA_URL`, `CONFIG_SCHEMA_URL`, `PLUGIN_SCHEMA_URL` — and `isIRSchemaURL`, which accepts every `$schema` the IR schema does. The generated `$schema` types widen to the two values each schema accepts.
  
  An earlier `@aburi/cli` accepts only the former host, so it refuses everything this release writes: the `aburi.json` that `aburi init` writes (or one whose `$schema` line follows the docs) fails with `config-invalid` at exit 2, an IR from `aburi scan` is refused by `aburi diff <files>` and `aburi explain`, and a plugin from this release fails to load. Upgrade the CLI first — including a GitHub Action `version:` pinned to an earlier one — and then the configs and plugins.

### Patch Changes

- 222f10e: `walkReceiverChain` and `chainCalls` export the walk down a call's receiver chain that `calleeName` reads. The TypeScript plugin's `call-statement:` entry and `chained-call` tag are read off it too, and so are the calls Express checks for a `.route()` path and names middleware from. A framework's name for a registration and the `call-statement:` entry can no longer drift apart, and no entry or name moves.
  
  `chainCalls` passes an index as it passes a member access. A `const`, a default export or a class field whose value calls through an index now gets the functions its chain invokes or is handed before the index, as it already did through a member access. For example, `export const h = (() => { q() })()["run"]()` gets the invoked function as its body, with `invoked-function` on `derivedBy` and `q` in `calls[]`; before, that function was on no Symbol. Such a Symbol's `logic` fingerprint moves once where the function has rules or effects, and its `api` and `syntax` fingerprints stay. `hasRouteArguments` likewise finds a `.route()` path before an index, so `app.route("/users")["get"](listUsers)` hands it a handler. No registration the TypeScript plugin extracts has an index on its chain, so no route or middleware moves.
- Updated dependencies: `@aburi/core@0.7.0`, `@aburi/types@0.7.0`

## 0.4.0

### Minor Changes

- 50ea5bb: The Express and React plugins now name a call in `derivedBy` from the syntax tree instead of copying the callee's source text. A chain a formatter wrapped over several lines put its line breaks and indentation into the entry (`framework:express:route:router\n  .delete`), a comment inside the chain was copied in, and a `;` in that comment split the entry in two, because the pipeline splits a classification's `derivedBy` on `;` (`router // admin; see the runbook\n  .use(…)` gave `framework:express:error-middleware:router // admin` and ` see the runbook\n  .use`). A receiver written `(app as Express)` left an empty name, `framework:express:route:.get`, `app!.get(…)` gave `app!.get`, `app?.get(…)` gave `app?.get`, and `require('express').Router()` and `require("express").Router()` gave different entries for the same call. The route, middleware, error-middleware and mount entries are now `<receiver>.<method>`: the method called and the name the receiver chain starts from, read through parentheses, `as`, `satisfies` and `!` and through every call on the way, which is the value `@aburi/lang-typescript`'s `call-statement:` entry on the same Symbol carries. Those calls are now `router.delete`, `router.use`, `app.get` and `require.Router`. The error-middleware and mount entries of a chained `.use(…)` follow that reading as the route and middleware entries already did, so `app.use(cors()).use("/api", apiRouter)` is `framework:express:mount:app.use` rather than `framework:express:mount:app.use(cors()).use`, and a Router is named by its factory the same way (`express.Router`, `Router`). The React plugin names a `createContext`, `forwardRef` or `memo` call the same way: `React\n  .memo(Inner)`, `(React as any).memo(Inner)` and `React?.memo(Inner)` are `framework:react:memo:React.memo`, `loadReact().memo(Inner)` is `framework:react:memo:loadReact.memo`, and a receiver that is not a name is `<computed>`: `new Registry().memo(Inner)` gives `framework:react:memo:<computed>.memo`, and so does `(<any>React).memo(Inner)`, because a `<T>x` assertion is not read through.

  The method is now the callee's property rather than whatever followed the last `.` in its text, so a call whose `.` ends a line (`app.\n  get("/users", listUsers)`, `React.\n  memo(Inner)`) or is followed by a comment holding a `.` is classified as its one-line spelling is, where it was left unclassified. The React plugin's hook detection reads a call the same way, so `React.\n  useState(0)` in a `use*` function now gives `framework:react:hook:hook-call` as `React.useState(0)` does. Both plugins read a callee through `@aburi/core`'s `calleeName`; a const's call is still the one `declaratorValue` reads from its own declarator.

  Both plugins stop re-exporting `calleeText` and `calleeLeaf` from `@aburi/core`, which read a callee's text; import them from `@aburi/core` if you still need them. `@aburi/framework-express` no longer exports `calleeRoot`, which read a receiver out of the callee's text; `calleeName(call).name` gives the receiver and method. `RouterCall` and the React plugin's `WrapperCall` are now `@aburi/core`'s `CalleeName`, `{ name, leaf }`: the field that held the callee's text, `callee`, is `name`, which holds `<receiver>.<method>`.

  No fingerprint reads these `framework:` entries and `aburi diff` does not compare them, so an IR scanned before this release, compared with one scanned after, differs in those entries only inside the IR and in `aburi explain`. A call that is now classified gains its `extKind`, which the `api` fingerprint reads: it is reported as an api change, and the Markdown projection's Boundary effect surface, which lists Symbols by a `framework:` extKind, gains it if it has effects. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed plugins and is unaffected.

- 5a7f848: Whether a file imports `express`, which decides between `high` and `medium` for every kept Symbol whose confidence reads the import, is now read from the file's parsed import edges instead of regular expressions over its text. A named import wrapped over several lines, as a formatter writes it, no longer drops the file's routes, middleware and Routers to `medium`, so reformatting an import is no longer reported as confidence changes; a commented-out `import express from "express"` no longer raises a non-Express file to `high`. An import of an `express/…` subpath and a re-export from `express` count too.

  Where no edge names `express`, the text is still read, now as tokens, with comments skipped and string, template and regular-expression literals stepped over. It answers for CommonJS `const express = require("express")`, which produces no edge, and for an import the edges miss although it is written: one the parser lost to merge-conflict markers or junk after it, or one inside a `declare module` block. An import or `require` that is only a comment, or only text inside a string, no longer counts; a `require` with its specifier in backticks does. JSX text holding a quote or a backtick can still mislead that reading on the lines it spans.

  `classifyExpressSymbol`, `hasExpressImport` and `ExpressFrameworkPlugin.classifySymbol` now take the `FrameworkClassifyContext` the scan already passed instead of `ExtractionContext`, so a caller that builds the context itself has to add the file's `imports`.

  No fingerprint reads confidence, so no fingerprint moves. An IR scanned before this release, compared with one scanned after, reports a confidence change on every kept Symbol whose confidence reads the import, in a file whose answer changed: one with a wrapped import, an import or `require` left in a comment or quoted in a string, a `require` in backticks, an `express/…` subpath, or a re-export from `express`. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed plugin and is unaffected.

- c3797cb: A module-level call is now a `framework:express:route` only when it is handed a handler after its path, not whenever its method is `get`, `post`, `put`, `patch`, `delete` or `all`. `cache.delete("key")`, `settings.get("port")`, `url.searchParams.delete("x")`, `axios.post(url, { id })` and Express's own settings getter `app.get("env")` were classified as routes, at `medium` confidence in a file without an Express import, and adding an unrelated `import express` to such a file was reported as a confidence change. The first argument is taken as the path, and its shape is not checked, so `cache.put(key, value)` is still a route. At least one argument after it must be handler-shaped: an inline function, an identifier, a member path (`users.list`, `handlers["list"]`), a call (`asyncHandler(listUsers)`, `passport.authenticate("google", { scope })`), a choice between handlers (`isProd ? cached : live`, `custom || defaultHandler`, `options.handler ?? fallback`), or an array or spread of handlers. A chain that has called `.route(path)` with a literal path beginning with `/`, on any receiver, has written the path already, so `app.route("/users").get(listUsers)` needs the handler alone, and so does a call whose first argument is a spread (`app.get(...routeArgs)`). Arguments and the receiver chain are read through `as`, `satisfies`, `!` and parentheses, as `@aburi/lang-typescript` reads them to name the registration, and that now holds for `.use(...)` too: `app.use(logger as RequestHandler)` is middleware and `app.use("/api", apiRouter as Router)` a mount, as their bare spellings are. `hasRouteArguments` is exported.

  The `api` fingerprint reads `extKind`, so it moves for every call this classifies differently. Most of the calls that lose `framework:express:route` were never routes, but these registrations lose it too and are no longer classified at all: a route whose only handler is awaited (`app.get("/x", await makeHandler())`), constructed (`app.get("/x", new AsyncHandler(listUsers))`) or written behind an old-style assertion (`app.get("/x", <RequestHandler>listUsers)`); a route registered on a name an `app.route(path)` call was bound to (`const r = app.route("/users")`, then `r.get(listUsers)`), which is shaped like `cache.get(key)` and which the plugin, reading one statement at a time, cannot tell apart from it; and an `app.route(...)` chain whose path is not a literal beginning with `/` (`app.route(USERS_PATH).get(listUsers)`). A `.use(...)` call whose argument is wrapped gains its kind. An IR scanned before this release, compared with one scanned after, reports those Symbols as api changes, and the Markdown projection's Boundary effect surface, which lists Symbols by a `framework:` extKind, gains or loses those of them that have effects. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed plugin and is unaffected.

- b1d865d: A `Router()` is now read from the declarator of the Symbol being classified. A `const` Symbol's node is its whole declaration statement, and the first declarator in it was read whichever name was asked about, so in `export const router = express.Router(), API_PREFIX = "/api/v1"` every name became a `framework:express:router`, and a `Router()` declared second (`const limit = 10, adminRouter = express.Router()`, or CommonJS `var express = require('express'), router = express.Router()`) was never classified. A name destructured from a `Router()` call (`const { stack } = Router()`) is no longer a Router either, and a Router declared after another one (`const a = Router(), b = express.Router()`) is now named by its own callee in `derivedBy`. `extractRouterCall` now takes the Symbol's name as a second argument.

  The `api` fingerprint reads `extKind`, so it moves for every name this reclassifies: a sibling of a leading `Router()` loses `framework:express:router`, a name destructured from one loses it too, and a `Router()` declared after another name gains it. An IR scanned before this release, compared with one scanned after, reports those Symbols as api changes, and the Markdown projection's Boundary effect surface, which lists Symbols by a `framework:` extKind, gains or loses those of them that have effects. A Router declared after another Router keeps its kind; at most its `framework:` entry in `derivedBy` changes, which no fingerprint reads. A statement whose one declarator binds a plain name to a bare `Router()`, or to one in parentheses with no comment inside them, is read as before. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed plugin and is unaffected.

- 90fa1cb: A `Router()` initializer is now read through `as`, `satisfies` and `!` as well as parentheses, as the plugin already reads a route's arguments and receiver chain: `const router = express.Router() as express.Router`, `const r = Router() satisfies Router` and `const r = Router()!` are `framework:express:router`, as their bare spellings are, and so is a parenthesized `Router()` with a comment inside the parentheses (`const r = (/* api */ Router())`). None of them was classified.

  The `api` fingerprint reads `extKind`, so it moves for each const this classifies. An IR scanned before this release, compared with one scanned after, reports those Symbols as api changes, and the Markdown projection's Boundary effect surface gains those of them that have effects. Rescan the base rather than comparing against a stored IR. `aburi diff <base>..<head>` scans both sides with the installed plugin and is unaffected.

- 635be83: Report a registration's middleware as logic, by name

  Removing a middleware from an Express route (`router.get("/users", requireAdmin, h)` → `router.get("/users", h)`) was reported as a syntax-only change: the middleware is an argument, which is neither a rule nor an effect, so the only fingerprint it moved was `syntax`, and a route that lost its authorization check read in the report like a reformat. `--fail-on logic-changed` could not stop it.

  - **IR.** A Symbol carries an optional `middleware`: what a framework registration runs before its handler, by name, in order. It is omitted when the Symbol names none, never `[]`, so every other Symbol is written as before.
  - **Plugins.** `SymbolClassification` takes an optional `middleware`. The scan writes each name in Unicode NFC with every run of whitespace collapsed to one space and the ends trimmed, drops a name left empty, and keeps none on a dropped Symbol. The fingerprint and the delta below read the names as the IR holds them, so the two agree on what counts as one name.
  - **Fingerprint.** The `logic` fingerprint reads `middleware` when it is present, in order, so adding, removing, reordering or renaming one is a logic change. A Symbol without it hashes to the value it had. Middleware is not evidence that two Symbols are one: `logicNamesNothing` does not count it, so a route deleted and an unrelated one added behind the same guard are reported as removed and added rather than paired as a move.
  - **Diff.** A changed Symbol's delta carries `middleware: { added, removed, reordered }` when either side names any, the lists compared as multisets of names, and the report writes ``- middleware removed: `requireAdmin` `` (and `added`, and `reordered: before → after`) under Logic changes. The component page and `aburi explain` show a **Middleware** line.
  - **`@aburi/framework-express`** names a route's middleware as every handler argument but the last, and a `use`'s as every argument after the path, through arrays, spreads of arrays and every registration of a chain. An `all` with a later method in its chain (`app.route("/users").all(requireUser).get(listUsers)`) names every argument it takes, and a `use` path is skipped in every form Express reads as one: a string, a template, a regex, or an array of them. Names are read off the syntax tree, so line breaks, comments and quote style do not reach them: `requireAdmin`, `auth.required`, `requireRole("admin")` however the string is quoted, `rateLimit(…)` for an argument that is not a name or a literal, `...guards`, and `<computed>` for anything no name spells. An inline function is left out, its body being the registration's own.
  - **`@aburi/core`** exports the string-literal readers the TypeScript plugin used (`readStaticString`, `decodeStringLiteral`, `decodeStringLiteralOrRaw`, `decodeEscapeSequence`), so a framework plugin reads a literal's value the same way.

  **Logic values change once** for a route or `use` registration with a path that names middleware: an IR scanned before this release, compared with one scanned after, reports each as a logic change. Rescan the base rather than comparing against a stored IR; `aburi diff <base>..<head>` scans both sides and is unaffected.

### Patch Changes

- b7a7148: The declaration files carry less JSDoc: comments that restated the code, and citations of design documents in the IR, diff, config and plugin schemas' descriptions, are gone. No behaviour changes.
- bb90fea: New package `@aburi/framework-trpc` classifies the server side of tRPC as Boundaries: the `initTRPC` instance (`framework:trpc:instance`), routers and merged routers (`framework:trpc:router`), `query` / `mutation` / `subscription` procedures (`framework:trpc:procedure`), base procedures such as `t.procedure.use(isAuthed)` (`framework:trpc:base-procedure`) and middleware (`framework:trpc:middleware`), each a `const` whose own declarator holds the shape. A procedure's resolver is a function, an async generator, a name for one, or a call that returns one, and the bare `t.procedure` is a base procedure only off a plain name in a file that imports `@trpc/server`. Confidence is `high` in a file that imports `@trpc/server` and `medium` elsewhere. `aburi init` now writes `framework-trpc` for a workspace that depends on `@trpc/server`, where it used to report the framework as unmapped. The `@aburi/effects-trpc` README names the new package as the one that covers server-side routers.

  `@aburi/core` exports `receiverChain`, the receiver walk `calleeName` names a call by, with each property and method on the way, and `writtenChildren`, a node's named children without comments. `@aburi/framework-express` reads its arguments through the latter.

- d54a82a: Name module-level registrations by what they are written with, not by where they are written

  A module-level registration with no quoted path (`app.use(cors())`, `app.use(authMw)`) is now named by the names its arguments carry (`app__use__cors__d0`, `app__use__authMw__d0`), and its path is read wherever it is written. Both used to fall back to a source-order ordinal (`app__use__d0`, `app__use__d1`, …), so inserting one registration above others renamed every later one, and `aburi diff` paired each with the body its id used to hold: adding `app.use(compression())` was reported as removing the authorization guard of the middleware below it.

  - **The path.** A path written in backticks with no substitution (``app.get(`/users`, h)``) is the path it spells, as one in quotes is. A path written up the chain names the registration (`app.route('/a').get(h)` is `app__get__$a__d0`, where it was named by the handler, so every `app.route(…).get(h)` shared one stem). A comment or a wrapper in front of the path (`("/users")`, `"/users" as string`) no longer hides it. An empty path (`app.get("", h)`) is no path.
  - **The names.** With no path, an identifier (`authMw`), a dotted reference (`express.json` → `express_json`), a call's callee (`cors()`), a constructor (`new Logger()`) or a spread (`...mws`) names the registration, several joined by `$`. Registrations whose arguments name nothing (an inline function) keep the ordinal among themselves.
  - **Characters.** A name or a path outside ASCII keeps its characters, as the qualified-name grammar does: `app.use(認証)` and `app.use(圧縮)` both used to fold to `app__use____`. The segment is written in Unicode NFC.
  - **`derivedBy`** carries `argument-names:<slug>` when the names named it, beside the existing `path-literal:<path>`; never both.

  A substitution-free backtick argument is also a literal in `calls[].literalArgs`, so the literal-first-argument check in `@aburi/effects-drizzle` and `@aburi/effects-prisma` now reads it: ``router.delete(`/users/:id`, h)`` is no longer recorded as a Drizzle write, nor ``this.cache.items.delete(`session`)`` as a Prisma one.

  `@aburi/framework-express` reads a mount's path the same way, so ``app.use(`/api`, apiRouter)`` is `framework:express:mount`, as its id says, where it was classified `middleware`. A comment between `use`'s arguments is no longer counted as one.

  **Existing ids change once.** Every registration the old naming left to the ordinal — a path-less one, one whose path was in backticks or up the chain — and every one whose name or path holds a character outside ASCII gets a new id, so a diff against an IR written before this release reports each as removed and added one time. Rescan the base rather than comparing against a stored IR; `aburi diff <base>..<head>` scans both sides with this release and is unaffected. Measured by scanning before and after: the `nestjs-billing` fixture's 39 ids and the 23 ids of the Express sources the test suites scan (17 registrations, each with a quoted path or an inline handler) are identical; a conventional Express entry file — `helmet()`, `cors()`, `compression()`, `morgan(…)`, three `express.*` parsers, a router mount, a backtick health check, an `app.route(…)` chain, 404 and error handlers — changes 11 of its 14 registration ids, keeping the quoted mount, `app.set(…)` and `app.listen(…)`.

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
- Updated dependencies [dfffac9]
- Updated dependencies [ad04fff]
- Updated dependencies [13f8ba9]
- Updated dependencies [1a56ce7]
- Updated dependencies [107c1c6]
- Updated dependencies [b2155c1]
- Updated dependencies [b2155c1]
- Updated dependencies [bb90fea]
- Updated dependencies [f32e45b]
- Updated dependencies [b7a7148]
- Updated dependencies [80be216]
- Updated dependencies [50c0bd2]
- Updated dependencies [a6cd1ac]
- Updated dependencies [f9d300c]
- Updated dependencies [1a41bef]
- Updated dependencies [6be7d2e]
- Updated dependencies [ad21560]
- Updated dependencies [517eb21]
- Updated dependencies [36fd72f]
- Updated dependencies [6afef8b]
- Updated dependencies [eb4ab00]
- Updated dependencies [d4fca12]
- Updated dependencies [635be83]
- Updated dependencies [659f00c]
- Updated dependencies [7830c96]
- Updated dependencies [463d616]
- Updated dependencies [7830c96]
- Updated dependencies [47f8ef9]
- Updated dependencies [65c758f]
  - @aburi/core@0.6.0
  - @aburi/types@0.6.0

## 0.3.2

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
- Updated dependencies [8187694]
- Updated dependencies [666f383]
- Updated dependencies [0f168b1]
- Updated dependencies [d6de3b0]
- Updated dependencies [2b85a00]
- Updated dependencies [c28f20c]
- Updated dependencies [1d09de8]
- Updated dependencies [664e993]
- Updated dependencies [41a75a0]
- Updated dependencies [07d0962]
- Updated dependencies [09fc3b3]
- Updated dependencies [8402798]
- Updated dependencies [3dd0dd0]
- Updated dependencies [d2ad0b0]
  - @aburi/types@0.5.0
  - @aburi/core@0.5.0

## 0.3.1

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
- Updated dependencies [81dadb6]
- Updated dependencies [a358a5a]
- Updated dependencies [3774de6]
- Updated dependencies [ff059d7]
- Updated dependencies [6676ca7]
- Updated dependencies [6d4730f]
- Updated dependencies [e7f1d49]
- Updated dependencies [203ea78]
- Updated dependencies [3e180e8]
- Updated dependencies [1abc31a]
- Updated dependencies [155bed3]
- Updated dependencies [a4d3cff]
- Updated dependencies [ba9e505]
  - @aburi/types@0.4.0
  - @aburi/core@0.4.0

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
- Updated dependencies [e2dab93]
- Updated dependencies [309f093]
- Updated dependencies [74aa475]
- Updated dependencies [fc8f3c9]
- Updated dependencies [630460f]
- Updated dependencies [f73eb46]
- Updated dependencies [4c2d5aa]
- Updated dependencies [060d7a5]
- Updated dependencies [74aa475]
- Updated dependencies [1e59445]
- Updated dependencies [c825c74]
- Updated dependencies [8ce6ed4]
- Updated dependencies [4c16cad]
- Updated dependencies [6d3d390]
- Updated dependencies [c3654c3]
- Updated dependencies [0b39623]
- Updated dependencies [da20510]
- Updated dependencies [baa6857]
- Updated dependencies [b8763eb]
- Updated dependencies [cafd4b8]
- Updated dependencies [667f9b7]
- Updated dependencies [54881d5]
- Updated dependencies [37715cd]
- Updated dependencies [dbdc8aa]
- Updated dependencies [836b05a]
- Updated dependencies [85ade16]
- Updated dependencies [14bdb6b]
  - @aburi/core@0.3.0
  - @aburi/types@0.3.0

## 0.2.0

### Minor Changes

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
- Updated dependencies [efe3cbd]
- Updated dependencies [c913783]
- Updated dependencies [f56e21b]
  - @aburi/core@0.2.0
  - @aburi/types@0.2.0
