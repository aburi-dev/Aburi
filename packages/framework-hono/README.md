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
| `const app = new Hono()` / `new Hono<{ Bindings: Env }>().basePath("/api")` / `factory.createApp()` | `framework:hono:app` | a module-level const bound to `new` of `Hono` from `hono`, `hono/tiny` or `hono/quick`, of `OpenAPIHono` from `@hono/zod-openapi`, or to a factory's `createApp()`, imported under any name or through a namespace, through a chain of Hono's methods that hands the app back (`.request()` does not) |
| `const v1 = app.basePath("/v1")` | `framework:hono:app` | a const bound to another app's `basePath`: a view whose routes are served in that app, under both base paths |
| `app.get("/users/:id", h)` / `app.on(["PUT", "DELETE"], "/posts/:id", h)` | `framework:hono:route` | a module-level `get`/`post`/`put`/`patch`/`delete`/`options`/`all` handed an optional path and then handlers, or `on` handed methods, a path or paths, and handlers; also a const bound to such a chain on an app it does not make (`const route = app.get(…)`, kept for its type) |
| `app.use("*", cors(), logger)` | `framework:hono:middleware` | a module-level `use`, with or without a path |
| `app.route("/books", books)` | `framework:hono:mount` | a module-level `route` handed a path and the sub-app |
| `app.onError((err, c) => …)` | `framework:hono:error-handler` | a module-level `onError` |
| `app.notFound((c) => …)` | `framework:hono:not-found-handler` | a module-level `notFound` |
| `const auth = createMiddleware(async (c, next) => …)` / `defineMiddleware(…)` / `const auth: MiddlewareHandler = …` | `framework:hono:middleware-definition` | a const bound to `createMiddleware` from `hono/factory`, to `defineMiddleware` from `hono/handler`, to a factory's `createMiddleware` or `defineMiddleware`, or annotated with Hono's `MiddlewareHandler` |

A chain is one Symbol, named after its outermost call, as
`@aburi/lang-typescript` names every registration: `app.get("/a", a).post("/b", b)`
is one `framework:hono:route` registering both. A chain is read up to the
first call that is not one of Hono's registrations, so an app whose declaration
chains one keeps what came before it.

## What a registration hands Hono

Hono takes its handlers as arguments, and tells a path from a handler by
whether the first one is a string. The plugin reads the first argument as:

- the path, where it is a string or a name the module binds with `const` to one;
- a handler, where it is a function the module declares, or a name the module
  binds to a function or to a call;
- a path the module does not spell, where it is a member (`ROUTES.users`), an
  imported name, a `let` or a name the module does not bind, and more arguments
  follow it; handed alone, it is the handler.

What reaches the arguments is read: a spread of an array written in place is
its entries, and what `composeHandlers`, `defineHandler` (curried with its
options first or not) or a factory's spread `createHandlers` is handed is
registered one by one, as Hono registers them, so
`app.delete("/users/:id", ...factory.createHandlers(requireAdmin, remove))` is a
route guarded by `requireAdmin`. A spread whose contents the statement does not
show (`...handlers`) is a handler that may hold middleware too.

## Confidence

A registration is `high` on a name the module binds to an app it makes, or to a
view of one, and `medium` on any other name in a file written against Hono: one
that imports `hono`, one of its entry points or an `@hono/` package, or, where
it imports no other router (`express`, `fastify`, `fastify-plugin`, an
`@fastify/` package), one whose package depends on Hono and on no other router.
Where the package depends on Hono and Express or Fastify, only an import says
which a file is written against, so a file importing neither is left alone. A
name the module binds to anything else (`const cache = new Map()`), and one an
import of another package binds (`chai.use(chaiAsPromised)`, `i18n.use(Backend)`),
is no app.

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
  narrows with a pattern (`:id{[0-9]+}`), a segment that opens with `{` or
  holds `*` beside other characters, or a path the module does not spell,
  declares nothing;
- `@hono/zod-openapi`'s `openapi(route, handler)` and `openapiRoutes` register
  at the path their route objects hold, which is not read, so a later
  registration handed no path declares none; `doc(path, …)` and `doc31` move
  the current path to the one they are handed, and `mount(path, handler)` keeps
  it.

`app.route(path, subApp)` mounts the sub-app under the path, so its routes are
served there, joined to the mounting app's prefix; at a path the module does not
spell, under a prefix no file says (`*/`). A sub-app written in place
(`app.route("/x", new Hono().get(…))`) is no name, so it is mounted nowhere and
its routes are not declared. An app and every view the module binds of it share
their routes, as Hono's `basePath` clone does, so wherever one is mounted, the
other's routes are served there too: `app.route("/api", users)` serves
`users.get("/:id")` at `/api/users/{id}` for
`export const users = base.basePath("/users")`.

An app is served from the root where its module exports it by default
(`export default app`), writes it as its default export's `fetch`
(`export default { fetch: app.fetch }`), or hands it or its `fetch` to a `serve`
or `handle` call (`serve(app)`, `Bun.serve({ fetch: app.fetch })`,
`export const GET = handle(app)`); any other app no mount reaches is served
under a prefix no file says (`*/`).

The report names a Slice a route, or an app whose own chain registers routes, is
the entry point of after its methods, in code-unit order, and the path the scan
serves it at, mounts included (`DELETE /api/orders/{id}`). Where that is no one
path known from the root, it falls back on the path the registration writes: a
Symbol that registers one route at one path, and nothing the plugin does not
read, records that path, base path included, in `derivedBy`
(`framework:hono:path:/api/users/:id`), with its methods
(`framework:hono:method:GET`).

## Middleware

A route's middleware is every handler it takes but the last, a trailing spread
included, and a `use`'s is every handler it takes, by name:
`app.get("/admin", requireUser, requireRole("admin"), (c) => …)` names
`["requireUser", "requireRole(\"admin\")"]`. Removing one is a logic change of
the route.

A chain making more than one registration, route or `use`, puts every method
and path a registration answers ahead of each name, written as one string
literal, and marks a registration that takes none by that literal alone, as
Hono's RPC style chains every route of an app:

```ts
new Hono().use("/admin/*", requireAdmin).get("/admin", list).get("/a", requireUser, list)
// ['"use /admin/*" requireAdmin', '"get /admin"', '"get /a" requireUser']
```

The method is lower-cased, `all` for `all` or `*`; the path is the one the
chain writes, its own base paths ahead of it, with `<computed>` for a piece the
statement does not spell, and `/*` for a `use` handed none. An `on` gives one
literal for each path, and under it each method, the order Hono registers them
in.

## Calls

A registration calls every handler its chain hands Hono by name, middleware and
handler alike, what a composer or `createHandlers` is handed included, and a
mount calls the sub-app it names, so the database read a middleware makes is a
propagated effect of the route it guards. A first argument read as a path is no
call.

## Not classified today

- A registration inside a function, or under an `if`: only a module's top-level
  statements are registrations.
- A `basePath` written in another file than the routes registered on its app.
  A route registered on an app the file imports is declared at the path it
  writes, so it is matched by what it writes, under the app's mounts.
- A handler handed first through a name or member the module does not bind,
  ahead of more handlers (`app.get(imported, h)`): it is read as the path such a
  name more often is, so it is neither middleware nor called.
- What `app.mount(path, handler)` serves, another framework's app, and the route
  `@hono/zod-openapi`'s `openapi(route, handler)` declares: neither is a route,
  and their handlers are not called.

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

`aburi init` lists `@aburi/framework-hono` ahead of `@aburi/framework-express`,
as the first plugin that classifies a Symbol wins and Express's reads
`app.get("/a", h)` on any name as a route of its own. In a package that depends
on both, this plugin leaves to Express's every file that imports Express, and
every file that imports neither, as only an import says which such a file is
written against: a route registered on a Hono app another file makes is then
read as Express's. A package that depends on Hono alone is not read by the
Express plugin at all.

## See also

- [`docs/design/lang-plugin.md`](../../docs/design/lang-plugin.md): the framework `classifySymbol` contract this plugin implements.
- [`docs/design/endpoint-matching.md`](../../docs/design/endpoint-matching.md): how the routes it declares are matched to requests.
- [`docs/extend/plugin-development.md`](../../docs/extend/plugin-development.md): the plugin authoring walkthrough.
