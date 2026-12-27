---
description: "The language, framework and effects plugins Aburi ships: TypeScript and JavaScript with Vue and Svelte components, Python, Go, Rust, NestJS, Next.js, React Router and Remix, SvelteKit, Nuxt and Nitro, Astro, Express, Fastify, Hono, Koa, React, tRPC, FastAPI, Flask, Django and Django REST framework, gin, axum, Prisma, Drizzle, Kysely, TypeORM, Mongoose, BullMQ, Redis, pino, winston, OpenTelemetry."
---

# Supported stacks

Aburi ships as a small CLI plus plugins. Install the ones that match your
project. `aburi init --with-suggestions` will name them for you, from what your
manifests depend on. The one it can miss is `@aburi/effects-fetch`: the
runtime's own `fetch` is in no manifest, so `init` names that plugin for Next.js,
Nuxt, Nitro, SvelteKit, Astro, Remix and React Router's framework mode, and any other
project that calls the global `fetch` adds it itself.

## At a glance

What each language plugin reads, and what the framework and effects plugins add on top of it.
How fast and how completely it does so on real repositories is on [Benchmarks](/benchmarks/).

| | TypeScript and JavaScript | Python | Go | Rust |
|---|---|---|---|---|
| Symbols, rules, and calls across files | ✓ | ✓ | ✓ | ✓ |
| Workspaces split into Components | pnpm, npm, Yarn, Bun, nx | uv, Hatch, Poetry, `pyproject.toml` | `go.work`, `go.mod` | Cargo |
| Calls a language server you configure helps resolve | `this.` and `super.` calls, with `typescript-language-server`, or `tsc --lsp` from TypeScript 7; `aburi init` writes it, off | none: a server adds columns only | none: `gopls` adds columns only | none: `rust-analyzer` adds columns only |
| [Frameworks](#frameworks) | ✓ | FastAPI, Flask, Django | gin | axum |
| [Effects](#effects) | ✓ | — | — | — |
| A request joined to the route that serves it | `fetch`, Nuxt's `$fetch`, axios, Hono, OpenAPI and tRPC clients to NestJS, Express, Fastify, Hono, Koa, Next.js, Nitro, React Router, SvelteKit, Astro and tRPC routes, and to the routes of the Python, Go and Rust frameworks | the routes: a request of the TypeScript front end to a FastAPI, Flask or Django route; Python's own HTTP clients are not read | the routes, as for Python: gin's | the routes, as for Python: axum's |
| Algebraic data types and exhaustive `match` | — | — | — | ✓ |
| Measured on public repositories every month | ✓ | — | — | — |

## Languages

You need one language plugin per language in the repository.

| Package | Covers |
|---|---|
| `@aburi/lang-typescript` | `.ts`, `.mts`, `.cts`, `.tsx`, `.js`, `.mjs`, `.cjs`, `.jsx`, and the `<script>` blocks of `.vue` and `.svelte` components |
| `@aburi/lang-python` | `.py` |
| `@aburi/lang-go` | `.go` |
| `@aburi/lang-rust` | `.rs` |

Parsing runs on tree-sitter WASM, so you get no native build step and no
compiler in the loop.

A CommonJS `require("…")` counts as an import, so a `.js` or `.cjs` file gets
the framework and effect classification an ESM file gets. At the top of a
file, `const x = require("m")`, `const { a } = require("m")` and
`const a = require("m").a`, with or without `export`, also bind their names for
call resolution, as the matching `import` would. A `require()` anywhere else
records only that the file loads the module, and one a function receives as a
parameter is that function's own and is not read. What a module assigns to
`module.exports` or to a member of `exports`, a function written there or the
name of a declaration (`module.exports = router`, `exports.run = run`), is what
it exports, as an `export` would make it.

In a Vue or Svelte component, the plugin reads the `<script>` blocks
(`<script setup>` and `<script>` in Vue, `<script>` and `<script module>` in
Svelte) as one module, at the component's own lines. Their declarations are
Symbols under their own names. Every component is its module's default
export, `<default>`, which holds what the instance script runs each time the
component is created, `const { count } = useCounter()` among it, and the
functions of an Options API object the module script exports
(`export default { methods: { … } }`), so a call from a component into a
composable or a store in a `.ts` file resolves like any other, and so does a
construction of the component. The same object exported from a `.ts` or `.js`
file, such as a Workers, Bun or Deno `export default { fetch(request) { … } }`,
is that module's `<default>`, holding its functions' calls and rules. The template is
not read: a handler bound only in markup (`@click="save"`) is not a call, and
an edit to markup alone shows no change.

The Python plugin reads modules, classes, functions and methods with their
decorators, the rules their bodies state, and the imports a call goes through:
relative imports, and absolute ones from a package, a `src/` layout or another
member of a uv, Hatch or Poetry workspace, each member of which becomes a
Component. So does each project in a directory of its own, such as a service
beside an npm workspace, where the repository's root declares neither a Python
project nor a uv or Hatch workspace. A repository that is one project, with its
`pyproject.toml` at the root, is one Component. FastAPI, Flask and Django are read by
[plugins of their own](#frameworks); queries through SQLAlchemy or Django's ORM read
as plain calls.

The Go plugin reads Go up to 1.27: a package's functions, methods with their receivers,
types, constants and variables, the rules their bodies state, and the calls
between them: within a package, whichever of its files declares the callee,
into another package of the module through its import path, and into another
module of a `go.work` workspace. Each module becomes a Component named after
its module path, wherever in the repository it is. gin is read by a [plugin of its
own](#frameworks). A call through an interface, Echo's routes and GORM's queries read
as plain calls. A receiver whose type no file declares stays
unresolved, with `gopls` configured too: [LSP enrichment](../design/lang-go.md)
adds the columns a declaration starts and ends at, and asks about no Go call.

The Rust plugin reads a crate's functions, the methods its `impl` blocks and
traits declare, its structs, enums, traits, constants and statics, the rules
their bodies state, a `match` arm by arm, and the calls between them: through
`use`, `mod`, `crate::` and `super::` paths, through a value whose type the
code declares or constructs, through `dyn Trait` to the type implementing it,
and into another package of a Cargo workspace, each package of which becomes a
Component, as does each package of a repository without one. It writes the functional vocabulary as well: an enum is an
algebraic data type, so adding a variant shows on its API; a function whose
body is one `match` is marked exhaustive when its arms name every variant;
and an `async fn` or one returning a `Future` or a `Stream` is an effect
wrapper. axum is read by a [plugin of its own](#frameworks). Macros are not
expanded, and actix-web and sqlx calls read as plain calls. A receiver whose type the code does not write stays unresolved,
with `rust-analyzer` configured too: [LSP enrichment](../design/lang-rust.md)
adds the columns a declaration starts and ends at, and asks about no Rust call.

## Frameworks

A framework plugin is what turns a class into "an HTTP endpoint" in the report.
Install as many as apply. They do not conflict. In a monorepo, a package whose `package.json`
depends on a framework Aburi detects is not read by the plugins of the other frameworks
Aburi detects (a Next.js, React Router or Remix package counts as depending on React), so the
React plugin your front end needs leaves the API package's `useDatabase` alone. Where two plugins
recognise one function, the first in `aburi.json` decides what it is, so the plugin of a framework
built on React goes before `@aburi/framework-react`, and `@aburi/framework-express`, which reads a
route call on any receiver, after every other but React's, as `aburi init` writes them.

| Package | Recognises |
|---|---|
| `@aburi/framework-nestjs` | `@Module`, `@Controller`, `@Injectable`, `@Catch`, GraphQL resolvers and WebSocket gateways; HTTP (`@Sse` included), microservice, WebSocket, gRPC and GraphQL handlers; `@Cron` / `@Interval` / `@Timeout` / `@OnEvent` handlers; guards, interceptors, pipes and filters on a handler, or on a controller, resolver or gateway class; which class `@Inject` and a module's `providers` hand a constructor, so `this.repo.save()` reaches the class the container constructs |
| `@aburi/framework-next` | App Router files (`page`, `layout`, `route`, `template`, `loading`, `error`, `not-found`), noting a `"use client"` / `"use server"` directive at the top of one; Pages Router pages, `pages/api` routes, `getServerSideProps` / `getStaticProps` / `getStaticPaths` / a static `getInitialProps`, `_app`, `_document`, `_error`, `404` and `500`; server actions, the exports of any `"use server"` module; `middleware.ts` / `proxy.ts`; the functions of the app's own any of these is wrapped in (`withAuth(handler, { role: "admin" })`), named as its middleware; an `if` whose consequence calls `redirect()`, `notFound()` or another function of `next/navigation` that never returns is a guard |
| `@aburi/framework-react-router` | React Router's framework mode and Remix: a route module's `loader`, `action`, `clientLoader`, `clientAction`, `middleware`, `clientMiddleware`, component, `ErrorBoundary`, `HydrateFallback`, `meta`, `links`, `headers` and `shouldRevalidate`, and the root module's `Layout`; a route module is one `app/routes.ts` names, a file route of the directory `flatRoutes()` reads (of `app/routes/` in a Remix app with no route config), one that imports its generated `./+types/` types, or, at low confidence, one exporting a data function where the route config holds what the plugin cannot read, its URL path kept in the IR's `derivedBy` and, for a `loader` and an `action`, matched to the requests that ask for it; the middleware a route's server and browser functions run behind, and the functions of the app's own an export is wrapped in; and the route config itself, whose entries name each path with the modules a request to it goes through |
| `@aburi/framework-sveltekit` | Under `src/routes`, a `+server` module's request handlers (`GET`, `POST`, … and `fallback`), the `load` of `+page`, `+layout`, `+page.server` and `+layout.server`, a page's form `actions` and each action, `entries` and the page options, each with its route's URL path kept in the IR's `derivedBy`; the server hooks' `handle` (naming the handles `sequence()` composes), `handleFetch`, `handleError` and `init`, the client hooks and the universal `reroute` and `transport`; the functions of the app's own a `load`, a handler or an action is wrapped in, named as its middleware; an `if` whose consequence calls `error()`, `redirect()` or `invalid()` is a guard |
| `@aburi/framework-nitro` | Nuxt's and Nitro's server routes and server middleware: the default export of each file under `server/api` (served under `/api`), `server/routes` and `server/middleware` (and a Nitro project's own `api/`, `routes/` and `middleware/`), with the route's URL path and the method a `.get` / `.post` / … suffix names kept in the IR's `derivedBy`; what an object handler runs ahead of it (h3 1's `onRequest`, h3 2's `middleware`) and the app's own handler wrapper with its options; an `if` that throws `createError()` or returns `sendRedirect()` is a guard |
| `@aburi/framework-astro` | The `.js` and `.ts` endpoints under `src/pages` (`GET`, `POST`, … and `ALL`), with `getStaticPaths` and `prerender`, each served at its file's path; the `onRequest` of `src/middleware`, naming what `sequence()` composes, and middleware written with `defineMiddleware` or typed as Astro's; the actions `src/actions` holds, each served at `/_actions/<name>`; the functions of the app's own an endpoint, `onRequest` or an action is wrapped in, named as its middleware. `.astro` files are not read |
| `@aburi/framework-express` | Router instances, route handlers, middleware, error handlers, mount points, and functions that register on the app they are handed or make (`registerRoutes(app)`, `createApp()`), whose routes are named, each with its middleware, on the function. Not read: a registration in a class's method, in a callback, or under an `if` at a module's top level |
| `@aburi/framework-fastify` | Instances, routes (`get` / `post` / … and `route()`), hooks, plugin registrations and their prefixes, error and not-found handlers, and plugin functions; each route's `onRequest` / `preParsing` / `preValidation` / `preHandler` hooks, its context's included, named as its middleware, and a plugin's routes named under the full path a prefix written in the same file gives them, a plugin the file declares and registers by name included; the URL each route is served at, through the prefixes of every file that registers its plugin, matched to the requests that ask for it; and a function that makes the instance itself (`build()`) |
| `@aburi/framework-hono` | Apps (`new Hono()`, `OpenAPIHono`, `basePath()` views, a factory's `createApp()`), routes (`get` / `post` / … `all` and `on`), `use` middleware, `route()` sub-app mounts, `onError` and `notFound` handlers, and middleware written with `createMiddleware` or `defineMiddleware` or typed `MiddlewareHandler`; each route's handlers ahead of the last named as its middleware, what `composeHandlers`, `defineHandler` or `createHandlers` is handed included, and its full path, every base path and mount the scan reads included, kept for matching requests to it; the app a module exports by default or hands to `serve` / `handle` served from the root |
| `@aburi/framework-koa` | Apps, the routers of `@koa/router` and `koa-router`, routes (`get` / `post` / … `del`, `all`, `register`, `redirect`), `use` middleware, mounts (`routes()`, `koa-mount`, `koa-combine-routers`), what `koa-compose` makes of others, middleware typed as Koa's, and functions that register on an app or a router they are handed or make; each route's handlers ahead of the last named as its middleware; the path each route is served at, through every `prefix` and mount, across files |
| `@aburi/framework-fastapi` | Apps and routers (`FastAPI()`, `APIRouter()`), path operations by decorator or `add_api_route`, WebSocket endpoints, middleware, exception and event handlers, and functions that register on the app they are handed or make; each route's dependencies named as its middleware, a decorator's, a parameter's `Depends` / `Security` (`Annotated` included) and those its router and `include_router` add; the path each route is served at, through every `prefix` and `include_router`, across files |
| `@aburi/framework-flask` | Apps and blueprints, view functions (`route`, `get` / `post` / …, `add_url_rule`), `MethodView` and `View` classes, `before_request`, `after_request` and error handlers; the decorators under a route's, and a class view's `decorators`, named as its middleware; the path each view is served at, through `url_prefix` and `register_blueprint` |
| `@aburi/framework-django` | URLconfs (`path`, `re_path`, `include`), Django REST framework's routers, class-based views, viewsets and their `@action`s, `@api_view` functions, and any function a `urls.py` names; the decorators, mixins, `permission_classes`, `authentication_classes` and `throttle_classes` a view runs behind named as its middleware, and the `MIDDLEWARE` and `REST_FRAMEWORK` defaults of the settings; the path each view is served at, from `ROOT_URLCONF` down |
| `@aburi/framework-gin` | Engines, groups, handlers (`func(c *gin.Context)`, or a function that gives a `gin.HandlerFunc`), middleware, and the functions that make an engine or register on one they are handed or hold; what gin runs ahead of each route, its groups' `Use` included, named on the function that registers it; the path each handler is served at, through every `Group` and every function a router is handed to, across packages |
| `@aburi/framework-axum` | Handlers, middleware (`from_fn` and the like), extractors (`FromRequestParts`, `FromRequest`), and the functions that build a `Router`; the layers around each route, in the order a request meets them, named on the function that builds the router, and the workspace's extractors a handler asks for (`user: AuthUser`) named as the handler's middleware; the path each handler is served at, through every `nest` and `merge` and every function that gives a router, across files |
| `@aburi/framework-react` | Function components, custom hooks, contexts and providers, `forwardRef`, `memo`, higher-order components |
| `@aburi/framework-trpc` | The tRPC server: the `initTRPC` instance, routers, `query` / `mutation` / `subscription` procedures, base procedures, middleware |

Nothing here fits? For a decorator-based framework,
[`frameworkHints`](./configuration.md#teach-it-your-in-house-framework) covers
you from config. For anything else, write a
[plugin](../extend/plugin-development.md).

## Effects

An effects plugin is what lets the report say "this method now writes to the
database". Without one, Aburi still records the call, but attaches no meaning
to it.

| Package | Detects | Reported as |
|---|---|---|
| `@aburi/effects-prisma` | `prisma.<model>.<verb>`, `$transaction`, and a raw query whose SQL the call spells, by its first keyword | `db.read`, `db.write`, `db.transaction`, `db.migration` |
| `@aburi/effects-drizzle` | `db.select` / `insert` / `update` / `delete`, on a CTE (`db.with(sq).select()`) too, `query.<table>.findMany`, `transaction`, `batch`, and raw SQL the call spells (`` db.execute(sql`…`) ``), by its first keyword | `db.read`, `db.write`, `db.transaction`, `db.migration` |
| `@aburi/effects-kysely` | `db.selectFrom` / `insertInto` / `updateTable` / `deleteFrom` / `replaceInto` / `mergeInto`, on a CTE (`db.with(…).selectFrom()`) too, `transaction()` / `startTransaction()`, `db.schema` changes, a `Migrator`'s runs, and raw SQL the `sql` tag runs, read or write by its first keyword, the table kept in the IR's `derivedBy` | `db.read`, `db.write`, `db.transaction`, `db.migration` |
| `@aburi/effects-typeorm` | a `Repository`'s and an `EntityManager`'s `find*` / `save` / `update` / `delete` …, `transaction` on a data source or a manager, a query builder's `getMany` / `execute`, a query runner's transaction and a migration's schema changes, an Active Record entity's `save`, and raw SQL the call spells, by its first keyword | `db.read`, `db.write`, `db.transaction`, `db.migration` |
| `@aburi/effects-mongoose` | a model's `find*` / `create` / `update*` / `delete*` …, a query changed to another operation along its chain, a document's `save` / `deleteOne` / `updateOne`, `transaction` on a connection and `withTransaction` on a session, and index syncs | `db.read`, `db.write`, `db.transaction`, `db.migration` |
| `@aburi/effects-sql` | the SQL a driver is handed with no ORM between, by its first keyword: `pg`, Neon's driver, `mysql2` and `mysql`, `postgres`, `better-sqlite3`, `sqlite3`, `sqlite` and `node:sqlite`, a prepared statement's run and a `` sql`…` `` tag included | `db.read`, `db.write`, `db.transaction`, `db.migration` |
| `@aburi/effects-mongodb` | the `mongodb` driver's own `find*` / `insert*` / `update*` / `delete*` … on a collection, its indexes, a session's `withTransaction` and a GridFS bucket, the collection's name kept in the IR's `derivedBy` | `db.read`, `db.write`, `db.transaction`, `db.migration` |
| `@aburi/effects-knex` | a statement built with Knex, one effect however many calls build it, raw SQL by its first keyword, `transaction`, the changes of `schema`, migrations and seeds, the table's name kept in the IR's `derivedBy` | `db.read`, `db.write`, `db.transaction`, `db.migration` |
| `@aburi/effects-sequelize` | a Sequelize model's `find*` / `create` / `update` / `destroy` …, an instance's `save` and its associations' methods, `query`, `transaction` and `sync`, and what a migration does through `queryInterface`; `sequelize-typescript` and `@nestjs/sequelize` too | `db.read`, `db.write`, `db.transaction`, `db.migration` |
| `@aburi/effects-messaging` | what a KafkaJS producer sends and a consumer takes, and an AMQP channel's `publish` / `sendToQueue` / `consume`, the topic, the queue or the exchange kept in the IR's `derivedBy` | `queue.publish`, `queue.consume` |
| `@aburi/effects-supabase` | a Supabase client's `from(...).select` / `insert` / `update` / `upsert` / `delete`, the table kept in the IR's `derivedBy`, its storage, its edge functions, its users and its realtime channels | `db.read`, `db.write`, `storage.read`, `storage.write`, `network.http`, `network.ws` |
| `@aburi/effects-aws` | the command a client of the AWS SDK for JavaScript is sent, by its service: S3, DynamoDB, SQS, Kinesis, SNS, EventBridge, SES, Lambda and every other, a method of a whole client and version 2 included, the bucket, the table or the queue kept in the IR's `derivedBy` | `storage.read`, `storage.write`, `db.read`, `db.write`, `db.migration`, `queue.publish`, `queue.consume`, `event.publish`, `email.send`, `network.rpc`, `network.http` |
| `@aburi/effects-stripe` | a method of any resource of the Stripe API, and what the browser's client confirms, the resource and the method kept in the IR's `derivedBy` | `network.http` |
| `@aburi/effects-socketio` | what a Socket.IO server, a namespace, a room or a socket emits, the event kept in the IR's `derivedBy`, and a client's connection | `network.ws` |
| `@aburi/effects-mail` | a message handed to Nodemailer, `@nestjs-modules/mailer`, Resend, SendGrid, Postmark or Mailgun | `email.send` |
| `@aburi/effects-trpc` | tRPC client calls, the React Query hook surface and the TanStack React Query options (`queryOptions`, `mutationOptions`) | `network.rpc` |
| `@aburi/effects-fetch` | `fetch(...)`, also through `globalThis` / `window`, `undici`'s `fetch` / `request`, `node-fetch` and `cross-fetch`, the `fetch` SvelteKit hands a route's functions and hooks, `ofetch` and Nuxt's `$fetch` / `useFetch`, `got` and `ky` with their instances, and typed clients: Hono's `hc`, `openapi-fetch` and one `oazapfts` generates. A wrapper of your own, or another generator's request function, is [named in the config](/guide/configuration). The request's method and URL are kept in the IR's `derivedBy` | `network.http`, `network.ws` |
| `@aburi/effects-axios` | axios requests through the default instance, an instance `axios.create(...)` makes, under its `baseURL`, one declared as `AxiosInstance`, and NestJS's `HttpService` and its `axiosRef`, the request's method and URL kept in the IR's `derivedBy` | `network.http` |
| `@aburi/effects-bullmq` | a `Queue`'s `add` / `addBulk` / `upsertJobScheduler` and a `FlowProducer`'s `add` / `addBulk`, the job name (and a flow's queue) kept in the IR's `derivedBy`, and a `Worker` built with a processor | `queue.publish`, `queue.consume` |
| `@aburi/effects-redis` | ioredis, iovalkey, node-redis and Upstash Redis commands, read or write as Redis's own command table flags each, one at a time or through a `multi()` or `pipeline()`, the command and its key kept in the IR's `derivedBy`, and Redis Pub/Sub | `x-redis:read`, `x-redis:write`, `event.publish`, `event.subscribe` |
| `@aburi/effects-nest` | `EventEmitter2` / `eventBus` `.emit(...)` and `.emitAsync(...)`, the same on a field, a parameter or a variable declared as `EventEmitter2` and in a class that extends it, and `@nestjs/cqrs`'s `EventBus` `.publish(...)` / `.publishAll(...)`, the event's name or class kept in the IR's `derivedBy` | `event.publish` |
| `@aburi/effects-node` | what Node.js itself gives: files (`node:fs`, `fs-extra`), child processes (`node:child_process`, `execa`, `zx`), `process.env` and `import.meta.env`, `process.exit` and signals, `node:http` / `node:https`, timers, the clock, random values and WebSockets, the path, the command or the variable's name kept in the IR's `derivedBy` | `fs.read`, `fs.write`, `process.spawn`, `env.read`, `env.write`, `process.exit`, `process.signal`, `network.http`, `network.ws`, `time.now`, `time.timer`, `random` |
| `@aburi/effects-pino` | `pino(...)`, the loggers it and `child(...)` make, `pino-http`, and `nestjs-pino`'s `PinoLogger` and `Logger` | nothing: the calls are dropped |
| `@aburi/effects-winston` | `winston.createLogger(...)`, the loggers it and `winston.loggers` make, the default logger, formats and transports, and `nest-winston`'s `WinstonLogger` | nothing: the calls are dropped |
| `@aburi/effects-otel` | `@opentelemetry/api`'s `trace`, `metrics`, `context`, `propagation` and `diag`, `@opentelemetry/api-logs`' `logs`, and the tracers, spans, meters, instruments and loggers they hand out | nothing: the calls are dropped |

The last three report nothing. A log line, a span or a counter is not what a
reviewer reads a diff for, so they take each call into the library, and each
call on a logger, span or meter it hands out, out of the report: a change that
only adds logging leaves the method's calls as they were.

Aburi detects an effect at the call site, then carries it up the calls it
resolved: a method that calls a repository method that writes to the database
gets `db.write` too, marked `[propagated from …]` with the symbol it came from.

The client does not need to be built in the file that calls it. A Prisma or
Drizzle client exported from `lib/db.ts`, a NestJS `PrismaService`, and a tRPC
client wrapped in `utils/trpc.ts` are recognised from the files that import
them, and so are an axios instance that `lib/api.ts` makes with `axios.create`
and a Kysely client that `db.ts` constructs, whatever it is called.
A TypeORM repository is recognised by the type it is injected as
(`Repository<User>`), and so is a repository class of your own that extends it,
a Mongoose model by the `Model` it is injected as, the module that makes it with
`mongoose.model(...)` or Typegoose's `getModelForClass(...)`, or its name
(`catModel`), and a document by its type, the model it is constructed from, in
the same file or another, or its name (`createdCat` beside an import of `Cat`),
a BullMQ queue by the `Queue` it is injected as or the module that
constructs it, and a Redis client by the type it is declared with, the call that
makes it (`createClient()`, `Redis.fromEnv()`) or the module that makes it. A
logger, a tracer or a meter is recognised the same ways, and by its name (`logger`,
`span`, `requestCounter`) in a file that imports the library or the module that
makes it. A `fetch` wrapper in `lib/http.ts` needs no such recognition: the request
it makes is its own `network.http`, which reaches each of its callers as a
propagated effect. A Prisma client generated to `generated/prisma` is recognised as
`@prisma/client` is; one generated elsewhere is named in
[`pluginOptions`](./configuration.md#choose-plugins).

## Example setups

::: code-group

```bash [Next.js + Drizzle]
pnpm add -D @aburi/cli @aburi/lang-typescript @aburi/framework-next @aburi/framework-react @aburi/effects-drizzle
```

```bash [React Router + Prisma]
pnpm add -D @aburi/cli @aburi/lang-typescript @aburi/framework-react-router @aburi/framework-react @aburi/effects-prisma
```

```bash [SvelteKit + Prisma]
pnpm add -D @aburi/cli @aburi/lang-typescript @aburi/framework-sveltekit @aburi/effects-prisma
```

```bash [Nuxt + Prisma]
pnpm add -D @aburi/cli @aburi/lang-typescript @aburi/framework-nitro @aburi/effects-prisma
```

```bash [NestJS + Prisma]
pnpm add -D @aburi/cli @aburi/lang-typescript @aburi/framework-nestjs @aburi/effects-prisma @aburi/effects-nest
```

```bash [Express]
pnpm add -D @aburi/cli @aburi/lang-typescript @aburi/framework-express
```

:::
