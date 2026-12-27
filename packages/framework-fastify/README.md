# @aburi/framework-fastify

Fastify framework plugin for `@aburi/core`. Classifies Fastify instances,
routes, hooks, plugin registrations, error and not-found handlers, and plugin
functions into `framework:fastify:*` extKinds, names the hooks that run ahead
of each route's handler as its middleware, links each route to the hooks and
handlers Fastify calls for it, so their effects reach the route, and declares
the URL each route is served at, through the prefixes of every file that
registers its plugin, so the requests that ask for it find it.

Recognised shapes:

| Source shape | `extKind` | Signal |
|---|---|---|
| `const app = Fastify()` / `fastify({ … })` / `require("fastify")()` / `Fastify().withTypeProvider<T>()` | `framework:fastify:instance` | a module-level const bound to a call of the `fastify` package's factory, imported by default, as `fastify`, through a namespace or with `require` |
| `app.get("/users", h)` / `app.post("/users", { preHandler: auth }, h)` / `app.get("/users", { handler: h })` | `framework:fastify:route` | a module-level `get`/`head`/`post`/`put`/`delete`/`options`/`patch`/`all` handed a path and then a handler, or options that carry one: a function, a name, a member, a call, or a choice between them (`flag ? purge : list`) |
| `app.route({ method: ["GET", "HEAD"], url: "/health", handler })` | `framework:fastify:route` | a module-level `route` handed one object written in place with `method`, `url` (or `path`) and `handler`, written as a pair, a name alone or a method |
| `app.addHook("onRequest", authenticate)` | `framework:fastify:hook` | a module-level `addHook` handed a name and a handler; `derivedBy` carries `hook:<name>` |
| `app.register(users, { prefix: "/users" })` | `framework:fastify:register` | a module-level `register` handed a plugin by name, `require("./users")` or `import("./users")`; `derivedBy` carries `prefix:<prefix>` |
| `app.register(async (child) => { … }, { prefix: "/v1" })` | `framework:fastify:plugin` | a module-level `register` handed a plugin written in place, or wrapped in place by `fastify-plugin` |
| `app.setErrorHandler(fn)` | `framework:fastify:error-handler` | a module-level `setErrorHandler` |
| `app.setNotFoundHandler({ preHandler: limit }, fn)` | `framework:fastify:not-found-handler` | a module-level `setNotFoundHandler`, read as a route |
| `export default fp(async (fastify) => { … })` | `framework:fastify:plugin` | a const or default export holding `fastify-plugin`'s wrapper called on a function written in place |
| `async function routes(fastify) { … }` beside `export default fp(routes)` | `framework:fastify:plugin` | a function the module hands `fastify-plugin` by name |
| `const users: FastifyPluginAsync = async (fastify) => { … }` | `framework:fastify:plugin` | a function written with a type whose name starts `FastifyPlugin`, through `:`, `as` or `satisfies` |
| `export async function routes(app: FastifyInstance) { app.get(…) }` | `framework:fastify:plugin` | a function that registers on its first parameter, typed `FastifyInstance` |
| `async function routes(fastify, options) { fastify.get(…) }` | `framework:fastify:plugin` | a function that registers on its first parameter, where the file imports `fastify`, `fastify-plugin` or an `@fastify/` package, or the parameter is named `fastify`; confidence `medium`. A first parameter typed with a name that does not start `Fastify` (`cache: Cache`) is no instance, so its function is no plugin |
| `export function build() { const app = Fastify(); app.get(…); return app }` | `framework:fastify:factory` | a function that makes an instance in a `const` of its body and registers on it |

## Confidence

A module-level registration is `high` on a name the module binds to an
instance it makes, or to one of those through `withTypeProvider`
(`const server = app.withTypeProvider<T>()`), and `medium` on any other name in a file that imports
`fastify`, `fastify-plugin` or an `@fastify/` package. In a file that imports
none of them it is not classified, so `cache.get("/key", fallback)` is left
alone. A plugin is `high` where `fastify-plugin` wraps it or a Fastify type
names it in a file that imports Fastify, and `medium` where only what it
registers on its first parameter says so. A factory is `high`.

A function that only hands the instance it is handed to other functions
(`function registerAll(app: FastifyInstance) { registerUsers(app) }`) registers
nothing itself, so it has no extKind; the routes of what it calls are served
through it all the same. A function one instance is handed several times, by one
caller or by several, registers on it once.

## Routes

The plugin declares where each route is served, for the scan to compose over
every file it reads: an instance is served at the root, a `register` mounts the
plugin it is handed at its prefix, and a function called with the instance
(`registerUsers(app)`) serves its routes where the instance is. So the
`GET /v1/users/{id}` a plugin serves is in the IR as its `routes` however many
files its prefixes are written in, a request to that URL gets an edge to the
plugin, and moving a prefix is a change of it.

A plugin is followed through an import, `import("./users")`, `require("./users")`
and `module.exports`. A `const` string the module writes is the path or the
prefix it is named for. A plugin the scan sees no registration of, or sees one
under a prefix its file does not spell, is served under `*/`, any prefix. A
route whose path the file does not spell to its end declares none, nor does one
Fastify matches by a rule the IR has no form for: a parameter a pattern narrows
(`:id(\d+)`), text beside a parameter in one segment, or a wildcard within one.

## Middleware

A route's middleware is the hooks Fastify runs ahead of its handler, in the
order it runs them: `onRequest`, `preParsing`, `preValidation`, then
`preHandler`, and in each the context's before the route's own.

- A context's hooks are what `addHook` adds on its instance, at the module's
  top level or in a plugin, on the instance or on a name `withTypeProvider`
  binds to it, and what a plugin registered through `fastify-plugin` adds,
  since that plugin runs in its parent's context. A plugin's context inherits
  its parent's.
- The registrations load as Fastify loads them: in the order written, each
  plugin before the statement after its `register`, whether or not it is
  `await`ed. A hook reaches its context and every context made under it by
  then, so a child's own hook runs ahead of one its parent adds after the
  child's `register`.
- Fastify merges a route's hooks once every plugin has loaded, so a hook added
  after the route counts.
- A route's own hooks are what its options hand those four hooks, a function or
  an array, where the options are an object written in place.
- A hook that runs after the handler (`onSend`, `onResponse`, …) is no
  middleware, but the route still calls it.
- An inline hook is not named: its body belongs to the `addHook` registration,
  to the plugin, or to the route, whose body holds the functions its options
  hold.
- What the options may hand Fastify and the plugin does not read leaves a mark
  after the route's hooks: `...protectedRoute` for a spread, or for options
  held in a name (`app.get("/a", protectedRoute, h)`), and `<computed>` for a
  computed key. A hook written beside a spread is still named, though the
  spread may replace it.

A module-level route written with a shorthand method keeps bare names
(`["authenticate", "requireAdmin"]`), its method and path being in its name.

A plugin's routes are no Symbols of their own, since `@aburi/lang-typescript`
reads only a file's top-level statements as registrations. So the plugin names
each route it serves after its method and full path, written as one string,
then each name:

```text
"get /" fastify.authenticate
"get /:id" limit
"delete /admin/:id" requireAdmin
```

The method and path are quoted so that a diff, reading the entry as code, does
not take a path segment for a name: renaming a handler and its path together
is then a logic change, not a rename. A route that takes no middleware is
marked by its method and path alone (`"get /health"`). The handler
`setNotFoundHandler` sets is `"not-found <prefix>"`. The routes are ordered by
path, then method, since Fastify finds a route by both, so reordering routes
is no change. A module-level chain of routes (`app.get("/a", a).post("/b", b)`)
and a module-level `route()` are named the same way.

Ahead of its routes, a plugin, a factory or a `register` names each plugin it
registers by reference, after the full prefix the file gives it, with whatever
else its options hand it, in the order they load:

```text
"register /users" users
"register" rateLimit, { max: 100 }
"register /v1" require("./orders")
"get /health"
```

So taking a plugin out, moving it under another prefix, or raising the limit it
is handed, is a logic change of the code that registers it, and the report names
both sides.

A prefix is joined as Fastify joins one:

- one `/` between the two parts, and `/` under a prefix is the prefix;
- a prefix held in a `const` string the module writes is that string, and any
  other the file does not spell is `<computed>`;
- a plugin registered through `fastify-plugin` takes no prefix, as Fastify
  ignores it, unless `fastify-plugin` is handed `{ encapsulate: true }`, which
  makes it a plugin like any other.

## Plugins the module declares

A plugin the module declares at its top level — a function, or a const holding
`fastify-plugin`'s wrapper — takes the prefix and the hooks of each place the
module registers it by name, as one written in place does:

```ts
async function routes(fastify) { fastify.get("/a", a) }
app.addHook("onRequest", authenticate)
app.register(routes, { prefix: "/v1" })   // routes: '"get /v1/a" authenticate'

const auth = fp(async (f) => { f.addHook("onRequest", verify) })
app.register(auth)
app.get("/a", a)                          // middleware: ["verify"]
```

Its routes are named on the plugin's own Symbol, under each place the module
registers it; the `register` stays a `framework:fastify:register` that calls
the plugin. A function `fastify-plugin` is handed anywhere in the module runs
in its parent's context under any name, as `fastify-plugin` marks the function
itself. A plugin the module does not register is read as written, under no
prefix.

## Calls

A route calls every hook Fastify runs for it, its context's and its own, then
its handler, where the source names them. A plugin calls the same for each route
it serves, plus each plugin it registers by reference and each error handler it
sets. So the database read an `onRequest` hook makes is a propagated effect of
every route in its context.

## Schemas

A module-level route's `derivedBy` carries the parts of its `schema` option
Fastify validates the request by or serializes the reply by — `body`,
`querystring` (or `query`), `params`, `headers` and `response` —
(`schema:body,response`), with `<computed>` where a spread or a computed key
may add more, or `schema` alone where the schema is held in a name or names
none of them. What else a schema holds, such as what `@fastify/swagger`
documents, is no part of the contract.

## Not classified today

- The hooks of a plugin's parent where another file registers it. The plugin's
  middleware names its routes by the paths its own file gives them, behind its
  own hooks, and the entry of the code that registers it names its prefix. A
  plugin from another file registered through `fastify-plugin` adds no hooks to
  the routes of the file that registers it either, and a prefix handed to it is
  read as one, though Fastify ignores it there.
- `module.exports = fp(async function (fastify) { … })`. A call assigned to
  `module.exports` is no Symbol, so nothing names that function. A function
  declared by name and handed over (`module.exports = fp(routes)`) is read, with
  its routes under `*/`, since a `require` of the file reaches no name.
  `module.exports = async function (fastify) { … }` is read in full.
- The directories `@fastify/autoload` registers: the plugins in them are served
  under `*/`.
- A registration in a function that is not the plugin's own body, such as
  `routes.forEach((r) => fastify.get(r.path, r.handler))`, or one under an `if`.
  Only the statements written directly in a plugin's body are read, through
  `await`, `void` and `return`.
- Where the instance a function hands back is served (`const app = build()`): a
  route registered on it is left unplaced, and a plugin is served under `*/`.
- A route's options held in a name are not read, beyond the mark they leave;
  a `route()` handed options held in a name is no route.
- A call on what a decorator holds (`app.redis.get(key, onValue)`) is no
  registration, so a decorator that registers routes is not read either.
- The `query` shorthand. Too many clients share the name, so a `QUERY` route is
  read only through `route({ method: "QUERY", … })`.

## Install

```bash
pnpm add -D @aburi/framework-fastify
```

## Usage

```ts
import { fastifyFrameworkPlugin } from "@aburi/framework-fastify"
```

The plugin's `provides.frameworks: ["fastify"]` matches `@aburi/core`'s
Component autodetect against a workspace `fastify` npm dependency, and
`aburi init` proposes it. Adding `"@aburi/framework-fastify"` to `aburi.json`'s
`frameworks` array wires it into the scan pipeline.

In a workspace that depends on Express too, list `@aburi/framework-fastify`
ahead of `@aburi/framework-express`: the first plugin that classifies a Symbol
wins, and Express reads `app.get("/a", { preHandler: guard }, h)` as a route of
its own, without the hooks.

## See also

- [`docs/design/lang-plugin.md`](../../docs/design/lang-plugin.md): the framework `classifySymbol` contract this plugin implements.
- [`docs/design/extension-vocab.md`](../../docs/design/extension-vocab.md): how framework `extKind` namespaces (`framework:fastify:*`) plug into the shared vocab.
- [`docs/extend/plugin-development.md`](../../docs/extend/plugin-development.md): the plugin authoring walkthrough.
