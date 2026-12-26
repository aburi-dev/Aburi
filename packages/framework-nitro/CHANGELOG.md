# @aburi/framework-nitro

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

- 715cd5e: New package `@aburi/framework-nitro` classifies the server routes and server middleware of a Nuxt app or a Nitro project: the default export of each file under `server/api` (served under `/api`) and `server/routes` as `framework:nitro:route`, and under `server/middleware` as `framework:nitro:middleware`. A Nuxt app's local layers (`layers/<name>/server/`) are read too, and a Nitro project's `api/`, `routes/` and `middleware/` at its root as well. `derivedBy` names the method a `.get` / `.post` / … suffix restricts a route to (`framework:nitro:route:POST`), a `.ws` WebSocket handler (`.ws` and `.query` in a Nitro project alone, as the nitropack 2 a Nuxt app runs on reads neither), a `.dev` / `.prod` / `.prerender` build, and the route Nitro registers (`route-path:/api/invoices/:id`, in Nitro 2's spelling, with `[...]` as `**` and groups left out). What an object handler runs ahead of it, `onRequest` in a Nuxt app (h3 1), `middleware` on h3 2's `defineHandler` and `defineValidatedHandler`, and both in a Nitro project, is the Symbol's `middleware`, with a spread in the object, a WebSocket handler's `upgrade` and the app's own wrapper named too, and a call to each function the object, a definer or a wrapper is handed by name, so their effects reach the route and removing one is a logic change. A definer nested in another is read through. The project is the nearest `package.json`'s directory, or the Component's root where the Component is rooted below it. Both roles count as entry points in the report. In a package that records no framework, a handler is classified only when a definer builds it or the file imports `h3`, `nitro` or `nitropack`.
  
  Component detection now records `nuxt` for `nuxt`, implying `vue` and `nitro`, and `nitro` for `nitropack` and `nitro`; `aburi init` writes `framework-nitro` for them. `@aburi/core` exports `projectRoot`, the directory a framework's file conventions are read from. A component that lists `framework-nitro` among its frameworks is told to write `"nuxt"` or `"nitro"`.

### Patch Changes

- Updated dependencies: `@aburi/core@0.11.0`, `@aburi/types@0.11.0`
