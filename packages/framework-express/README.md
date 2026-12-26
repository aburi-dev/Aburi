# @aburi/framework-express

Express framework plugin for `@aburi/core`. Classifies Router instances, HTTP
route handlers, middleware, error-handling middleware, and sub-router mount
points into `framework:express:*` extKinds so downstream tooling can group them
in the workspace projection.

Recognised shapes:

| Source shape | `extKind` | Signal |
|---|---|---|
| `const r = Router()` / `const r = express.Router()` | `framework:express:router` | Router factory call bound to that const's own declarator; in `const a = 1, r = Router()` only `r` |
| `app.get('/users', h)` / `router.post(…)` | `framework:express:route` | member call whose leaf is `get`/`post`/`put`/`patch`/`delete`/`options`/`head`/`all` and handed a handler after its path |
| `app.use((req, res, next) => …)` | `framework:express:middleware` | `.use(…)` with an arity-3 inline handler |
| `app.use(logger)` | `framework:express:middleware` | `.use(…)` handed an identifier (confidence: `medium`) |
| `app.use(cors())` / `app.use(express.json())` | `framework:express:middleware` | `.use(…)` handed a call, as a middleware factory's result is (confidence: `medium`) |
| `app.use((err, req, res, next) => …)` | `framework:express:error-middleware` | `.use(…)` with an arity-4 handler |
| `app.use('/api', router)` / `app.use('/api', express.Router())` / `app.use('/users', require('./users'))` | `framework:express:mount` | `.use(…)` handed a Router, one the module binds or a factory's call, wherever it stands; or `.use(path, …, x)` whose last handler `x` is a name the module does not declare as a function, or a `require(…)` or a member of one |
| `function registerRoutes(app: Express) { app.get(…) }` | `framework:express:registrar` | a function that registers on a parameter typed `Express`, `Application`, `Router` or `IRouter`; `high` where Express's own import binds the type, `medium` where the name alone says so. A `Router` or `Application` another package exports is none |
| `export default (app) => { app.get("/users", h) }` / `module.exports = (app) => { … }` | `framework:express:registrar` | a function that registers on a first parameter with no type (or `any` or `unknown`), confidence `medium`. Either the parameter is named `app` or `router` and takes a route: a path beginning with `/`, answered by anything but an inline function of fewer than two parameters, which has no response to answer with. Or the file imports Express, and the parameter takes a `use`, or a route a function of two parameters or a name the module declares or imports answers |
| `function createApp() { const app = express(); app.use(…) }` | `framework:express:registrar` | a function that registers on an app or a Router it makes itself |

Inside `.use(...)` an arity-4 handler wins over any other shape. Then a mount: a
Router among the handlers, with a path or none and whatever middleware runs
ahead of it (`app.use("/admin", requireAuth, adminRouter)`, `app.use(api)`), and
after a path the last handler, unless it is a name the module declares as a
function or a call to anything but a Router factory or `require`. Then
middleware, tagged by the first of `arity-3`, `identifier-arg` and
`factory-call` its arguments show (`app.use(cors(), logger)` is
`identifier-arg`). A path is a string, a template, a regular expression, a name
the module binds to a string with `const`, or an array of them; handlers in an
array are read as if written one by one.

Express takes a Router and a middleware function alike in `.use(…)`, so
the name alone does not say which. A mount is `high` only when the file imports
Express and `x` is a Router the module binds at its top level
(`const api = express.Router()`, exported or not, with `const`, `let` or `var`)
or a Router factory's call (`express.Router()`). A name the module declares as a
function, or binds to an arrow or a function expression, is middleware. Any
other name (one it imports, `const api = createApiRouter()`, a sub-app
`const v1 = express()`, a class or a global) and a `require(…)` are a mount at
`medium`. Any other call (`express.static("public")`, `rateLimit(…)`) is
middleware, as a factory's result is.

A route method's name is shared vocabulary (`map.delete(key)`,
`settings.get("port")`, Express's own settings getter `app.get("env")`), so a
call is a route only when its arguments have a registration's shape. The first
argument is taken as the path, and its shape is not checked, so
`app.get(ROUTES.users, h)` is a route. At least one argument after it must be
handler-shaped: an inline function, an identifier, a member path (`users.list`,
`handlers["list"]`), a call (`asyncHandler(h)`,
`passport.authenticate("local")`), a choice between those
(`isProd ? cached : live`, `custom || fallback`, `options.handler ?? fallback`),
or an array or spread of them. Data in the handler's place does not count, so
`axios.post(url, { id })` is not a route, but an identifier can name data as
well as a function, so `cache.put(key, value)` is one. Two shapes have no path
to skip, and a handler alone makes them a route: a chain that has called
`.route(path)` with a literal path beginning with `/`, on any receiver and at
any depth (`app.route("/users").get(listUsers).post(createUser)`), and a call
whose first argument is a spread (`app.get(...routeArgs)`).

Arguments and a route's receiver chain are read through `as`, `satisfies`, `!`
and parentheses, as `@aburi/lang-typescript` reads them to name the
registration, and so is a Router's initializer:
`app.use(logger as RequestHandler)` is middleware as `app.use(logger)` is,
`app.route("/users")!.get(h)` is a route as `app.route("/users").get(h)` is,
and `const r = express.Router() as express.Router` is a Router.

`derivedBy` names the call `<receiver>.<method>`, read off the syntax tree as
`@aburi/lang-typescript`'s `call-statement:` entry is: the method called and
the name the receiver chain starts from, through those wrappers and every call
on the way. `app.get("/users", h)`, `(app as Express).get("/users", h)`, the
same call wrapped over two lines or with a comment before `.get`, and
`app.route("/users").get(h)` all give `framework:express:route:app.get`, and
`app.use(cors()).use("/api", apiRouter)` gives
`framework:express:mount:app.use`. A Router is named by its factory the same
way: `Router`, `express.Router`, and `require.Router` for
`require("express").Router()`. No entry carries the source's line breaks,
indentation or comments, so reformatting a call leaves its entries as they
were. A route chain that registers several methods is one Symbol, named after
its last, and `derivedBy` names that method first and then each other method in
the order the chain registers them:
`app.route("/users").get(listUsers).post(createUser)` gives
`framework:express:route:app.post` and `framework:express:route:app.get`, so a
filter on either method finds the chain.

A route or `use` registration also names its middleware, which `@aburi/core`
writes to the Symbol's `middleware` and the logic fingerprint reads, so a route
that loses its authorization check is a logic change the report names
(`- middleware requireAdmin`) rather than a reformat. For a route it is
every handler argument but the last, the handler; for `use`, every argument
after the path, the router a mount hands over included; in a chain, each
registration's in the order the chain makes them. An `all` with a later method
in its chain (`app.route("/users").all(requireUser).get(listUsers)`) runs ahead
of each of them, so every argument it takes is middleware. A `use` path is
whatever Express reads as one, so `["/a", "/b"]`, `/^\/admin/` and ``
`/v${version}` `` are skipped as `"/admin"` is, and so is a name the module binds
to a string with `const` (`app.use(API_PREFIX, apiRouter)`). A path held in any
other name, one the module imports among them, cannot be told from middleware by
the syntax, so it is named, and called, as middleware.

One Symbol holds every route a statement registers. Where it holds several, as
a `.route(path)` chain or `app.get("/a", requireUser, listA).post("/b",
createB)` does, each entry names the method it guards, so the list says which
method each guard is on:
`app.route("/users/:id").get(getUser).put(requireAdmin,
updateUser).delete(deleteUser)` names `get:`, `put:requireAdmin` and `delete:`.
A route that takes no middleware is the bare mark (`get:`), which runs nothing,
so moving a guard to another method, adding a method or dropping one is a logic
change (`- middleware delete:requireAdmin`), not a reformat. A
`.route(path)` chain is qualified and marked even while it holds one method
(`app.route("/users").get(listUsers)` names `get:`), so adding a method or
dropping one changes the list by that method's entries alone. A plain
`app.get("/users", requireAdmin, listUsers)` names `requireAdmin`, its method
being in the Symbol's name already, and what a `use` takes is never prefixed.

Arrays and spreads of arrays are flattened, as Express flattens them. An inline
function is left out, since its body is the registration's own and already
read. Each entry is named from the syntax tree, so line breaks, comments and
quote style do not reach it: `requireAdmin`, `auth.required`, `handlers.auth`
for `handlers["auth"]`, a factory with what it is handed, strings in double
quotes and an object's members in key order (`requireRole("admin")` for
`requireRole('admin')`, `cors({ credentials: true, origin })` for
`cors({ origin, credentials: true })`), so an option that changed is a changed
middleware; `…` for a function among the arguments, `...guards` for a spread
whose contents the statement does not show, and `<computed>` for what no text
spells. A `use` with no path is named by its arguments
already, so changing them makes it another registration rather than a changed
one; app-level `app.use(mw)` above a route is its own registration and is not
counted toward that route.

Confidence is `high` when the file imports the `express` package or one of its
subpaths (or reaches Express via CommonJS `require('express')`) and `medium`
otherwise — the classification survives so the workspace projection still
surfaces the shape, but consumers can treat medium-confidence rows as
candidates for review. A shape the syntax cannot confirm is `medium` even then:
middleware handed a name or a call, which is not arity-checked, and a mount of a
name the module does not bind to a Router, or of a `require(…)`. The import is read from the file's parsed import list,
so the line breaks it is written with do not matter and a commented-out import
does not count. The list holds a CommonJS `require("express")` too. When it
names no `express`, the source is read as tokens, with comments skipped and
literals read whole, for an import or a `require` call the list missed (one the
parser lost to a syntax error, or an import inside a `declare module` block).
JSX text with a quote or backtick in it can mislead that reading on the lines it
spans.

Every handler a registration names is also a call it makes, since Express runs
it: `app.get("/users", requireAdmin, listUsers)` calls `requireAdmin` and
`listUsers`, so call resolution links them to their declarations and their
effects propagate to the route. Swapping `listUsers` for a handler that deletes
is then a logic change that reports the write. The same holds for what `use`
and a mount hand over (`app.use("/admin", adminRouter)` calls `adminRouter`),
and for every registration of a chain. A call is added for what a name spells:
an identifier, a member path from a name, `handlers["list"]` as
`handlers.list`, inside arrays and spreads of arrays. An inline function is the
registration's own body, a factory (`requireRole("admin")`,
`asyncHandler(listUsers)`) is a call the registration already makes, and a
spread whose contents the statement does not show (`...guards`), a computed
member and a member of `this` name no Symbol, so none of them adds one. What a
factory is handed gets no call of its own: `asyncHandler(listUsers)` links
`asyncHandler`, not `listUsers`.

## Registrations in a function

`@aburi/lang-typescript` reads only a module's top-level statements as registrations, so the routes
a function registers are no Symbols of their own. The function holds them instead: each entry of its
`middleware` follows the method and the path it was written for, as one string, a registration that
takes none being the string alone.

```ts
export function registerRoutes(app: Express) {
  app.use(audit)                                     // "use /" audit
  app.get("/users", listUsers)                       // "get /users"
  app.delete("/users/:id", requireAdmin, dropUser)   // "delete /users/:id" requireAdmin
}
```

So a route that loses its authorization check in a function is a logic change that names the route
and the check, and the function calls each handler it names, whose effects reach it. The method and
path are quoted so that a diff, reading the entry as code, takes no path segment for a name. The
entries keep the order the statements are written in, the one Express matches requests in, and a path
the source does not spell is `<computed>`.

- A parameter typed `string` or `RegExp`, or defaulting to a string, is the path of the `use` it is
  handed to first, and no middleware. One with no such type is named, since it may be a guard.
- The statements read are the function's own, those under an `if`, a loop, a `try` or a `switch`
  included, on the app it is handed and on any app or Router a `const` of its body makes.
- A name the function binds itself, a parameter or a `const`, is no handler the module declares, so
  it is named and not called.
- A function that only hands the app on, to a function the module declares or imports
  (`registerUsers(app)`), has no extKind, but the routes it leads to are served through it (see
  [Routes](#routes)). Its parameter is typed as one of Express's, or has no type and is named `app`
  or `router`.

## Not classified today

- A `.route()` chain whose path is not a literal starting with `/`
  (`app.route(USERS_PATH).get(requireUser, listUsers)`): `route` is shared
  vocabulary (`db.route("users")`), so each method is read as a plain
  registration whose first argument is its path, and `requireUser` is neither
  middleware nor a call.
- A route handler declared on its own (`function getUsers(req, res) {…}`) keeps
  its own kind, a plain `function` Symbol. The registration that names it is
  the route, and calls it.
- Type-level inferences (whether a `Handler` typed function argument is an
  Express handler). The arity heuristic used here is the most reliable
  pre-LSP signal for a middleware / error-middleware split.
- A name a destructuring pattern pulls out of a `Router()` call
  (`const { stack } = Router()`) — the binding is not the Router, only
  something read off it.
- A route whose only handler is awaited (`app.get(p, await makeHandler())`) or
  constructed (`app.get(p, new AsyncHandler(h))`) — either is ordinarily data
  when handed to a `put` or a `post` (`axios.post(url, new FormData(form))`).
- An argument behind an old-style type assertion (`app.get(p, <RequestHandler>h)`,
  `app.use(<RequestHandler>logger)`) — `@aburi/lang-typescript` does not read
  through `<T>x` either, and the two readers have to agree.
- A route registered on a name an `app.route(path)` call was bound to
  (`const r = app.route("/users")`, then `r.get(h)`) — `r.get(h)` is shaped
  like `cache.get(key)`, and the plugin reads one statement at a time, so it
  cannot see where `r` came from.
- An `app.route(...)` chain whose path is not a literal beginning with `/`
  (`app.route(USERS_PATH).get(h)`) — `route` is shared vocabulary too, and a
  builder's `db.route("users").delete(id)` has the same shape.

- A registration in a class's method (`class Server { routes() { this.app.get(…) } }`) or in a
  function handed to another (`versions.forEach((v) => app.get(…))`).
- A registration under an `if` or another block at the module's top level
  (`if (process.env.DEBUG) app.get("/debug", h)`): `@aburi/lang-typescript` reads only the
  module's own statements as registrations.

## Routes

A registration declares the endpoints it serves on the app or router its chain starts from,
which the scan writes to its `routes` and matches requests to: `router.get("/:id", h)` serves
`GET /{id}`, `app.all("/health", h)` every method, and `router.route("/").get(a).post(b)` both
verbs. A path may be a name the module binds to a string with `const` (`app.get(ITEMS, h)`), alone
or in an array, and one with an optional parameter or group is served with it and without:
`/items/:id?` at `/items` and `/items/{id}`, `/users{/:id}/posts` at `/users/posts` and
`/users/{id}/posts`. Express 5's `*path` takes one segment at least (`{path}/{...}`) and
`{*path}` any number. Only a name the scan knows for an app or a router serves routes: a `const` an `express()`
call initializes is an app, served from the root, and one `Router()` initializes a router, served
where it is mounted. So a client call that has a registration's shape (`axios.get("/x", cfg)`)
serves nothing, and neither does an app a function of the workspace makes.

`app.use("/api", users)` serves what `users` serves under `/api`, the name resolved where the call
is written, an import included: a router mounted twice is served at both prefixes. A path in a
`const` the module declares is read as that path, and `app.use(auth, users)` mounts both at the
root where the module declares `auth` as a function. A module loaded in place mounts what it
gives: `app.use("/users", require("./users"))` what `module.exports` is, and
`require("./users").router` its member. Where `./users` is an ES module, `require` gives its
namespace, which Express refuses, so only a member of it, `.default` included, mounts anything.

A function that registers on the app or router it is handed serves its routes where that app is
served: `registerRoutes(app)` at a module's top level, beside `const app = express()`, serves
`GET /users` for the function's `app.get("/users", h)`, and one handed a router mounted at `/api`
serves `GET /api/users`. It mounts what its own `use` mounts, and what a function it hands the app
on to registers.

A router or a function whose mount the scan cannot read — inside a function that makes the app
itself, at a path an import holds, a template with substitutions, a concatenation or a regular
expression — is served under a prefix no file says (`*/{id}`), which a request matches only through
the segments the route writes. A route whose path is a regular expression, a repeated parameter
(`:id+`) or a name the module does not bind to a string declares nothing, and neither does what a
function registers on an app or a Router it makes itself.
[`endpoint-matching.md`](../../docs/design/endpoint-matching.md) has the contract.

## Install

```bash
pnpm add -D @aburi/framework-express
```

## Usage

```ts
import { expressFrameworkPlugin } from "@aburi/framework-express"
```

The plugin's `provides.frameworks: ["express"]` matches `@aburi/core`'s
Component autodetect against a workspace `express` npm dependency. Adding
`"@aburi/framework-express"` to `aburi.json`'s `frameworks` array wires it into
the scan pipeline.

## See also

- [`docs/design/lang-plugin.md`](../../docs/design/lang-plugin.md) — the framework `classifySymbol` contract this plugin implements.
- [`docs/design/extension-vocab.md`](../../docs/design/extension-vocab.md) — how framework `extKind` namespaces (`framework:express:*`) plug into the shared vocab.
- [`docs/extend/plugin-development.md`](../../docs/extend/plugin-development.md) — plugin authoring walkthrough with cross-references to this package's tests.
