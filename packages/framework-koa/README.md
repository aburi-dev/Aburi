# @aburi/framework-koa

Koa framework plugin for `@aburi/core`. Classifies Koa apps, the routers of
`@koa/router` and `koa-router`, what is registered on either and the functions that
register it into `framework:koa:*` extKinds, names the middleware each route runs
behind, links each to the functions Koa calls for it, so their effects reach it, and
declares the path each route is served at, so a `fetch` or axios request in the
workspace is matched to it.

Recognised shapes:

| Source shape | `extKind` | Signal |
|---|---|---|
| `const app = new Koa()` | `framework:koa:app` | a const made with `koa`'s class, wrapped (`websockify(new Koa())`) or not |
| `const router = new Router({ prefix: "/users" })` | `framework:koa:router` | a const made with `@koa/router`'s or `koa-router`'s, with or without `new`, what its own chain registers included |
| `router.get("/:id", auth, show)`, `router.redirect("/old", "/new")` | `framework:koa:route` | a top-level statement whose chain registers a route |
| `app.use(users.routes())`, `app.use(mount("/admin", admin))` | `framework:koa:mount` | one that mounts a router or an app; or a const that holds what does (`const api = compose([users.routes(), pets.routes()])`) |
| `app.use(auth)`, `router.use("/admin", auth)` | `framework:koa:middleware` | one that adds middleware alone |
| `function register(app: Koa) { app.use(…) }`, `export default () => { const router = new Router(); …; return router }` | `framework:koa:registrar` | a function that registers on an app or a router it is handed, makes or reaches; and a module's own code in a condition, a loop or a function it calls in place (`connect().then(() => { … })`) |
| `const auth: Koa.Middleware = async (ctx, next) => …`, `compose([auth, log])` | `framework:koa:middleware-definition` | a function or a const typed as Koa's middleware, a function whose parameters are typed as its context, or a const that holds what `koa-compose` makes of others |

The packages are read by whatever name the file imports them under, with `import` or
`require` (`require("koa-router")()`). `koa-mount`, `koa-compose`,
`koa-combine-routers` and `koa-route` are read as what they make.

A top-level call is a Symbol of its own, named after the call it ends in
(`router__get__$users__d0`).

## Confidence

A classification is `high` where the file itself makes the app or the router, or
types it as Koa's. One the file imports, or a function is handed with no type, is read
by what is called on it at `medium`: where the file imports one of Koa's packages, or
where its package depends on Koa and on no framework whose calls read the same
(Express, Fastify, Hono, Vue, Nuxt); and where the name says what it is (`app`,
`adminRouter`, `server`) or a route is registered on it, at a path and answered by what
can be a function, so an HTTP client's `api.get("/users", options)` is none.

## Routes

Each route is declared at the path Koa serves it at:

- by its method, `del` as `DELETE`, `all` and `redirect` as any, `register` by the
  list of methods it is given; a route may be named (`router.get("user", "/:id", show)`)
  or given a list of paths;
- under the router's `prefix`, its option or what `prefix()` sets last, and under every
  mount: `router.use("/v1", users.routes())`, `mount("/admin", admin)`, a router
  mounted on another, across modules;
- through the functions and the methods that register or give routers, called on an app
  (`register(app)`, `register({ router })`) or for what they return
  (`app.use(api().routes())`), what they make in a `try` or an `if` included. One handed
  an app and a router puts the router's routes where it mounts it on the app;
- constants, `+` and templates are read, and a path that starts with something the
  module does not say is under a prefix the scan does not know (`*/users`), as is a
  router nothing the scan reads mounts;
- `:id` is `{id}`, a last `(.*)`, `*name` or `:rest*` the rest of the path, and an
  optional `:id?` or `{/:id}` gives two paths. A regular expression, a parameter
  narrowed by a pattern (`:id(\\d+)`) and text beside a parameter declare no route.

## Middleware

A route names what runs ahead of its last handler, and a `use` everything it is given:

```ts
router.get("/admin", requireUser, requireRole("admin"), show)
// ["requireUser", "requireRole(\"admin\")"]
router.use("/admin", requireUser)
// ["\"use /admin\" requireUser"]
```

A Symbol that registers more than one route, a router's own chain or a registrar, names
each behind the method and path it runs at (`"get /admin" requireUser`). What
`compose([a, b])` holds is named one by one, in place.

Every handler handed by name is a call, so what `requireUser` and `show` read are
propagated effects of the route.

## Not classified today

- A route's own Symbol does not name what the router or the app it is on was given with
  `use`; the statement that gives it does.
- `module.exports = router.routes()` and the default export of one: the routes are
  under a prefix the scan does not know, since nothing names what the module exports.
- Routers held in a class's fields, and ones a loop loads from the files of a directory.
- A top-level `router.del(…)` or `router.redirect(…)` at a path nothing in the statement
  shows to be one, as an imported constant (`router.del(PATHS.user, remove)`).
- `router.param()`, whose handler runs for the routes that hold the parameter.
- `koa-joi-router`'s `route({ method, path, handler })`.
- `app.on("error", …)`.

## Install

```bash
pnpm add -D @aburi/framework-koa
```

## Usage

```ts
import { koaFrameworkPlugin } from "@aburi/framework-koa"
```

The plugin's `provides.frameworks: ["koa"]` matches the framework component detection
records for a package that depends on `koa`, and `aburi init` proposes it there.

## See also

- [`docs/design/lang-plugin.md`](../../docs/design/lang-plugin.md): the framework `classifySymbol` contract this plugin implements.
- [`docs/design/endpoint-matching.md`](../../docs/design/endpoint-matching.md): how the routes it declares are matched to requests.
