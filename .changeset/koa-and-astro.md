---
"@aburi/framework-koa": minor
"@aburi/framework-astro": minor
"@aburi/lang-typescript": minor
"@aburi/core": minor
"@aburi/framework-hono": minor
"@aburi/markdown-projection": minor
"@aburi/cli": minor
"@aburi/framework-sveltekit": patch
---

**framework-koa** is new: it reads Koa apps, the routers of `@koa/router` and `koa-router`, their routes, middleware and mounts (`routes()`, `koa-mount`, `koa-compose`, `koa-combine-routers`, `koa-route`), and the functions that register on an app or a router they are handed or make. Each route is declared at the path it is served at, through every prefix and mount across files, and names the middleware ahead of its handler.

**framework-astro** is new: it reads the endpoints under `src/pages`, the site's middleware with what `sequence()` composes, and the actions `src/actions` holds, each endpoint and action at the path it is served at, with the functions of the app's own it is wrapped in as its middleware. `.astro` files are not read.

`aburi init` writes them for a package that depends on `koa` or `astro`, with `effects-node` beside both and `effects-fetch` beside Astro's. `aburi diff --fail-on middleware-removed` reads what guarded a route of the two: a Koa app's or router's `use`, an entry of an Astro `sequence(…)`, and the wrapper of an endpoint or an action.

**lang-typescript** makes a Symbol of its own of a top-level `router.del("/users/:id", handler)` and `router.redirect("/old", "/new")`, as it does of a `router.get(…)`. Both were part of `<module>`.

**core** exports `valuesReturnedBy`, what a function's own statements return, `statementsRunBy`, those of the blocks it holds among them, and `isInlineFunction`. What `wrapperName` asks of each argument is told its position too.

**framework-hono** no longer exports `HonoImports` and `honoImportsOf`, which nothing but the plugin read. **framework-sveltekit** shares its reading of `sequence()` and of `actions` with the new plugins; what a scan records of it is unchanged.
