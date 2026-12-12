---
"@aburi/framework-nitro": minor
"@aburi/core": minor
"@aburi/cli": minor
"@aburi/markdown-projection": minor
---

New package `@aburi/framework-nitro` classifies the server routes and server middleware of a Nuxt app or a Nitro project: the default export of each file under `server/api` (served under `/api`) and `server/routes` as `framework:nitro:route`, and under `server/middleware` as `framework:nitro:middleware`. A Nuxt app's local layers (`layers/<name>/server/`) are read too, and a Nitro project's `api/`, `routes/` and `middleware/` at its root as well. `derivedBy` names the method a `.get` / `.post` / … suffix restricts a route to (`framework:nitro:route:POST`), a `.ws` WebSocket handler, a `.dev` / `.prod` / `.prerender` build, and the route Nitro registers (`route-path:/api/invoices/:id`, with `[...]` as `**` and groups left out). What an object handler runs ahead of it, `onRequest` (h3 1) or `middleware` (h3 2), is the Symbol's `middleware`, with a call to each function the object or a definer is handed by name, so their effects reach the route and removing one is a logic change. Both roles count as entry points in the report. In a package that records neither `nuxt` nor `nitro`, a handler is classified only when a definer builds it or the file imports `h3`, `nitro` or `nitropack`.

Component detection now records `nuxt` for `nuxt`, implying `vue` and `nitro`, and `nitro` for `nitropack` and `nitro`; `aburi init` writes `framework-nitro` for them. A component that lists `framework-nitro` among its frameworks is told to write `"nuxt"` or `"nitro"`.
