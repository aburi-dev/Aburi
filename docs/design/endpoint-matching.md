# Endpoint Matching

A request one Symbol sends and the route another Symbol serves are joined by no call: a
`fetch("/api/invoices")` in a Next.js page reaches `@Post("invoices")` in a NestJS controller over
HTTP, and a `api.post.byId.useQuery()` reaches a tRPC procedure the same way. The call graph cannot
draw that edge ([`call-resolution.md`](./call-resolution.md) §7.3), and before this matcher no
other part of the scan did, so the two Components read as unrelated and a reviewer changing the
route was not shown its caller.

This document specifies the matcher: what a framework plugin declares a Symbol serves, what an
effect plugin declares a call requests, how the core composes and matches the two, and the
`dependencies[]` edge it draws. It is string-level and untyped-tier, and it holds within one language
as it holds across languages ([`multi-language-id.md`](./multi-language-id.md) §4).

## References

- [ir-schema.md](./ir-schema.md) §5.12 (`routes`), §9.5 (`request`), §11 (`via: "http"`), §14 #26
- [lang-plugin.md](./lang-plugin.md) §5.2.8 — `SymbolClassification.routes`
- [effect-plugin.md](./effect-plugin.md) §4.4 — `EffectClassification.request`
- [config.md](./config.md) §10.4 — `matchEndpoints`
- [slice-view.md](./slice-view.md) §5.5 — the edges join Slices
- [multi-language-id.md](./multi-language-id.md) §4–§6, §8 — the cross-language rules this serves

## 1. Protocols

Two protocols are matched. Each names the method and path of an endpoint its own way.

| `protocol` | `method` | `path` |
| --- | --- | --- |
| `http` | A token of letters, digits and `-` opening with a letter, as the client sends it and the framework answers it (`GET`, `POST`), or `*` for any | From the root, `/`-separated; §2.1, §3.1 |
| `trpc` | `query`, `mutation` or `subscription`, or `*` for any | The procedure's keys joined by `.` from the router the client is made for (`post.byId`) |

Methods compare by code unit. Express and NestJS answer `PATCH`, and `fetch` sends `patch` as
written where it upper-cases `post`, so a `fetch` with `method: "patch"` matches no `PATCH` route,
as it reaches none at run time. A declaration whose method or path is outside its protocol's
grammar is refused (§2.3).

A gRPC service or any other RPC protocol is a third row added the same way: the protocols share
the composition of §4 and the edge of §6, and differ only in how a path is matched (§5). The IR
leaves `protocol` open to any lower-case name ([ir-schema.md](./ir-schema.md) §5.12), so a Document
that a later release writes with a third protocol still reads as v1, and a reader passes over a
protocol it does not know.

## 2. Routes: what a Symbol serves

A framework plugin's `classifySymbol` answers `routes`, a list of route declarations
([lang-plugin.md](./lang-plugin.md) §5.2.8):

```ts
type RouteDeclaration =
  | { kind: "endpoint"; protocol: "http"; method: string; path: string
      on?: string; member?: boolean; fallback?: boolean; handler?: string
      receiverType?: string; receiverCall?: { target: string; line: number } }
  | { kind: "endpoint"; protocol: "trpc"; method: "query" | "mutation" | "subscription" | "*"
      path: string; on?: string; member?: boolean }
  | { kind: "mount"; protocol: "http" | "trpc"; path: string; on?: string
      name: string; module?: string; replacesPrefix?: boolean
      receiverType?: string; receiverCall?: { target: string; line: number } }
  | { kind: "scope"; protocol: "http" | "trpc"; on?: string; root?: boolean
      at?: readonly string[]; prefix?: string }
```

A **scope** says the Symbol, or the one `on` names, is a router or an app: what routes are
registered on and what mounts reach. With `root`, it is served from the root wherever no mount
reaches it, as an application is (an `express()` app, a Next.js route handler, the tRPC router a
server is built from). With `at`, it is served at each of those paths whether or not a mount
reaches it, as a NestJS controller is served where its `@Controller` says; an empty `at` serves it
where a mount reaches it and nowhere else, as a Django view answers only where a URLconf names it.
With `prefix`, what is registered on it is under that path wherever it is served, as FastAPI's
`APIRouter(prefix="/users")` says of its own routes.
A mount test code declares of a scope outside it is left out, and so is a `handler` it names
there: a test that hands the application's router to an app of its own does not serve it
anywhere the application does.

An **endpoint** is one the Symbol serves at `path`, relative to a scope: the Symbol's own, or, with
`on`, the Symbol the name binds where the declaring Symbol is written (`router` in
`router.get("/x", h)`). The core resolves the name as call resolution resolves the head of a call
there ([call-resolution.md](./call-resolution.md)), so one the file imports reaches the Symbol its
module exports, and only a kept Symbol is reached. An endpoint `on` a name is placed only where the
name binds a Symbol some plugin declares a scope of the endpoint's protocol: a client call
`axios.get("/api/items", cfg)` that a registration's shape matches in a file importing Express is
`on` `axios`, which no plugin declares a router, and serves nothing. One whose name binds nothing
is left out too. Either is recorded as `Symbol.unplacedRoutes` (§2.2).

An HTTP endpoint is a **fallback** where the framework hands it only the requests no other handler of
the path is written for: SvelteKit's `fallback` export, or a Nitro file with no method suffix beside
`orders.get.ts`. A handler that runs beside the others, as Express's `app.all` does, is none.

With `member`, the Symbol is an instance method and the endpoint is a class's: it is served within
the scope of each class that says where it is served (`at`) and whose instances have the method,
which the class declares or inherits. A controller framework finds a method's routes on the
prototype chain, so `list` of a `BaseCrud` two controllers extend is served by both, and by neither
where the class that is served overrides it: then its own method's decorators say what it serves.
The chain is the one a call through the class's instance is resolved along
([call-resolution.md](./call-resolution.md) §4.7), across files. A base no served class extends
serves nothing, and a class that is test code adds no route to a method that is not.

With `handler`, the declaring Symbol only registers the endpoint, and what answers it is written
elsewhere: `app.add_api_route("/users", users.show)`, or a Django pattern `path("users/", views.show)`.
The core resolves the name as it resolves `on`, and the Symbol it reaches lists the route, so a
reviewer reading `show` sees where it is served and a request joins it. A member no Symbol stands
for, because the class inherits it from a package (`UserViewSet.list` of a `ModelViewSet`), is served
by its class. A name that reaches nothing leaves the route with the Symbol that registers it. A
handler that is a scope itself says which methods it answers, so an endpoint of any method (`*`)
mounts it at the path instead: `UserList.as_view()` at `/users` serves what the class's own `get` and
`post` declare. Where nothing declares a route in that scope, as for a class that takes its methods
from a package's mixin, the handler serves the endpoint itself, `*` at `/users`.

Where the handler is a member of a value the declaring Symbol holds, `rg.GET("/users", h.List)` beside
`h := handlers.NewUsers()`, no name of the file says what it is. The declaration then says what the
source says of the value, as a call's candidate does of its receiver
([lang-plugin.md](./lang-plugin.md) §4.4): the type it is declared with (`receiverType`) or the call
it is the result of (`receiverCall`). The core reaches the member as it resolves a call through such
a value, without a language server's hints, and two members spelled alike that are read off different
values are two handlers. A mount's `name` takes the same two (`users.Register(api)`).

A **mount** says that whatever the Symbol `name` binds serves is served under `path`, inside the
mounting scope (the Symbol's own or `on`'s, as for an endpoint). `name` resolves as `on` does, a
member path such as `routers.users` included; a mount whose name binds no kept Symbol reaches
nothing. With `module`, `name` is read off what that module gives where it is loaded in place
instead, empty for the whole of it: `app.use("/users", require("./users"))` mounts
`{ name: "", module: "./users" }` and `require("./users").router` `{ name: "router", … }`. The
specifier resolves as an import's in the same file does, one the file writes nowhere else included,
and what is mounted is what `const users = require("./users")` would bind: Django's
`include("shop.urls")` mounts `{ name: "urlpatterns", module: "shop.urls" }`. With `replacesPrefix`,
the mount's path stands in for the `prefix` the mounted scope says of itself, as Flask's
`register_blueprint(bp, url_prefix="/v2")` does; otherwise the scope's follows it.

A dropped Symbol declares nothing: none of its endpoints, mounts or scopes is composed.

### 2.1 The HTTP route path

A path the plugin declares is in the framework's own syntax translated to one form:

- it begins with `/`, or with `*/`;
- each segment between slashes is a literal, `{name}` — a parameter matching one segment — or,
  last, `{name...}`, matching zero or more; `name` may be empty;
- a literal holds no `{`, `}`, `*`, `?` or `#`, and is neither `.` nor `..`, which a URL resolves
  before any router reads it;
- a leading `*` is a prefix the declaring file cannot see, matching zero or more segments: NestJS's
  `setGlobalPrefix` and URI versioning are written in `main.ts`, not beside the controller.

`:id` (Express, NestJS, Hono, Koa, gin) and `[id]` (Next.js, Astro) become `{id}`, and Express's `*` and Next.js's
`[[...slug]]` `{...}` and `{slug...}`. A catch-all that takes one segment at least, Express's
`*name` and Next.js's `[...slug]`, is a parameter before one that takes any number,
`{slug}/{...}`, so `/docs/*slug` does not serve `/docs`. A path with a part the framework makes
optional is several, one with the part and one without: `/items/:id?` is `/items` and `/items/{id}`,
and `/users{/:id}/posts` is `/users/posts` and `/users/{id}/posts`. A group around a last wildcard
alone (`/files{/*path}`) is one path, `/files/{path...}`.

An endpoint whose path the plugin cannot translate — a regular expression, a repeated parameter, a
wildcard within a segment, an escaped character, more than four optional parts, each of which
doubles the paths — is left undeclared rather than declared wrong. A mount whose path it cannot
translate is declared at `*/`, so what it mounts is served under a prefix no file says rather than
at the root (§4).

A tRPC path is the procedure's keys joined by `.`, or empty for a procedure the Symbol itself is.

### 2.2 What the IR records

The core composes the declarations (§4) and writes each Symbol's endpoints, with every mount
prefix applied, to `Symbol.routes` ([ir-schema.md](./ir-schema.md) §5.12):

```jsonc
"routes": [
  { "protocol": "http", "method": "POST", "path": "*/billing/invoices" },
  { "protocol": "http", "method": "GET", "path": "*/billing/invoices/{id}" }
]
```

Scopes, mounts and `on` are composition and are not written: a Symbol mounted under two prefixes
lists each path, and a mount serves nothing itself. The list is sorted by `protocol`, `path`,
`method`, each entry once, and absent when empty (Class B, [ir-schema.md](./ir-schema.md) §1.1). A
dropped Symbol has none. A fallback is written with `fallback: true`, since matching reads it (§5);
a Symbol that serves one path both ways is written as no fallback there.

An endpoint the composition finds no path for is in no `routes`, and its Symbol carries
`unplacedRoutes: true` instead: the scan knows it serves something and not where. Without it, a
tRPC router whose file moved, and whose root now imports it by an alias the scan cannot follow, would
read as one that lost its procedures.

### 2.3 Refused declarations

A route or request declaration outside the grammar — a protocol neither `http` nor `trpc`, a `kind`
none of the three, an `on` that is no name, a path or a method outside its protocol's grammar, a
mount naming nothing or a `module` that is no specifier, an `at` that is no list of paths in the
grammar, a `prefix` outside it, an endpoint both a `member`'s and `on` a name, a `handler` that names
nothing or that a `member`'s or a tRPC endpoint has — is refused: the scan leaves it out, as the
matcher would read it wrong. The first a plugin makes in a run is a warning naming the plugin, the
Symbol or the call, what the declaration holds (its JSON, cut at 200 characters) and why it was
refused; later ones are debug lines, and where a plugin made more than one, the end of the run warns
how many. So a plugin learns from its first scan which of its declarations the grammar rejects.

## 3. Requests: what a call asks for

An effect plugin's `classify` answers `request` beside the effect
([effect-plugin.md](./effect-plugin.md) §4.4):

```ts
type RequestDeclaration =
  | { protocol: "http"; method: string; url: string }
  | { protocol: "trpc"; method: "query" | "mutation" | "subscription" | "*"; path: string }
```

The `url` and the `path` are as the source spells them, whole, `*` standing for each run of
substitutions in a template (`spelledArgument`), and the method `*` where the source does not say
it. A URL is never cut as evidence is: a cut one would be matched as another request.

### 3.1 The HTTP request path

The core reads a path from the URL, or none:

| URL | Path |
| --- | --- |
| `/api/invoices?draft=1` | `/api/invoices` — the query and the fragment are cut |
| `` `/api/invoices/${id}` `` → `/api/invoices/*` | `/api/invoices/*` — `*` in a segment matches within it |
| `` `${API_URL}/invoices` `` → `*/invoices` | `*/invoices` — a base the source does not spell, matching zero or more segments |
| `` `http://${host}:${port}/invoices` ``, `http://localhost:3000/invoices` | `/invoices` — a host the source leaves wholly to a substitution, or this machine |
| `/api/v1/../invoices` | `/api/invoices` — `.` and `..` resolved as a URL's are |
| `https://api.stripe.com/v1/charges`, `` `https://${region}.stripe.com/v1/charges` ``, `` `https://api.stripe.com:${port}/v1/charges` `` | none: a host that names a domain, around a substitution or on any port, is outside the workspace |
| `invoices`, `*`, `*api`, `/{id}`, a URL with no letter or digit outside `*` and `/` | none |

`//host/path` reads as `http://host/path` does. A request with no path is recorded with none
(§3.2) and is matched to nothing.

### 3.2 What the IR records

The effect carries the request as matched, `Effect.request` ([ir-schema.md](./ir-schema.md) §9.5),
and, once matched, the Symbols that serve it (§6):

```jsonc
{ "id": "network.http", "target": "fetch", "line": 12, "plugin": "effects-fetch",
  "confidence": "high", "derivedBy": "effects-plugin:fetch:POST:/api/invoices",
  "request": { "protocol": "http", "method": "POST", "path": "/api/invoices",
               "servedBy": ["ts:apps/web/app/api/invoices/route.ts#POST"] } }
```

A propagated effect carries none: a request is matched from the Symbol that sends it.

## 4. Composition

After call resolution, the core builds every scope's prefixes per protocol:

1. Each scope declaration marks the Symbol it binds a scope of its protocol, and a root where it
   says `root`.
2. Each endpoint is placed in its scope (§2): the Symbol's own, or the declared scope `on` binds. A
   `member`'s is placed in each class of its protocol with an `at` whose instances have it. One with
   a `handler` is the handler's, in that scope, or a mount of the handler where it is a scope and the
   method is `*`.
3. Each mount joins its mounting scope to the scope `name` binds, under its path. Mounts of one
   protocol compose only with routes of that protocol.
4. A scope one or more mounts reach is served under each of their prefixes, each the mounting
   scope's prefix joined with the mount's path — and only there, as Express serves a mounted
   router only where it is mounted. One declared `at` paths is served under each of them too. The
   `prefix` a scope says of itself follows each, but a mount's that `replacesPrefix`.
5. A scope no mount reaches and no `at` places is served at the root where it is a root: its prefix
   is empty. Otherwise a mount the scan could not read — written inside a function that makes the
   app, handed what a call returns, at a path no file spells — may place it anywhere: over HTTP it is served under
   `*/`, a prefix no file says, and over tRPC, whose paths have no spelling for one, at no path, so
   its procedures serve nothing.
6. A mount that would reach a scope through itself is not followed, and a scope reached only
   through such a ring is placed as one no mount reaches. Where the ring closes at a scope further
   up the walk, the scopes inside it are placed through that one, so what a ring's member mounts is
   served under the member's prefixes, as the member is placed.
7. Each endpoint is served at each of its scope's prefixes joined with its path. A tRPC endpoint
   whose path is then empty — a procedure no router mounts — is served at no path a client can
   name, and is not written.

Joining HTTP paths puts one `/` between them (`/api` and `/users` are `/api/users`; `/api` and `/`
are `/api`). A path a `*/` leads already says its prefix is unknown, and is served as written under
any prefix (`/api` and `*/billing` are `*/billing`). Past a prefix whose last segment is
`{name...}`, which takes any number of segments, where the inner path begins is unknown, so it is
served under `*/` (`/files/{rest...}` and `/x` are `*/x`). Joining tRPC paths puts one `.` (`post`
and `byId` are `post.byId`; an empty side adds nothing).

## 5. Matching

A request matches an endpoint of its protocol whose method it shares, `*` sharing any.

**HTTP.** Both paths are split on `/`, empty segments dropped, and lined up segment by segment. A
request segment `*` matches any one segment, and `*` inside a segment matches any run of characters
of an endpoint's literal; a `{name}` matches any one segment and a last `{name...}` zero or more.
Literals compare by code unit, case and percent-encoding as written. A `*/` leading either path
matches zero or more segments of the other: every way of lining the two up is tried, and the
closest kept. Where a `*/` leads either, a match lines up at least one segment holding written
text on both sides: a route with none behind its prefix, as `@Controller() @Get()` declares at
`*/`, would otherwise serve every request of its method, and a router placed under `*/` (§4) that
registers only `/{id}` serves no request.

Of the endpoints a request matches, it is joined to those that match it most closely, compared by
four counts in turn, the first that differs deciding:

1. **exact** — the request's literal segments a literal of the endpoint equals;
2. **partial** — the request's segments holding written text around a `*` (`items*`) that a
   literal of the endpoint matches;
3. **parameters** — the request's segments a `{name}` of the endpoint takes; a `{name...}` takes
   none;
4. **closed** — whether the endpoint ends in no `{name...}`.

So a written route is preferred to a parameter and a parameter to a catch-all, as a router prefers
them, and a substitution most likely fills a parameter: `` `/api/users/${id}` `` joins
`/api/users/{id}` rather than `/api/users/me`, `/api/users/search` or `/api/users/{rest...}`, and
`/api/users/42` joins `{id}` rather than `{rest...}`. The last count separates two endpoints whose
written segments the request fills whole, one of which goes on: `/docs` joins `/docs` rather than
`/docs/{slug...}`, as Next.js serves `app/docs/route.ts` before `app/docs/[[...slug]]/route.ts`.
Ties join each, a fallback (§2) aside: where
another of the closest routes at its path, a parameter's name aside, names the request's method, that
handler answers and the fallback never runs. A request whose method the source does not say joins
both.

**tRPC.** The paths are equal.

## 6. The edge

For each request a kept Symbol sends, from its locally detected effects, the scan lists the other
kept Symbols serving an endpoint it matches most closely (§5) as the request's `servedBy`,
ascending, and absent where there are none. The closest endpoints are chosen first and the sender
then left out: a request to a route the sender serves itself is to the sender, and joins no other
Symbol's looser route, such as a single-page app's `app.get("*", sendIndex)`. A route a Symbol that
is test code serves ([ir-schema.md](./ir-schema.md) §5.7) is matched only by a request test code
sends, so a test's stub server is not read as what serves the application's client. For each
Symbol a request is served by, the scan writes one Dependency:

```jsonc
{ "from": "ts:apps/web/src/invoice-form.ts#submit",
  "to": "ts:apps/api/src/invoices.controller.ts#InvoicesController.create",
  "via": "http", "direction": "outbound", "effect": "network.http" }
```

`via` is `http` for both protocols ([multi-language-id.md](./multi-language-id.md) §4.2), and
`effect` is the request's effect id; where one Symbol's requests reach another under several, the
least by code unit. The pair is one edge however many requests make it ([ir-schema.md](./ir-schema.md)
§14 #13). `servedBy` and the edges say the same thing two ways, as `Call.resolved` and `via: "call"`
do: the edges are what every reader of `dependencies[]` sees, `servedBy` which request each came
from. The integrity check matches each request again against the routes the Document records and
holds `servedBy` to that answer ([ir-schema.md](./ir-schema.md) §14 #26).

The edge is a dependency, not a call: effects do not propagate along it
([multi-language-id.md](./multi-language-id.md) §6), `aburi explain` does not list it under Calls,
and `Symbol.calls[]` is unchanged. `aburi diff` compares it as it compares any dependency
([diff-algorithm.md](./diff-algorithm.md) §6.2), so a route renamed under its caller is a
dependency removed. Where both ends changed, the Slice View clusters them through a request either
revision matched and draws the request under its sender ([slice-view.md](./slice-view.md) §5.5,
§12.2). An unchanged caller is no Slice member, so a route renamed away from it is read in the
dependencies alone.

## 7. Configuration

`matchEndpoints` (default `true`, [config.md](./config.md) §10.4): `false` matches nothing, so no
request carries `servedBy` and no edge is drawn. Routes and requests are still recorded, since they
say what each Symbol serves and sends whatever is matched.

## 8. First-party plugins

| Plugin | Declares |
| --- | --- |
| `@aburi/framework-nestjs` | For a route method, the route of its topmost route decorator, each path of its controller joined with each of its own, behind `*`: `@Controller("billing")` and `@Get(":id")` serve `GET */billing/{id}`; `@All` serves `*`. NestJS keeps the metadata of the decorator applied last, the topmost, so a method under `@Get("a")` and `@Post("b")` serves only `GET */…/a`, and nothing where the topmost's path cannot be read. The route is each controller's that has the method, declared or inherited: a `@Get("list")` of a `BaseCrud` with no `@Controller` of its own serves `*/birds/list` where `@Controller("birds") class BirdsController extends BaseCrud` does |
| `@aburi/framework-express` | A root scope for the app `express()` makes, through the default or namespace import of `express`, and a scope for a `Router()`. For a registration, each route its chain registers on the receiver it starts from (`on`); for a `use`, a mount of each name, member path or `require(…)` it hands Express, at each path it writes: `/` where it hands only handlers, `*/` where the path is one the module does not spell; `all` serves `*`. A `const` string the module writes is the path a registration or a `use` names it for, and an optional parameter or group two paths. For a function that registers on the app or router it is handed, a scope of its own, holding each route and mount its statements register on that parameter; whatever the module hands to the function at its top level (`registerRoutes(app)`), or a function of the kind hands on, mounts it at `/`. What a function registers on an app or a router it makes itself is not declared |
| `@aburi/framework-next` | For a route handler, a root scope and each verb it exports at the path its `app/` directories spell: route groups `(name)` and slots `@name` leave none, `%5F` is `_`, `[...slug]` takes one segment at least and `[[...slug]]` any number. For a Pages Router API route, a root scope and `*` at the path its directories under `pages/` and its name spell, `index` spelling none |
| `@aburi/framework-nitro` | For a file route, a root scope and its method (`*` with no method suffix, a fallback) at the path its directories and name spell under `server/api/` and `server/routes/`: `server/api/invoices/[id].delete.ts` serves `DELETE /api/invoices/{id}`, `[...path]` as a last segment is `{path...}`, groups `(name)` leave none. A `.dev` or `.prerender` handler, which the production build leaves out, a WebSocket handler, a segment holding a parameter beside text (`v[version]`, `[slug].xml`) and a catch-all before the last segment declare nothing |
| `@aburi/framework-sveltekit` | For a `+server` handler, a root scope and each verb it is exported as at the path its directories under `src/routes/` spell, `fallback` as a fallback for `*`: groups leave no segment, an optional parameter `[[lang]]` is two paths, a matcher is left out (`[page=fruit]` is `{page}`), a rest parameter as the last segment is `{path...}`. A segment holding a parameter beside text and a rest parameter before the last segment declare nothing |
| `@aburi/framework-astro` | For an endpoint, a `.js` or `.ts` module under `src/pages`, a root scope and each method it is exported as at the path its directories and its name spell, `ALL` as a fallback for `*`: `index` spells no segment, `[id]` is `{id}`, `[...path]` as the last segment `{path...}`, and `feed.xml.ts` is `/feed.xml`. A segment holding a parameter beside text (`[id].json`) and a rest parameter before the last segment declare nothing, and a name that opens with `_` or `.`, but `.well-known`, is no page. For the `server` object of `src/actions`, a root scope and `POST` at `/_actions/` and the keys down to each action, joined by `.`, the const that holds the action or the function its `handler` names the `handler`; an action, or an object of them, that another module declares is left out |
| `@aburi/framework-trpc` | For a router, a scope, a root one where its own file writes its type for clients (`typeof appRouter`), makes callers of it, or hands it to an adapter as `router`; each procedure written in it at its path, and a mount of each name a key or `mergeRouters` hands it. For a procedure, its own at the empty path |
| `@aburi/framework-hono` | A scope for each app a module makes (`new Hono()`, an `OpenAPIHono`, a factory's `createApp()`), a root one where the module exports it by default, writes it as its default export's `fetch`, or hands it, or its `fetch`, to a `serve` or `handle` call (`serve(app)`, `Bun.serve({ fetch: app.fetch })`, `export const GET = handle(app)`). For a registration, each route its chain registers on the app its receiver names (`on`), or on the Symbol's own app for a chain written in the app's declaration: each method `on` is handed, `all` as `*`, at each path, a registration handed none at the last one its chain wrote; behind every base path the module's `basePath` calls give that app, a view `const v1 = app.basePath("/v1")` registering on the app it views; an optional last parameter (`:id?`) as two paths. A path held in a `const` the module writes whole is that path; one the module does not spell (an import, a member, a `let`) leaves the route undeclared. A view is a scope of its own, and it and the app it views mount each other at `/`, as Hono's clone shares the app's routes: whatever mounts one serves the other's routes there. For a `route(path, subApp)`, a mount of the sub-app's name at the path, `*/` where the module does not spell the path; a sub-app written in place is no name, so it is mounted nowhere and its routes are not declared |
| `@aburi/framework-koa` | A root scope for an app a module makes (`new Koa()`), a scope for a router (`new Router()` of `@koa/router` or `koa-router`), its `prefix`, or what `prefix()` sets it to last, its own, and a scope for a const that holds a middleware made of routers' (`compose([users.routes(), pets.routes()])`). For a registration, each method (`del` is `DELETE`, `all` and `redirect` `*`, `register` those it lists) at each path it is handed, a name ahead of the path passed over, on the app or router its receiver names (`on`); for a `use`, a mount of each router whose `routes()` or `middleware()` it is handed, at its path, `/` where it writes none, and of each name nothing in the module says the value of; what `koa-mount`, `koa-compose` and `koa-combine-routers` make is read as what they are handed, and `koa-route`'s as the route it answers. A function that registers on an app or a router it is handed, or makes one, is a scope of its own, a root one where it makes an app, holding what it registers on that one and, where it mounts them, on the routers it makes or is handed beside it, `*/` for one it mounts nowhere; it is mounted at `/` on what a call hands it, itself or in an object (`register(app)`, `register({ router })`), and where its result is used (`app.use(api().routes())`). What it registers on the module's own app is declared `on` that. `:id` is `{id}`, a last `(.*)`, `*name` or `:rest*` `{rest...}`, and an optional parameter two paths. A path that opens with what the module does not spell is under `*/`; a parameter a pattern narrows, a regular expression and text beside a parameter leave the route undeclared |
| `@aburi/framework-fastify` | A root scope for the instance a module makes at its top level (`Fastify()`), a scope for a name `withTypeProvider` binds to one, mounted at `/` on it, a root one for a function that makes an instance itself (`function build() { const app = Fastify(); … }`), and a scope for each plugin function, one a `fastify-plugin` wrapper holds included. For a route, its method, `all` as `*`, at its path joined to the prefixes of the plugins written in place around it, as Fastify joins them: `/` under a prefix is the prefix. For a `register`, a mount of the name, `require(…)` or `import(…)` it hands Fastify at its `prefix`, `/` where it writes none or hands `fastify-plugin`'s wrapper in place, `*/` where the file does not spell it; for a call that hands a function the instance (`registerUsers(app)`), a mount at `/`. A `const` string the module writes is the path or prefix it is named for; an optional last parameter is two paths. A path whose end the file does not spell, a parameter a pattern narrows, text beside a parameter and a wildcard within a segment leave the route undeclared, as does the handler of unmatched requests |
| `@aburi/framework-react-router` | For a route module, a root scope and what its data functions serve at each path the route config or its file name routes it at: `loader` `GET`, `action` `POST`, `PUT`, `PATCH` and `DELETE`. An optional segment (`:lang?`, `archive?`) is two paths, and a splat as the last segment `{...}`. The root module, a layout with no path of its own, a path the config computes and a segment the shared syntax cannot say declare nothing; `clientLoader` and `clientAction` answer no request |
| `@aburi/framework-fastapi` | A root scope for the app a module makes (`FastAPI(…)`) and a scope for a router (`APIRouter(prefix="/users")`), its `prefix` its own. For a function a decorator registers, the method the decorator names, or each of an `api_route`'s `methods`, at its path on the app or router (`on`); for `add_api_route(path, users.show)`, the same with the function as its `handler`, past what wraps it there (`traced(users.show)`); a call that wraps no view is what makes one, `make_view("a.html")` its `handler`. For an `include_router(users.router, prefix="/v1")` or a `mount("/admin", admin_app)`, a mount, `/` where it writes no path. A function that makes the app (`def create_app()`) is a root scope of its own, holding what it registers on the app and, at their prefixes, on the routers it makes itself; one that is handed an app or a router is a scope that a call handing it one mounts at `/` (`register_users(app)`), and one handed several serves at `*/` what it registers on those after the app. A name the function binds is read there, and hides the module's. `{id:int}` is `{id}` and `{rest:path}` `{rest...}`. A prefix the file and the modules it imports do not spell is `*/`; a segment holding text beside a parameter leaves the route undeclared, and a WebSocket has none |
| `@aburi/framework-flask` | As for FastAPI, on `Flask(…)` and `Blueprint(…, url_prefix="/users")`: `@bp.get(…)`, `@app.route(rule, methods=[…])`, `GET` where it lists none and `*` where the file does not say which, `add_url_rule(rule, view_func=users.show)`, and `register_blueprint(bp, url_prefix="/v1")`, a mount whose prefix stands in for the blueprint's own (`replacesPrefix`). A class view is a scope served nowhere but where a rule names it: `UserAPI.as_view("users")` mounts it, or with `methods=["GET"]` is a route `UserAPI.get` answers, or `dispatch_request` of a `View`. Of a `MethodView`, each method named for an HTTP one serves it, inherited ones included; of a `View`, `dispatch_request` serves the class's `methods`. `<int:id>` is `{id}` and `<path:rest>` `{rest...}` |
| `@aburi/framework-django` | For `ROOT_URLCONF`, a root scope and a mount of that module's `urlpatterns`. For a list of patterns, a scope, and for each `path`, `re_path` or `url`: a mount of what its `include(…)` takes in, a module by its name, a list or a router's `urls`, an imported name being mounted as each it can be; otherwise a route of any method its view answers (`handler`), past what wraps the view there. A function view a decorator limits (`@require_POST`, `@api_view(["GET"])`) and a class view are scopes served nowhere but where a pattern names them, the class with what its methods, its workspace bases and the Django or REST framework view it extends answer, within its `http_method_names`. A class whose methods and bases say none answers any, from its own `dispatch` where it writes one. A viewset serves its actions at the paths REST framework's routers give them, `@action` and `.mapping` methods included, and `router.register("users", UserViewSet)` is an endpoint of any method the viewset answers (`handler`) on the router, whichever way the module chooses it. `<int:pk>` is `{pk}`; of a regular expression, a group that fills a segment is a parameter and a last `.*` the rest, and one that matches anything else leaves the route undeclared |
| `@aburi/framework-gin` | For a function or a method that registers on an engine or a group, or makes an engine, a scope, a root one but where it is handed a group (`func Register(rg *gin.RouterGroup)`), and for each route, its method, `Any` as `*`, at its path joined to the groups it is in, the function that answers it, past what converts or wraps it (`gin.WrapF(show)`, `timed(show)`), its `handler`; a name assigned again is the group it was last given, and a struct that embeds an engine or a group is that one; a static file or directory is a `GET`. For a call that hands an engine or a group on (`handlers.Register(api)`, `users.Register(r.Group("/users"))`), a mount of that function at the group's path, `*/` where it is handed several at different ones. Of a function handed a group, what it registers on another engine or group is under `*/`, as is all on a group whose type alone is known, a struct's field among them. `:id` is `{id}` and `*path` `{path...}`; a path that opens with what the file does not spell is under `*/`, and text beside a parameter leaves the route undeclared |
| `@aburi/framework-axum` | For a function that builds a `Router` or a `MethodRouter`, a scope, a root one where it neither gives one back nor is handed one. For a `route`, each method of its method router (`get(show).post(create)`, `on(MethodFilter::PUT, …)`, `any` as `*`) at its path, joined to what the router is nested under in the function, the function that answers its `handler`; `route_service` and `nest_service` as `*`. For a `nest`, a `merge`, a method router or a value a function gives (`users::routes()`), a mount of that function, `/` for a `merge` and for a router the function serves (`axum::serve(listener, app)`, `app.into_make_service()`) or adds to; one handed a router is mounted where the function that hands it one puts it. A router cloned and nested twice is served at both paths. `{id}` and `:id` are `{id}`, `{*rest}` and `*rest` `{rest...}`; `concat!` and `format!` are read, and a path that opens with what the file does not spell is under `*/`; text beside a parameter leaves the route undeclared, and `fallback` declares none. A function only a test build has (`#[test]`, `#[cfg(test)]`) declares nothing |
| `@aburi/effects-fetch`, `@aburi/effects-axios` | For a request, its method and whole URL, joined to the base its client was made with where the client takes one (axios's and ofetch's `baseURL`, the first argument of Hono's `hc`, openapi-fetch's `baseUrl`) and to the one the call's own options write in its place |
| `@aburi/effects-trpc` | For a client call, the procedure family and path |

No plugin declares a route for a page (a Next.js `page.tsx`, a SvelteKit `+page`, a React Router
component), so a page whose file moved is a move to `aburi diff`, whatever URL it had ([diff-algorithm.md](./diff-algorithm.md) §4).

## 9. What it does not match

- A prefix decided outside the files the plugins read: Next.js's `basePath`, a proxy's rewrite, the
  `baseURL` in a config a call hands as a name. A request through one is read as the call writes it.
  Where the source says a request goes through a client and not what its base is, one made with a
  config held in a name or known by its declared type alone, the base is unknown, `*`.
- Where a router is mounted, when the scan cannot read the mount: inside a function that makes the
  app or the router it is mounted on, handed what a call other than `require(…)` returns, through a
  member of an object the module builds, or at a path held in an import, a template with
  substitutions, a concatenation or a regular expression. Its routes are served under `*/`, so a
  request reaches them only through the segments they write.
- The whole of an ES module a `use` is handed by `require(…)` in place: that is the module's
  namespace, which Express refuses, so nothing is mounted. `require("./users").default` and
  `.router` mount what the module exports by those names.
- A NestJS class served though it writes no `@Controller` of its own: one that extends a controller
  inherits its metadata, and NestJS serves it where a module lists it.
- A Hono `basePath` written in another file than the routes registered on its app: a route
  registered on an app the file imports is served at the path it writes, under the app's mounts
  alone.
- A Hono path whose parameter a pattern narrows (`:id{[0-9]+}`): the route is left undeclared, as a
  regular expression is. So is a Hono route at a path the module does not spell, and every route of
  a sub-app written in place in a `route()` call.
- An Express app made by a function of the workspace (`const app = createApp()`): it is no scope a
  plugin declares, so the routes registered on it are left out, those the function itself registers
  included. A function handed such an app is mounted by nothing the scan reads, so its routes are
  served under `*/`. A Fastify function that makes the instance itself is a scope, but the name
  another module binds its result to is none.
- What a Fastify plugin takes from where it is registered, past its prefix: a plugin another file
  wraps in `fastify-plugin` is mounted at the prefix it is registered with, though Fastify ignores
  it there. The plugins of a directory `@fastify/autoload` registers, one `module.exports` holds
  as a call's result (`module.exports = fp(routes)`), and one registered in a callback or under an
  `if`, are served under `*/`.
- Which React Router `action` a `POST` to a path that a layout shares with its index route reaches:
  the index route's where the URL writes `?index`, the layout's otherwise. Both serve the path here.
  A navigation also runs the `loader` of every parent of the route it reaches; a request is joined
  to the route's own.
- What a Python path is made of that no module of the workspace spells: a FastAPI prefix read from
  the environment or an object's attribute is `*/`. So is the place of a router whose `include_router`
  or `register_blueprint` the scan cannot read, one looped over a list another function returns among
  them.
- A trailing slash: `/users` and `/users/` are one path here, though FastAPI redirects one to the
  other and Django answers a request without it with a redirect or a 404.
- The URLs Django's admin, a third-party package's `include("allauth.urls")` and `static(…)` add,
  which no file of the workspace lists; what a nested router (`drf-nested-routers`) or Flask-RESTful's
  `Api` registers; and the format suffix REST framework's routers add (`/users.json`).
- A Django project whose settings name `ROOT_URLCONF` nowhere the scan reads: its patterns are served
  under `*/`.
- A router a Go struct or a Rust one holds in a field: which group or router the field is given is
  written where the value is made, so what a method registers on `s.api` is served under `*/`. The
  routes a loop registers off a table of them, and those of `axum-extra`'s typed paths,
  `utoipa-axum` and `aide`, are not read.
- A Koa module that exports what a router's `routes()` gives (`module.exports = router.routes()`):
  the export is no scope a mount of it reaches, so its routes are served under `*/`. So are those of
  routers a loop loads from a directory's files.
- What Astro serves by its config: a `base`, a `srcDir` of its own, and the routes an integration
  injects. An `.astro` page is not read.
- A tRPC router no root reaches through mounts the scan reads: one whose root names it only in
  another file (an `AppRouter` type or an adapter written apart from the router), and one mounted
  through `lazy()`, a spread, a computed key, or built inside a function. Its procedures serve no
  path.
- A scope reached only through a ring of mounts, or mounted past a catch-all: it is served as one
  no mount reaches, or under `*/`, and its routes no longer say where the ring or the catch-all
  sits.
- A substitution that ends a segment and may be a query (`` `/api/items${qs}` ``): it is read as
  part of the segment, so `/api/items` and `/api/items-export` match it equally, and it joins both.
- A tRPC client reached through a receiver of more than one name (`api.trpc.post.byId.useQuery()`):
  the plugin reads the extra name as a key, so the path matches no procedure.
- Events, shared tables and scripts ([multi-language-id.md](./multi-language-id.md) §4.1): their
  signals have no producer and consumer declaration yet.

## 10. Verifiable Properties

| ID | Input | Expected |
| --- | --- | --- |
| EM1 | `fetch("/api/invoices", { method: "POST" })` in one Component, a Next.js `app/api/invoices/route.ts` exporting `POST` in another | `{ from: <caller>, to: <POST>, via: "http", direction: "outbound", effect: "network.http" }`; the handler's `routes` is `[{ protocol: "http", method: "POST", path: "/api/invoices" }]`, and the request's `servedBy` is `[<POST>]` |
| EM2 | `` fetch(`${API}/billing/invoices/${id}`) `` and a NestJS `@Controller("billing")` method `@Get(":id")` | The request path is `*/billing/invoices/*`, the route `GET */billing/{id}`; no edge. With `@Controller("billing/invoices")`, an edge |
| EM3 | `axios.get("https://api.stripe.com/v1/charges")`, `` fetch(`https://${region}.stripe.com/v1/charges`) `` and `axios.get("/v1/charges", { baseURL: "https://api.stripe.com" })` beside an Express `app.get("/v1/charges", h)` | No `request` on the effects, no edge |
| EM4 | `app.use("/api", users)` on the app `express()` makes, where `users` is the router `routes/users.ts` exports, which registers `router.get("/:id", h)`; a request to `/api/42` | The registration's `routes` is `GET /api/{id}`, and the request has an edge to it; `/42` has none |
| EM5 | The same router also mounted at `/v2` | Its registration lists `GET /api/{id}` and `GET /v2/{id}` |
| EM6 | A request to `/api/invoices`, with `GET /api/invoices` and `GET /api/{name...}` served; the same with `GET /api/invoices/{name...}` for the second | An edge to the first only; with only the second, an edge to it |
| EM6a | `app/docs/[...slug]/route.ts` exporting `GET`, and requests to `/docs` and `/docs/a/b`; the same under `[[...slug]]` | The route is `GET /docs/{slug}/{...}`, and the second request alone has an edge; under `[[...slug]]` it is `GET /docs/{slug...}`, and both have one |
| EM7 | `app.all("/health", h)` and `fetch("/health", { method: "DELETE" })` | An edge |
| EM8 | `appRouter = createTRPCRouter({ post: postRouter })` beside `export type AppRouter = typeof appRouter`, `postRouter = createTRPCRouter({ byId: publicProcedure.query(fn) })`, and `api.post.byId.useQuery()` | The edge runs to `postRouter`, whose `routes` is `[{ protocol: "trpc", method: "query", path: "post.byId" }]`, with `effect: "network.rpc"`; `api.post.byId.useMutation()` matches none. Without the type, nor a caller or an adapter of `appRouter`, no `routes` and no edge |
| EM9 | A router `{ byId }` mounting the procedure const `byId` | `byId` serves `byId` and the edge runs to it |
| EM10 | Two routers mounting each other; the same with a root mounting one of them | Over tRPC neither serves a path, and over HTTP each serves its routes under `*/`; then each is served through the root's mount alone. The scan completes |
| EM11 | `matchEndpoints: false` | No `via: "http"` dependency and no `servedBy`; `routes` and the rest of `request` as with it on |
| EM12 | A handler serving `GET /api/items` that fetches `/api/items`, beside `app.get("*", spa)` | No edge |
| EM13 | A Symbol sending two requests to one handler, `network.http` and `x-acme:call` | One edge, `effect: "network.http"` |
| EM14 | A request matched to a dropped Symbol's route; a dropped Symbol's mount of a router | No edge, and no `routes` on the dropped Symbol; the router is served as one no mount reaches |
| EM15 | An IR whose `via: "http"` edge no request's `servedBy` names; a `servedBy` naming a Symbol with no `routes`, one whose routes the request does not match, one whose routes match it less closely than another's, or one that is test code for a request that is not; a `servedBy` leaving out a Symbol serving the closest route | `checkIRIntegrity` reports #26 for each |
| EM16 | A NestJS `@Controller()` method `@Get()`, whose route is `GET */`, and `fetch("/api/invoices")` | No edge; with `@Get("invoices")` and `fetch("/api/invoices")`, an edge |
| EM17 | A router registering `router.get("/:id", h)` and `router.get("/:id/posts", h)`, mounted at `/api/users` inside `function createApp() { … }`, or at a prefix an import holds | Its routes are `GET */{id}` and `GET */{id}/posts`; `fetch("/health")` has no edge, `fetch("/api/users/1/posts")` an edge to the second |
| EM18 | `import { router } from "./router"; router.get("/list", h)`, where `./router` exports a `Router()` the app mounts at `/api` | The route is `GET /api/list` |
| EM19 | `` `/api/users/${id}` ``, `/api/users/42` and `/api/users/me`, beside `GET` routes `/api/users/{id}`, `/api/users/{rest...}`, `/api/users/me` and `/api/users/search` | Each request joins one route: `{id}`, `{id}` and `/me` |
| EM20 | `app.get("/a", h)` in a test file, and `fetch("/a")` from a test file, from a Symbol that carries `testCode` and from the application | Each test's request has an edge to the route; the application's has none |
| EM21 | A framework plugin declaring `{ kind: "endpoint", protocol: "http", method: "GET", path: "/users/{id" }` beside `GET /users` on two Symbols, and routes that are no list on a third; an effect plugin declaring requests whose method is `GET /` | `GET /users` is composed and the rest left out, and no request recorded. One warning for each plugin names it, the first Symbol or call, the declaration and why; the rest are debug lines; the run ends with a warning for each plugin that it made three |
| EM22 | `@Get("a")` stacked over `@Post("b")` on a NestJS method | `routes` holds `GET */…/a` alone |
| EM23 | `export function registerRoutes(app: Express) { app.delete("/users/:id", h) }`: with `registerRoutes(app)` beside `const app = express()` in another module; with `registerRoutes(api)`, `api` a `Router()` mounted at `/api`; called only inside `function createApp()`; a function handing `app` on to it, itself handed the app, its parameter typed `Express` or with no type and named `app` | `DELETE /users/{id}`; `DELETE /api/users/{id}`; `DELETE */users/{id}`; `DELETE /users/{id}` |
| EM24 | `function mount(app: Express) { app.use("/users", users) }` with `mount(app)` beside `const app = express()`, `users` a router another module exports; then with `const users = Router()` in the function | The router's routes are served under `/users`; under `*/`, the name being the function's own |
| EM25 | `app.get("/items/:id?", h)` and `app.get("/users{/:id}/posts", h)`; `app.get("/:id(\\d+)", h)`, `app.get("/:id+", h)`, `app.get("/{:tenant}api", h)`, where a group ends in a name the text past it goes on, and a path of five optional parts | `GET /items` and `GET /items/{id}`; `GET /users/posts` and `GET /users/{id}/posts`; no route |
| EM26 | `const ITEMS = "/api/items"` beside `app.get(ITEMS, h)` and `app.get([ITEMS, "/b"], h)`; `ITEMS` imported, and declared with `let` | `GET /api/items`; that and `GET /b`; no route |
| EM27 | `abstract class BaseCrud { @Get("list") list() {} }` in one file, `@Controller("birds") class Birds extends BaseCrud {}` and `@Controller("cats") class Cats extends BaseCrud {}` in others; `Cats` overriding `list` under `@Get("all")`, and under no decorator | `BaseCrud.list` serves `GET */birds/list` and `GET */cats/list`; then `GET */birds/list` alone, beside `GET */cats/all` on the override, or nothing on it |
| EM28 | `app.use("/users", require("./users"))` and `app.use("/v2", require("./users").router)`, where `./users` writes `module.exports = router`, and `exports.router = router` beside `const router = express.Router()` | The router's routes are served under `/users`; under `/v2` |
| EM29 | `app.use("/users", users)` in `app.js`, and `app.use(users)` on an app a test file makes | The router's routes are served under `/users` alone |
| EM30 | A Document whose request to `/docs` lists the Symbol serving `/docs` and the one serving `/docs/{slug...}`, as 0.11.0 wrote it | Read without a violation |
| EM31 | A SvelteKit `+server.ts` exporting `GET` and `fallback`, and Nitro's `[id].get.ts` beside `[slug].ts`; a `GET`, a `PUT` and a request of no written method to each path; an Express `app.all` beside `app.get` at one path | The `GET` joins the `GET` handler alone, the `PUT` the fallback, the third both; a `GET` joins both Express registrations |
| EM32 | A tRPC router whose root imports it by an alias the scan cannot follow; an Express registration on an `app` imported by one; a mount whose name binds nothing; a dropped Symbol's route on such a name | `unplacedRoutes: true` and no `routes` on the first two; neither on the others |
| EM33 | A Fastify plugin `users` serving `fastify.get("/:id", h)`, which `api.ts` registers with `{ prefix: "/users" }` in a plugin the server registers with `{ prefix: "/v1" }`; registered by `import("./users")` and by `require("./users")`; under `prefix: config.prefix`; registered nowhere the scan reads | `users` serves `GET /v1/users/{id}`, the same through each form; `GET */{id}`; `GET */{id}` |
| EM34 | `function build() { const app = Fastify(); app.register(users, { prefix: "/users" }); registerAdmin(app); return app }`, `registerAdmin` registering `app.delete("/admin/:id", h)` on what it is handed | `users` is served under `/users`, and `registerAdmin` serves `DELETE /admin/{id}` |
| EM35 | A Fastify `app.get("/", h)` in a plugin under `/v1`, `app.get("/a/:id?", h)`, `app.all("/b", h)`; ``app.get(`/a/${id}`, h)``, `app.get("/:id(\\d+)", h)`, `app.get("/:lat-:lng", h)` and `app.setNotFoundHandler(h)` | `GET /v1`; `GET /a` and `GET /a/{id}`; `* /b`; no route |
| EM36 | `route("orders/:id", "./order.tsx")` under `layout("./shell.tsx", …)` and `prefix("shop", …)`, `order.tsx` exporting a `loader`, an `action` and a `clientLoader`, and `fetch("/shop/orders/42", { method: "POST" })` | The `loader` serves `GET /shop/orders/{id}`, the `action` `POST`, `PUT`, `PATCH` and `DELETE` there, the rest nothing; the request joins the `action` |
| EM37 | A React Router route at `:lang?/about`, one at `files/*`, one at a computed path, a `root.tsx` and a pathless layout, each exporting a `loader` | `GET /about` and `GET /{lang}/about`; `GET /files/{...}`; none on the others |
| EM38 | An endpoint whose `handler` names a function another module exports, a name that binds nothing, a member with no Symbol of a class in the workspace, and a scope, by method `*` and by `GET` | The function lists the route; the declaring Symbol does; the class does; the scope's own endpoints are served under the path, and the scope lists `GET` there. A handler a test file registers from outside the test files lists nothing |
| EM39 | A scope with `prefix: "/users"` mounted at `/v1`, mounted at `/v2` with `replacesPrefix`, and one no mount reaches; a scope `at` no path, mounted and not | `/v1/users`, `/v2`, `*/users`; served under the mount, and nowhere |
| EM40 | A mount of `urlpatterns` from the module `shop.urls`, which the file imports nowhere | What `shop/urls.py` binds to `urlpatterns` is served under the mount |
| EM41 | FastAPI's `app.include_router(users.router, prefix=f"{API}/v1")` with `API = "/api"`, of `APIRouter(prefix="/users")` in another module registering `@router.get("/{user_id:int}")` and `@router.get("/{name}.{extension}")`; the same included under `settings.API_PREFIX` | `GET /api/v1/users/{user_id}`, and nothing for the second; `GET */users/{user_id}` |
| EM42 | `def create_app()` that makes the app, includes a router of its own under `/api`, which includes each of `(users, health)` by `module.router`, and hands the app to `register_legacy(app)`; `app = create_app()` with `@app.get("/")` in `main.py` | `users` and `health` serve their paths under `/api`, and what `register_legacy` includes at its own; `GET /` |
| EM43 | Flask blueprints written with `url_prefix="/own"`, registered with none, with `/admin` and with `/`, and one registered nowhere | `/own/…`, `/admin/…`, `/…`, `*/own/…` |
| EM44 | `add_url_rule("/users", view_func=UserAPI.as_view("users"))` for a `MethodView` that writes `post` and inherits `get` from a class of the workspace, and `/items/<int:id>` with `methods=["GET"]` for one that writes `get` and `delete` | `GET /users` on the inherited `get`, `POST /users` on `UserAPI.post`; `GET /items/{id}` alone |
| EM45 | `ROOT_URLCONF = "site.urls"`, whose patterns include `"shop.urls"` at `shop/`, a list at `accounts/` and `admin.site.urls`, and name `views.spa` at `^app/(?P<rest>.*)$` | `shop/urls.py`'s views under `/shop`, the list's under `/accounts`, `* /app/{rest...}` on `spa`; nothing for the admin |
| EM46 | `path("items/", Items.as_view())` for a `ListCreateAPIView` that writes `post`, and `path("about/", TemplateView.as_view(…))` | `POST /items` on `Items.post` and `GET /items` on `Items`; `GET /about` on the list of patterns |
| EM47 | `router.register("users", UserViewSet)` for a `ReadOnlyModelViewSet` that writes `list` and an `@action(detail=True, methods=["post"]) activate`, the router included at `api/` | `GET /api/users` on `list`, `GET /api/users/{pk}` on the class, `POST /api/users/{pk}/activate` on `activate` |
| EM47a | `path("proxy/", Proxy.as_view())` for a `View` that writes `dispatch` alone, `path("mixed/", Mixed.as_view())` for one of a package's mixin and `View` that writes no method, and `path("auto/", views.listing(User))` | `* /proxy` on `Proxy.dispatch`; `* /mixed` on `Mixed`; `* /auto` on `listing` |
| EM47b | `include(blog_routes)`, a list imported by that name, and `include(shop.urls)` after `import shop.urls` | Each module's patterns under the path of its `include` |
| EM47c | `add_url_rule("/secret", view_func=login_required(views.show))`, and `add_url_rule("/r", view_func=views.R.as_view("r"), methods=["GET", "POST"])` for a `View` of another module | `GET /secret` on `show`; `GET /r` and `POST /r` on `R.dispatch_request` |
| EM47d | `def init(app: FastAPI, api: APIRouter)` that registers `/health` on the one and `/items` on the other; `def register(app: FastAPI, prefix: str)` including a router at `prefix`, in a module whose own `prefix` is `"/internal"` | `GET /health` and `GET */items`; the router's routes under `*/` |
| EM48 | `` fetch(`/api/users/${id}`) `` in a TypeScript Component and a FastAPI function serving `GET /api/users/{id}` in a Python one | An edge from the caller to the function, `via: "http"` |
| EM49 | An endpoint and a mount whose `handler` and `name` are `Users.List` and `Users.Register` read off a value of declared type `Users`, and `NewUsers().List` off what the call `NewUsers` gives; `ctl.Users.List` as a `handler`, a mount's `name` and a framework's call, where the module `ctl` imports declares `Users` with that type; two handlers `List` read off values of two types in one Symbol | Each reaches the method of the type the value has, and lists the route or serves its own there; each `List` its own type's |
| EM50 | gin's `api := r.Group(API + "/v1")` with `const API = "/api"`, `api.GET("/users/:id", show)`, `handlers.Register(api)` in another package registering `rg.GET("", h.List)` on the group it is handed, and `r.GET("/files/:name:raw", show)`; `func users(rg *gin.RouterGroup) { rg = rg.Group("/users"); rg.GET("/:id", show) }` handed `r.Group("/api")` | `GET /api/v1/users/{id}` on `show`, `GET /api/v1` on the method, and nothing for the last; `GET /api/users/{id}` |
| EM51 | `func (s *Server) routes()` that registers `s.health` on the field `s.router *gin.Engine` and `s.items()` on `s.api *gin.RouterGroup`; the same with the struct in another file, in a Component recording `gin`, and in one recording `echo` too; `s.GET("/x", s.show)` on a `Server` that embeds `*gin.Engine` | `GET /health` and `GET */items`; both under `*/`; none; `GET /x` |
| EM52 | axum's `Router::new().nest("/api", Router::new().nest("/users", users::routes()))`, `users::routes` registering `/{id}` with `get(show).delete(remove)`; the same router nested under `/v1` and, cloned, under `/v2`; `Router::new().route(&format!("{}/x", base()), get(show))`; `type AppRouter = Router<App>` with `fn given() -> AppRouter { inner() }` nested at `/given`; a `#[tokio::test]` that routes `show` at `/x` | `GET /api/users/{id}` on `show` and `DELETE` on `remove`; both paths; `GET */x`; what `inner` registers under `/given`; nothing |
| EM53 | Koa's `new Router({ prefix: "/users" })` with `router.get("user", "/:id", show)` and `router.del("/:id", remove)`, exported and mounted by another module's `api.use("/v1", users.routes())`; a router mounted on nothing; `` router.get(`${BASE}/x`, h) `` with an imported `BASE`; `router.get("/:id(\\d+)", h)`; `new Router({ "prefix": "/q" })`, and one whose key is computed | `GET` and `DELETE /v1/users/{id}`; under `*/`; `GET */x`; nothing; under `/q`, and under `*/` |
| EM54 | `export default (app: Koa) => { const router = new Router(); router.get("/a", h); app.use(router.routes()) }` called as `register(app)` where `app` is made; `export function api() { const router = new Router(); …; return router }` in `app.use(api().routes())`; `(app, router) => { router.get("/b", h); app.use(router.routes()) }`; `({ router }) => { router.get("/c", h) }` called as `register({ router })`; a router made and mounted in a `try`; `(http, config) => http.get("/things", config)` | Each function serves its routes where its caller puts them, and the last serves none |
| EM55 | Astro's `src/pages/api/items/[id].ts` exporting `GET` and `ALL`, `src/pages/feed.xml.ts`, `src/pages/items/[id].json.ts` and `src/pages/_lib/items.ts`; `server = { user: { create }, ping: defineAction(…), remote }`, `remote` imported | `GET /api/items/{id}` and a fallback `*` there; `GET /feed.xml`; nothing for the last two; `POST /_actions/user.create` on `create` and `POST /_actions/ping` on `server` |
| EM56 | `` fetch(`/api/items/${id}`) `` in a TypeScript Component and a gin, an axum, a Koa and an Astro Component each serving it | An edge from the caller to the handler of each, `via: "http"` |

## 11. Design Decisions

### 11.1 Why routes are declared, not read off `derivedBy`

A route's method and path are already in the evidence strings of some plugins
(`effects-plugin:fetch:POST:/api/invoices`), but `derivedBy` is each plugin's rationale in its own
words, and a matcher parsing it would tie the core to every plugin's spelling. A declared field
holds one grammar that every plugin writes, the core holds every declaration to (§2.3), and the
schema checks in the IR.

### 11.2 Why names resolve as references

A router mounted from another file, or registered on one another file makes, is named there, and
only call resolution reads which Symbol a name in a file is. So the core asks the resolver, once
every Symbol is known, what each name a declaration holds binds where the declaring Symbol is
written, as it asks for the head of a call. The plugin need not report a call for the name, and a
name is resolved the same way whichever framework declared it.

### 11.3 Why an unread mount is no root

A scope the scan sees no mount of is either an application, served at the root, or a router whose
mount it could not read. Serving the router at the root wrote routes it does not serve and drew
edges from requests to the root to it, while the requests that do reach it found nothing. Only the
framework knows which a scope is, so a plugin says `root`, and every other scope is served under a
prefix no file says: its routes are matched by what they write, and never by where they sit.

### 11.4 Why the closest match alone

A string-level matcher cannot know which deployment answers a request, so it joins every route it
could reach — except a looser one where a closer one matches. Without that rule a single-page app's
`app.get("*", sendIndex)` would draw an edge from every request in the front end, which no reviewer
reads as the request's target, and `` `/api/users/${id}` `` would reach `/api/users/me` as surely
as `/api/users/{id}`.

### 11.5 Why a named host matches nothing

A path is all the scan can compare, and `https://api.stripe.com/v1/charges` shares its path with
whatever route a service in the workspace happens to serve at `/v1/charges`. A request the source
sends to a named host is to that host, whatever a substitution fills in around the name; one sent
to a host the source leaves wholly to configuration, or to this machine, may be to a service in the
workspace, and is matched.

### 11.6 Why an unmatched request draws no edge

[multi-language-id.md](./multi-language-id.md) once planned an edge to the bare path for a request
nothing serves. A Dependency's ends are Symbols or Components, which the integrity check, the diff
and the projection all read as such; the request is already on the effect, where a consumer that
wants unmatched requests finds them.

### 11.7 Why the request lists what serves it

The Dependency alone would say that two Symbols are joined, but not by which of the sender's requests,
and a reader holding only the Symbols — the diff document carries Symbols, not `dependencies[]` —
could not draw the edge at all. `servedBy` puts the match where the request is, as `Call.resolved`
puts a call's callee where the call is, so the Slice View draws a request under the line that sends
it and `aburi explain` names what serves it, from the same data the edges are written from.
