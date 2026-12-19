# @aburi/framework-hono

Hono framework plugin for `@aburi/core`. Classifies Hono apps, routes,
middleware, sub-app mounts, error and not-found handlers, and middleware
definitions into `framework:hono:*` extKinds, names the handlers ahead of each
route's last as its middleware, links each registration to the handlers Hono
calls for it, so their effects reach it, and declares the path each route is
served at, so a `fetch` or axios request in the workspace is matched to it.

Recognised shapes:

| Source shape | `extKind` | Signal |
|---|---|---|
| `const app = new Hono()` / `new Hono<{ Bindings: Env }>().basePath("/api")` / `factory.createApp()` | `framework:hono:app` | a module-level const bound to `new` of `Hono` from `hono`, `hono/tiny` or `hono/quick`, of `OpenAPIHono` from `@hono/zod-openapi`, or to a factory's `createApp()`, through any chain of Hono's methods |
| `const v1 = app.basePath("/v1")` | `framework:hono:app` | a const bound to another app's `basePath`: a view whose routes are served in that app, under both base paths |
| `app.get("/users/:id", h)` / `app.on(["PUT", "DELETE"], "/posts/:id", h)` | `framework:hono:route` | a module-level `get`/`post`/`put`/`patch`/`delete`/`options`/`all` handed an optional path and then a handler, or `on` handed methods, a path or paths, and a handler; also a const bound to such a chain on an app it does not make (`const route = app.get(…)`, kept for its type) |
| `app.use("*", cors(), logger)` | `framework:hono:middleware` | a module-level `use`, with or without a path |
| `app.route("/books", books)` | `framework:hono:mount` | a module-level `route` handed a path and the sub-app |
| `app.onError((err, c) => …)` | `framework:hono:error-handler` | a module-level `onError` |
| `app.notFound((c) => …)` | `framework:hono:not-found-handler` | a module-level `notFound` |
| `const auth = createMiddleware(async (c, next) => …)` / `factory.createMiddleware(…)` / `const auth: MiddlewareHandler = …` | `framework:hono:middleware-definition` | a const bound to `createMiddleware` from `hono/factory`, to a factory's `createMiddleware`, or annotated with Hono's `MiddlewareHandler` |

A chain is one Symbol, named after its outermost call, as
`@aburi/lang-typescript` names every registration: `app.get("/a", a).post("/b", b)`
is one `framework:hono:route` registering both.

## Confidence

A registration is `high` on a name the module binds to an app it makes, or to a
view of one, and `medium` on any other name in a file that imports `hono`, one
of its entry points or an `@hono/` package, or whose package depends on Hono.
A name the module binds to anything else (`const cache = new Map()`) is no app,
and a file written against no Hono is not classified.

## Routes

Each route is declared at the path Hono serves it at:

- a registration handed no path serves at the last one its chain wrote, as Hono
  does (`app.get("/a", list).post(create)` serves `POST /a`); a new app starts
  at `/`, and a statement on a name where the file does not say, so one handed
  no path there declares none;
- every base path the module's `basePath` calls give the app comes first,
  through any view of it;
- `all` serves every method, and `on` each method it is handed, upper-cased;
- `:id` is a parameter, a trailing `*` any run of segments, and an optional
  last parameter (`/posts/:id?`) two paths, with and without it; a path Hono
  narrows with a pattern (`:id{[0-9]+}`), or one held in anything but a string
  the module binds, declares nothing.

`app.route(path, subApp)` mounts the sub-app under the path, so its routes are
served there, joined to the mounting app's prefix. An app is served from the
root where its module exports it by default (`export default app`), writes it as
its default export's `fetch` (`export default { fetch: app.fetch }`), or hands it
or its `fetch` to a `serve` or `handle` call (`serve(app)`,
`Bun.serve({ fetch: app.fetch })`, `export const GET = handle(app)`); any other
app no mount reaches is served under a prefix no file says (`*/`).

The report names a Slice a route is the entry point of after its methods and
the path the scan serves it at, mounts included (`DELETE /api/orders/{id}`).
Where that is no one path known from the root, it falls back on the path the
registration writes: a route whose Symbol registers one route at one path
records that path, base path included, in `derivedBy`
(`framework:hono:path:/api/users/:id`), with its methods
(`framework:hono:method:GET`).

## Middleware

A route's middleware is every handler it takes but the last, and a `use`'s is
every handler it takes, by name: `app.get("/admin", requireUser,
requireRole("admin"), (c) => …)` names `["requireUser", "requireRole(\"admin\")"]`.
Removing one is a logic change of the route. A chain registering several
routes prefixes each name with the method it guards (`["get:requireUser",
"post:"]`).

## Calls

A registration calls every handler its chain hands Hono by name, middleware and
handler alike, and a mount calls the sub-app it names, so the database read a
middleware makes is a propagated effect of the route it guards.

## Not classified today

- A registration inside a function, or under an `if`: only a module's top-level
  statements are registrations.
- A `basePath` written in another file than the routes registered on its app.
  A route registered on an app the file imports is declared at the path it
  writes, so it is matched by what it writes, under the app's mounts.
- A first argument held in a name the module binds to no string: Hono tells a
  path from a handler by its value, so such a name is read as a handler.
- `app.mount(path, handler)`, which serves another framework's app, and
  `@hono/zod-openapi`'s `openapi(route, handler)`.

## Install

```bash
pnpm add -D @aburi/framework-hono
```

## Usage

```ts
import { honoFrameworkPlugin } from "@aburi/framework-hono"
```

The plugin's `provides.frameworks: ["hono"]` matches `@aburi/core`'s Component
autodetect against a workspace `hono` npm dependency, and `aburi init` proposes
it. Adding `"@aburi/framework-hono"` to `aburi.json`'s `frameworks` array wires
it into the scan pipeline.

In a package that depends on Express too, list `@aburi/framework-hono` ahead of
`@aburi/framework-express`: the first plugin that classifies a Symbol wins, and
Express reads `app.get("/a", h)` on any name as a route of its own. A package
that depends on Hono alone is not read by the Express plugin at all.

## See also

- [`docs/design/lang-plugin.md`](../../docs/design/lang-plugin.md): the framework `classifySymbol` contract this plugin implements.
- [`docs/design/endpoint-matching.md`](../../docs/design/endpoint-matching.md): how the routes it declares are matched to requests.
- [`docs/extend/plugin-development.md`](../../docs/extend/plugin-development.md): the plugin authoring walkthrough.
