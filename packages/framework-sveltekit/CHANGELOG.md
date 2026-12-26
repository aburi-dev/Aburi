# @aburi/framework-sveltekit

## 0.2.1

### Patch Changes

- Updated dependencies: `@aburi/core@0.13.0`, `@aburi/types@0.13.0`

## 0.2.0

### Minor Changes

- 6d56acb: Nitro (Nuxt) handlers and SvelteKit `+server` handlers declare the endpoints they serve: `server/api/invoices/[id].delete.ts` is `DELETE /api/invoices/{id}`, and `src/routes/api/orders/[id]/+server.ts` serves `/api/orders/{id}` for each method it exports. A request a client in the workspace sends is joined to the handler that answers it, in the dependencies and the Slice View, `aburi explain` lists the routes, and `aburi diff` reports a handler whose file moved to another path as an API change.
  
  SvelteKit's `fallback` export and a Nitro file with no method suffix answer only the methods no other handler of the path is written for, so a `GET` is joined to the `GET` handler alone where there is one. A framework plugin declares such an endpoint with `fallback: true`, which the IR records on the route.
  
  Compared with a stored IR, such requests report as dependencies added; no fingerprint moves.

### Patch Changes

- 353b1ff: Every first-party plugin's manifest now carries the version of the package it ships in, where each said `0.0.0`. The IR's `generator.plugins[]`, `aburi vocab` and `aburi doctor` name the release that ran, and `aburi diff --base <ir> --head <ir>` warns when the two sides loaded different releases of a plugin, whose changed classification otherwise read as edits. A stored extraction cache is filled again once, since its entries are checked against the manifests.
  
  `defineEffectsManifest` of `@aburi/plugin-registry/plugin-input` takes the plugin's version as a required third argument, and `EffectsPluginManifest["version"]` is a `string`. A call without it is refused when the plugin loads.
- Updated dependencies: `@aburi/core@0.12.0`, `@aburi/types@0.12.0`

## 0.1.0

### Minor Changes

- dff03ec: New package `@aburi/framework-sveltekit` classifies the exports of a SvelteKit app's route modules under `src/routes` and of its hooks files, each as `framework:sveltekit:<role>`: a `+server` module's request handlers (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`, `HEAD`, `QUERY` and `fallback`), the `load` of `+page`, `+layout`, `+page.server` and `+layout.server`, a `+page.server` module's `actions` and each of its form actions (`actions.default`, `actions.create`, …), `entries`, the page options (`prerender`, `ssr`, `csr`, `trailingSlash`, `config`), and the hooks `handle`, `handleFetch`, `handleError`, `handleValidationError`, `init`, `reroute` and `transport`. `derivedBy` names each role's export and the `route-path:<path>` a route module serves, with groups dropped and `[x+..]`/`[u+..]` escapes decoded. The actions object is followed through the module's bindings (`actions = acts`, a spread of an object the module declares), and an export initialised with a function by name (`export const DELETE = wipe`) calls it. A `handle` built with `sequence(...)` from `@sveltejs/kit/hooks`, nested ones included, names the handles it runs as middleware, with a call to each, so their effects reach it and removing one is a logic change; an `if` around `error(...)`, `redirect(...)` or `invalid(...)` from `@sveltejs/kit` is a guard. The project is the nearest `package.json`'s directory, or the Component's root where the Component is rooted below it outside `src/`. Every role but a page option counts as an entry point in the report.
  
  Component detection now records `sveltekit` for `@sveltejs/kit`, apart from the `svelte` it implies, and `aburi init` writes `framework-sveltekit` for it, and no longer warns of no plugin for a framework its component records beside one whose plugin builds on it (`svelte` beside `sveltekit`). A component that declares its frameworks in `aburi.json` and lists only `svelte` for a SvelteKit app now rules the SvelteKit plugin out: list `sveltekit` too. `@aburi/core` exports helpers for framework plugins: `parentNode` and `moduleRoot`, which walk up a syntax tree, `topLevelValue`, which reads what a top-level binding is declared with, `moduleExportNames`, which maps a module's local bindings to the names it exports them under at run time (`default` for `export default`, overloads once, type-only exports left out), `propertyKeyName`, which reads the name of an object property's key, `projectRoot`, the directory a framework's file conventions are read from, and `IMPLIED_FRAMEWORKS`. The tRPC, Express and NestJS plugins use them in place of their own copies.

### Patch Changes

- Updated dependencies: `@aburi/core@0.11.0`, `@aburi/types@0.11.0`
