# @aburi/framework-fastify

Fastify framework plugin for `@aburi/core`. Classifies Fastify instances,
routes, hooks, plugin registrations, error and not-found handlers, and plugin
functions into `framework:fastify:*` extKinds, names the hooks that run ahead
of each route's handler as its middleware, and links each route to the hooks
and handlers Fastify calls for it, so their effects reach the route.

Recognised shapes:

| Source shape | `extKind` | Signal |
|---|---|---|
| `const app = Fastify()` / `fastify({ … })` / `require("fastify")()` / `Fastify().withTypeProvider<T>()` | `framework:fastify:instance` | a module-level const bound to a call of the `fastify` package's factory, imported by default, as `fastify`, through a namespace or with `require` |
| `app.get("/users", h)` / `app.post("/users", { preHandler: auth }, h)` / `app.get("/users", { handler: h })` | `framework:fastify:route` | a module-level `get`/`head`/`post`/`put`/`delete`/`options`/`patch`/`all` handed a path and then a handler, or options that carry one |
| `app.route({ method: ["GET", "HEAD"], url: "/health", handler })` | `framework:fastify:route` | a module-level `route` handed one object written in place with `method`, `url` (or `path`) and `handler` |
| `app.addHook("onRequest", authenticate)` | `framework:fastify:hook` | a module-level `addHook` handed a name and a handler; `derivedBy` carries `hook:<name>` |
| `app.register(users, { prefix: "/users" })` | `framework:fastify:register` | a module-level `register` handed a plugin written elsewhere; `derivedBy` carries `prefix:<prefix>` |
| `app.register(async (child) => { … }, { prefix: "/v1" })` | `framework:fastify:plugin` | a module-level `register` handed a plugin written in place, or wrapped in place by `fastify-plugin` |
| `app.setErrorHandler(fn)` | `framework:fastify:error-handler` | a module-level `setErrorHandler` |
| `app.setNotFoundHandler({ preHandler: limit }, fn)` | `framework:fastify:not-found-handler` | a module-level `setNotFoundHandler`, read as a route |
| `export default fp(async (fastify) => { … })` | `framework:fastify:plugin` | a const holding `fastify-plugin`'s wrapper called on a function written in place |
| `const users: FastifyPluginAsync = async (fastify) => { … }` | `framework:fastify:plugin` | a function written with a type whose name starts `FastifyPlugin`, through `:`, `as` or `satisfies` |
| `export async function routes(app: FastifyInstance) { app.get(…) }` | `framework:fastify:plugin` | a function that registers on its first parameter, typed `FastifyInstance` |
| `async function routes(fastify, options) { fastify.get(…) }` | `framework:fastify:plugin` | a function that registers on its first parameter, where the file imports `fastify`, `fastify-plugin` or an `@fastify/` package, or the parameter is named `fastify`; confidence `medium` |

## Confidence

A module-level registration is `high` on a name the module binds to an
instance it makes, and `medium` on any other name in a file that imports
`fastify`, `fastify-plugin` or an `@fastify/` package. In a file that imports
none of them it is not classified, so `cache.get("/key", fallback)` is left
alone. A plugin is `high` where `fastify-plugin` wraps it or a Fastify type
names it in a file that imports Fastify, and `medium` where only what it
registers on its first parameter says so.

## Middleware

A route's middleware is the hooks Fastify runs ahead of its handler, in the
order it runs them: `onRequest`, `preParsing`, `preValidation`, then
`preHandler`, and in each the context's before the route's own.

- A context's hooks are what `addHook` adds on its instance, at the module's
  top level or in a plugin, and what a plugin registered through
  `fastify-plugin` adds, since that plugin runs in its parent's context. A
  plugin's context inherits its parent's.
- Fastify merges a route's hooks once its context has loaded, so a hook added
  after the route counts.
- A route's own hooks are what its options hand those four hooks, a function or
  an array, where the options are an object written in place.
- A hook that runs after the handler (`onSend`, `onResponse`, …) is no
  middleware, but the route still calls it.
- An inline hook is not named: its body belongs to the `addHook` registration,
  or to the plugin.

A module-level route keeps bare names (`["authenticate", "requireAdmin"]`).

A plugin's routes are no Symbols of their own, since `@aburi/lang-typescript`
reads only a file's top-level statements as registrations. So the plugin names
each route it serves after its method and full path, a space between them:

```text
get / fastify.authenticate
get /:id limit
delete /admin/:id requireAdmin
```

Other plugins write `:` there, but a path holds `:` itself. A route that takes
no middleware is marked by its method and path alone (`get /health`). The
handler `setNotFoundHandler` sets is `not-found <prefix>`. The entries are
ordered by path, then method, since Fastify finds a route by both, so
reordering routes is no change. A module-level chain of routes
(`app.get("/a", a).post("/b", b)`) is named the same way.

A prefix is joined as Fastify joins one:

- one `/` between the two parts, and `/` under a prefix is the prefix;
- a prefix held in a name is `<computed>`;
- a plugin registered through `fastify-plugin` takes no prefix, as Fastify
  ignores it.

## Calls

A route calls every hook Fastify runs for it, its context's and its own, then
its handler, where the source names them. A plugin calls the same for each route
it serves, plus each plugin it registers by reference and each error handler it
sets. So the database read an `onRequest` hook makes is a propagated effect of
every route in its context.

## Schemas

A module-level route's `derivedBy` carries the parts of the request and reply
its `schema` option validates (`schema:body,response`), or `schema` alone where
the schema is held in a name.

## Not classified today

- A plugin's prefix where it is registered from another file. The plugin's
  routes are named by their own paths, and the `register` that mounts the plugin
  carries the prefix in `derivedBy`.
- `module.exports = async function (fastify) { … }`. An assignment is a
  statement of the module, not a Symbol, so nothing names that function. Name it
  (`async function routes(fastify) { … }` and `module.exports = routes`) and it
  is read.
- A registration in a function that is not the plugin's own body, such as
  `routes.forEach((r) => fastify.get(r.path, r.handler))`, or one under an `if`.
  Only the statements written directly in a plugin's body are read.
- The `query` shorthand. Too many clients share the name, so a `QUERY` route is
  read only through `route({ method: "QUERY", … })`.
- `void app.register(…)`. `@aburi/lang-typescript` reads `await` before a
  registration, not `void`.
- A child plugin that an `await`ed `register` loads before its parent adds a
  hook. That child loads without the hook, but this reading names the hook for
  it anyway.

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

## See also

- [`docs/design/lang-plugin.md`](../../docs/design/lang-plugin.md): the framework `classifySymbol` contract this plugin implements.
- [`docs/design/extension-vocab.md`](../../docs/design/extension-vocab.md): how framework `extKind` namespaces (`framework:fastify:*`) plug into the shared vocab.
- [`docs/extend/plugin-development.md`](../../docs/extend/plugin-development.md): the plugin authoring walkthrough.
