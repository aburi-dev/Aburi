# @aburi/framework-trpc

## 0.6.0

### Minor Changes

- c166827: The options of a middleware are part of its name, so changing one is a logic change. `cors({ origin: "https://app.example.com", credentials: true })` was `cors(…)`, and rewriting its `origin` to `"*"` or a rate limit from 5 to 5000 was listed under Other code changes, where `--fail-on logic-changed` does not look. The name now holds what the middleware is handed: `cors({ credentials: true, origin: "*" })`. It is composed from the syntax tree, with an object's members in key order and strings in double quotes, so a formatter, a comment or two keys swapped change nothing. A function among the options is `…`, since its body is read as code of the route. The report cuts a name past 200 characters around the option that changed.
  
  A route handler, page, data function or server action in Next.js, a route module's export in React Router, a `load`, handler, action or hook in SvelteKit, and a Nitro route name the functions of your own they are wrapped in, each with its options: `export const POST = withAuth(async (req) => { … }, { role: "admin" })` lists `withAuth(…, { role: "admin" })` as its middleware. Handing the wrapper another role is a logic change, where it was a change of syntax. In Next.js, React Router and SvelteKit a function handed to a wrapper by name (`withAuth(listUsers)`) is called by the symbol too, so its effects reach the route.
  
  `@aburi/core` exports `wrappingOf` and `wrappingOfDeclared`, which give a framework plugin the names of such wrappers and the calls that go with them, and `wrapperName`, `curriedArguments`, `heldValue` and `canonicalNumber`, which read one call, one binding and one number.
  
  The stored `logic` fingerprint of a symbol with such middleware moves, so a diff against an IR an earlier release wrote reports those symbols as changed once.

### Patch Changes

- Updated dependencies: `@aburi/core@0.13.0`, `@aburi/types@0.13.0`

## 0.5.1

### Patch Changes

- 353b1ff: Every first-party plugin's manifest now carries the version of the package it ships in, where each said `0.0.0`. The IR's `generator.plugins[]`, `aburi vocab` and `aburi doctor` name the release that ran, and `aburi diff --base <ir> --head <ir>` warns when the two sides loaded different releases of a plugin, whose changed classification otherwise read as edits. A stored extraction cache is filled again once, since its entries are checked against the manifests.
  
  `defineEffectsManifest` of `@aburi/plugin-registry/plugin-input` takes the plugin's version as a required third argument, and `EffectsPluginManifest["version"]` is a `string`. A call without it is refused when the plugin loads.
- Updated dependencies: `@aburi/core@0.12.0`, `@aburi/types@0.12.0`

## 0.5.0

### Minor Changes

- 32699ba: A scan joins each request a Symbol sends to the Symbols whose routes serve it, across languages and frameworks. Framework plugins declare `routes` on a classification: endpoints (`{ kind: "endpoint", protocol, method, path }`), mounts of what another Symbol serves under a path (`{ kind: "mount", protocol, path, name }`), and the routers and apps routes are registered on (`{ kind: "scope", protocol, root? }`), with `on` naming the router or app an endpoint or mount is registered on. Effect plugins declare `request` beside an effect (`{ protocol: "http", method, url }` with the whole URL, or `{ protocol: "trpc", method, path }`). The core resolves `on` and each mounted name where the declaring Symbol is written, as it resolves the head of a call, composes the mounts, writes each kept Symbol's endpoints to `Symbol.routes`, records the request on the effect as `Effect.request` with the path its URL asks for, lists the Symbols serving it as `servedBy`, and draws one `via: "http"` Dependency per sender and server. A router no mount the scan reads reaches is served under a prefix no file says (`*/`), never at the root, which only an app, a Next.js route handler and a tRPC root router are served from. A declaration outside the grammar is left out with a warning.
  
  HTTP paths match segment by segment, a `*` from a template matching within a segment and a prefix the source leaves to a substitution matching any leading segments, and a request joins the routes that match it most closely: the most literal segments equal, then the most matched around a substitution, then the most parameters, so a written route is preferred to a parameter and a parameter to a catch-all. tRPC paths match exactly. A URL to a named host, around a substitution or on any port, asks for nothing. A request to a route its sender serves joins no other route, and a test file's route serves only a test file's request. `matchEndpoints: false` in `aburi.json` keeps the routes and requests and matches none. The IR's invariant 26 matches every request again against the routes the Document records and holds `servedBy` and the edges to that answer. The schema leaves an endpoint's `protocol` open to later protocols and checks each protocol's path grammar.
  
  NestJS route methods declare their controller's paths joined with their topmost route decorator's behind `*/`; Express apps and Routers declare scopes, registrations the paths their chain names on the app or router it starts from, and `use` a mount of each handler at its path, at `*/` where the path is one the module does not spell; Next.js route handlers a root scope and the path their `app/` directories spell for each verb they export; tRPC routers each procedure at its key path with the routers they hold or merge as mounts, the root router where its own file writes its type for clients, makes callers of it or hands it to an adapter. A tRPC router's `calls` include each router or procedure it holds by name. `effects-fetch` and `effects-axios` declare the method and the whole URL a request sends, axios's joined to a `baseURL` the call's own config writes, and `effects-trpc` the family and path of a client call. `spelledArgument` and `spelledMember` take `{ whole: true }` for a spelling that is not cut.
  
  `aburi diff` clusters a request's two ends into one Slice where both changed, from a request either revision matched, and the Slice View draws a request under the member that sends it, marked *(request)* or *(request removed)*, with a heading that names the languages of a Slice holding more than one (`(3 symbols in py and ts)`). `aburi explain` lists a Symbol's `## Routes`, its `## Requests` with what serves each, and the Symbols it is `## Requested by`.

### Patch Changes

- dff03ec: New package `@aburi/framework-sveltekit` classifies the exports of a SvelteKit app's route modules under `src/routes` and of its hooks files, each as `framework:sveltekit:<role>`: a `+server` module's request handlers (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`, `HEAD`, `QUERY` and `fallback`), the `load` of `+page`, `+layout`, `+page.server` and `+layout.server`, a `+page.server` module's `actions` and each of its form actions (`actions.default`, `actions.create`, …), `entries`, the page options (`prerender`, `ssr`, `csr`, `trailingSlash`, `config`), and the hooks `handle`, `handleFetch`, `handleError`, `handleValidationError`, `init`, `reroute` and `transport`. `derivedBy` names each role's export and the `route-path:<path>` a route module serves, with groups dropped and `[x+..]`/`[u+..]` escapes decoded. The actions object is followed through the module's bindings (`actions = acts`, a spread of an object the module declares), and an export initialised with a function by name (`export const DELETE = wipe`) calls it. A `handle` built with `sequence(...)` from `@sveltejs/kit/hooks`, nested ones included, names the handles it runs as middleware, with a call to each, so their effects reach it and removing one is a logic change; an `if` around `error(...)`, `redirect(...)` or `invalid(...)` from `@sveltejs/kit` is a guard. The project is the nearest `package.json`'s directory, or the Component's root where the Component is rooted below it outside `src/`. Every role but a page option counts as an entry point in the report.
  
  Component detection now records `sveltekit` for `@sveltejs/kit`, apart from the `svelte` it implies, and `aburi init` writes `framework-sveltekit` for it, and no longer warns of no plugin for a framework its component records beside one whose plugin builds on it (`svelte` beside `sveltekit`). A component that declares its frameworks in `aburi.json` and lists only `svelte` for a SvelteKit app now rules the SvelteKit plugin out: list `sveltekit` too. `@aburi/core` exports helpers for framework plugins: `parentNode` and `moduleRoot`, which walk up a syntax tree, `topLevelValue`, which reads what a top-level binding is declared with, `moduleExportNames`, which maps a module's local bindings to the names it exports them under at run time (`default` for `export default`, overloads once, type-only exports left out), `propertyKeyName`, which reads the name of an object property's key, `projectRoot`, the directory a framework's file conventions are read from, and `IMPLIED_FRAMEWORKS`. The tRPC, Express and NestJS plugins use them in place of their own copies.
- bcc3d2a: The READMEs quote a removed middleware as `diff.md` now writes it, `- middleware requireAdmin`.
- Updated dependencies: `@aburi/core@0.11.0`, `@aburi/types@0.11.0`

## 0.4.0

### Minor Changes

- 8e03a3f: A router names what each procedure written inside its object literal is built on, prefixed by the
  path a client calls the procedure by (`delete:protectedProcedure`, and
  `post.delete:protectedProcedure` through a router written inside it as `t.router({ … })`, a plain
  object or a `mergeRouters` call), and calls each base procedure and middleware it names. Switching
  an inline procedure from `protectedProcedure` to `publicProcedure` is now a logic change to the
  router, reported as one `middleware` entry removed and one added, where it was syntax-only. The
  entries are ordered by path, so swapping two keys is no logic change.

### Patch Changes

- 8735e88: Read a CommonJS `require("…")` as an import. The TypeScript plugin now records an import edge for every call of `require` with one static specifier, unless a function binds that `require` itself, so the effect and framework plugins that gate on a file's imports classify a `.js` or `.cjs` file as they classify an ESM one: `prisma.user.create()` below `const { PrismaClient } = require("@prisma/client")` is a `db.write`, a tRPC server reached through `require("@trpc/server")` is classified at `high`, and the workspace report draws a Component dependency for the module.
  
  At the top of a file, `const m = require("./m")`, `const { a, b: c } = require("./m")` and `const R = require("./m").Router`, exported or not, also bind their names, as `import m = require("./m")`, `import { a, b as c }` and `import { Router as R }` would, and call resolution reads such a declaration through its import first: `createUser()` below `const { createUser } = require("./users")` now reaches the function `users.js` declares, and takes its effects, where it used to stop at the `const`. A member the import does not find is still looked for in the rest of the workspace, as before, and a name the import binds from a package outside it still resolves to the `const`. A `require()` anywhere else records only that the file loads the module.
  
  On the pinned `express` benchmark repository this resolves 52 more calls (2,133 → 2,185) and moves 4 from the local `const` to the function it names; `cal-com` gains 18 Prisma effects in its CommonJS scripts.
  
  A caller whose calls now resolve picks up its callees' effects as propagated effects, so its `logic` fingerprint moves with no change to its source. An `aburi diff` against an IR an earlier version wrote reports those callers as changed; one that scans both sides with this version does not.
- 3a7c63c: An Express registration calls every handler and middleware it names, so their effects reach the route and swapping a route's handler for one that writes is a logic change that reports the write. `use` and mounts call what they hand over. An inline function, a factory call, a computed member, a member of `this` and a spread whose contents the statement does not show (`...guards`) add no call.
  
  Where one Symbol holds several routes, as a `.route(path)` chain or a statement chaining several registrations does, each of its routes' middleware entries is prefixed with the method it guards (`put:requireAdmin`), and a route that takes none is marked (`get:`). A `.route(path)` chain is prefixed and marked even while it holds one method. Moving a guard to another method, adding a method or dropping one moves `logic`. What `use` takes keeps bare names. `derivedBy` names every method of a chain, the one the Symbol is named after first.
  
  `@aburi/core` exports `referenceCalls`, the reading framework-trpc used for the base procedure and middleware a procedure is built on, now shared by both plugins.
- Updated dependencies: `@aburi/core@0.10.0`, `@aburi/types@0.10.0`

## 0.3.0

### Minor Changes

- ea002cd: Link a procedure to what it is built on. A procedure or base procedure now calls the base procedure its chain starts from and each middleware a `.use(…)` or `.concat(…)` on its chain is handed by name or member path, so `deletePost = protectedProcedure.use(isAdmin).mutation(…)` resolves to `protectedProcedure` and `isAdmin`. An effect either one performs, such as a session read in the base procedure's middleware, is a propagated effect of the procedure, and `aburi explain` on the base procedure lists the procedures built on it under Called by. A factory call (`requireRole("admin")`, or `createProcedure("read")` at the start of the chain) was a call already, and an inline middleware, a spread and a computed member add none. Nor does a middleware composed inside the `.use(…)` (`use(isAuthed.unstable_pipe(isAdmin))`): its only call is `isAuthed.unstable_pipe`, which resolves to nothing, so the effects of `isAuthed` and `isAdmin` do not reach the procedure.
  
  On the pinned benchmark repositories this adds 3 calls on `trpc`, all resolved to base procedures, and 20 on `cal-com`, 18 of them resolved (11 to base procedures, 5 to middleware, 2 to middleware built with `unstable_pipe`, which the plugin does not classify); the two left unresolved name base procedures imported through a workspace package name. No fingerprint moves on either, since none of those base procedures or middleware performs an effect the scan classifies.
  
  A procedure that inherits an effect this way has a new `logic` fingerprint with no change to its source, so an `aburi diff` against an IR an earlier version wrote reports it as changed; one that scans both sides with this version does not. A guard removed from a base procedure is still a change to the base procedure alone: rules do not propagate.
- b56e5d9: Name the middleware a tRPC procedure or base procedure runs: the base procedure its chain starts from, what each `.use(…)` on its own chain is handed and the builder each `.concat(…)` joins, in the order they run. Removing `.use(isAuthed)` from a procedure declared as a `const`, or building that procedure on `publicProcedure` instead of `protectedProcedure`, is now a logic change the report names (`middleware removed: isAuthed`) rather than a reformat, and swapping two is one with `reordered: true`. A procedure or base procedure that names any, every procedure built on a named base procedure among them, now carries `middleware`, so compared against an IR from an earlier version its logic fingerprint moves. `@aburi/core` exports the naming framework-express used as `middlewareNames`, and both plugins name middleware through it.

### Patch Changes

- 6e1e180: Declare `engines.node` as `>=24`, the Node.js version the documentation already requires, so a package manager can say so on an older Node instead of the package failing at run time.
- e794d20: Document that a procedure written inside a router's object literal, still no Symbol of its own, is walked as part of the router: its resolver's calls, rules and effects are the router's.
- Updated dependencies: `@aburi/core@0.9.0`, `@aburi/types@0.9.0`

## 0.2.1

### Patch Changes

- Updated dependencies: `@aburi/core@0.8.0`, `@aburi/types@0.8.0`

## 0.2.0

### Minor Changes

- 3b3d306: Move the documentation site and the JSON Schemas to `aburi.dev`
  
  The four schemas now identify themselves as `https://aburi.dev/schema/...`, and that is the `$schema` an IR, a diff, an `aburi init` config and every bundled plugin manifest carries. The site, including the schemas under `/schema/`, is served from `https://aburi.dev`.
  
  Nothing written before has to change. Each schema's `$schema` now accepts the `aburi.kage1020.com` URL it carried until now beside the `aburi.dev` one, so an existing `aburi.json`, a plugin manifest naming the former host, and a committed IR all stay valid v1: `aburi diff` and `aburi explain` read such an IR, and a base and head that differ only in which host they name are diffed as one schema version. The former host keeps answering, so an editor resolving an old `$schema` line still finds the schema.
  
  `@aburi/types` exports the URLs Aburi writes — `IR_SCHEMA_URL`, `DIFF_SCHEMA_URL`, `CONFIG_SCHEMA_URL`, `PLUGIN_SCHEMA_URL` — and `isIRSchemaURL`, which accepts every `$schema` the IR schema does. The generated `$schema` types widen to the two values each schema accepts.
  
  An earlier `@aburi/cli` accepts only the former host, so it refuses everything this release writes: the `aburi.json` that `aburi init` writes (or one whose `$schema` line follows the docs) fails with `config-invalid` at exit 2, an IR from `aburi scan` is refused by `aburi diff <files>` and `aburi explain`, and a plugin from this release fails to load. Upgrade the CLI first — including a GitHub Action `version:` pinned to an earlier one — and then the configs and plugins.

### Patch Changes

- Updated dependencies: `@aburi/core@0.7.0`, `@aburi/types@0.7.0`

## 0.1.0

### Minor Changes

- bb90fea: New package `@aburi/framework-trpc` classifies the server side of tRPC as Boundaries: the `initTRPC` instance (`framework:trpc:instance`), routers and merged routers (`framework:trpc:router`), `query` / `mutation` / `subscription` procedures (`framework:trpc:procedure`), base procedures such as `t.procedure.use(isAuthed)` (`framework:trpc:base-procedure`) and middleware (`framework:trpc:middleware`), each a `const` whose own declarator holds the shape. A procedure's resolver is a function, an async generator, a name for one, or a call that returns one, and the bare `t.procedure` is a base procedure only off a plain name in a file that imports `@trpc/server`. Confidence is `high` in a file that imports `@trpc/server` and `medium` elsewhere. `aburi init` now writes `framework-trpc` for a workspace that depends on `@trpc/server`, where it used to report the framework as unmapped. The `@aburi/effects-trpc` README names the new package as the one that covers server-side routers.

  `@aburi/core` exports `receiverChain`, the receiver walk `calleeName` names a call by, with each property and method on the way, and `writtenChildren`, a node's named children without comments. `@aburi/framework-express` reads its arguments through the latter.

### Patch Changes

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
