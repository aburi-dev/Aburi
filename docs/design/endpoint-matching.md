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
- [effect-plugin.md](./effect-plugin.md) §3.4 — `EffectClassification.request`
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
grammar is left out.

A gRPC service or any other RPC protocol is a third row added the same way: the protocols share
the composition of §4 and the edge of §6, and differ only in how a path is matched (§5).

## 2. Routes: what a Symbol serves

A framework plugin's `classifySymbol` answers `routes`, a list of route declarations
([lang-plugin.md](./lang-plugin.md) §5.2.8):

```ts
interface RouteDeclaration {
  protocol: "http" | "trpc"
  method: string
  path: string
  /** The name, in this file, of the router or app the route is registered on. */
  on?: string
  /** Declares a mount: what the name serves is served under `path`. */
  mount?: string
}
```

A declaration without `mount` is an **endpoint** the Symbol serves at `path`, relative to the
Symbol's **scope**. The scope is the Symbol itself, or, with `on`, the Symbol its file declares at
module level under that name (`router` in `router.get("/x", h)`); where the file declares none, the
scope is the Symbol itself.

A declaration with `mount` is a **mount**: whatever the named Symbol's scope serves is served under
`path`, inside the scope of the declaring Symbol. The name is one the plugin also reports as a
`FrameworkCall` ([lang-plugin.md](./lang-plugin.md) §5.2.6), and the mount reaches the Symbol that
call resolved to; a mount whose call stays unresolved reaches nothing. Its `method` is `*`.

### 2.1 The HTTP route path

A path the plugin declares is in the framework's own syntax translated to one form:

- it begins with `/`, or with `*/`;
- each segment between slashes is a literal, `{name}` — a parameter matching one segment — or,
  last, `{name...}`, matching zero or more; `name` may be empty;
- a leading `*` is a prefix the declaring file cannot see, matching zero or more segments: NestJS's
  `setGlobalPrefix` and URI versioning are written in `main.ts`, not beside the controller.

`:id` (Express, NestJS) becomes `{id}`, `[id]` (Next.js) `{id}`, `[...slug]` and `[[...slug]]`
`{slug...}`, and Express's `*` `{...}`. A segment the plugin cannot translate — a regular
expression, an optional group — leaves the route undeclared rather than declared wrong.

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

`on` and `mount` are composition and are not written: a Symbol mounted under two prefixes lists
each path, and a mount serves nothing itself. The list is sorted by `protocol`, `path`, `method`,
each entry once, and absent when empty (Class B, [ir-schema.md](./ir-schema.md) §1.1). A dropped
Symbol has none.

## 3. Requests: what a call asks for

An effect plugin's `classify` answers `request` beside the effect
([effect-plugin.md](./effect-plugin.md) §3.4):

```ts
type RequestDeclaration =
  | { protocol: "http"; method: string; url: string }
  | { protocol: "trpc"; method: string; path: string }
```

The `url` and the `path` are as the source spells them, `*` standing for each run of substitutions
in a template (`spelledArgument`), and the method `*` where the source does not say it.

### 3.1 The HTTP request path

The core reads a path from the URL, or none:

| URL | Path |
| --- | --- |
| `/api/invoices?draft=1` | `/api/invoices` — the query and the fragment are cut |
| `` `/api/invoices/${id}` `` → `/api/invoices/*` | `/api/invoices/*` — `*` in a segment matches within it |
| `` `${API_URL}/invoices` `` → `*/invoices` | `*/invoices` — a base the source does not spell, matching zero or more segments |
| `` `http://${host}/invoices` ``, `http://localhost:3000/invoices` | `/invoices` — a host the scan cannot place, or this machine |
| `https://api.stripe.com/v1/charges` | none: a named host is outside the workspace |
| `invoices`, `*`, `*api`, a URL with no letter or digit outside `*` and `/` | none |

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

1. Each mount joins its declaring scope to the scope of the Symbol its call resolved to, under its
   path. Mounts of one protocol compose only with routes of that protocol.
2. A scope no mount reaches is served at the root: its prefix is empty. A scope one or more mounts
   reach is served under each of their prefixes, each the mounting scope's prefix joined with the
   mount's path — and only there, as Express serves a mounted router only where it is mounted.
3. A mount that would reach a scope through itself is not followed.
4. Each endpoint is served at each of its scope's prefixes joined with its path. A tRPC endpoint
   whose path is then empty — a procedure no router mounts — is served at no path a client can
   name, and is not written.

Joining HTTP paths puts one `/` between them (`/api` and `/users` are `/api/users`; `/api` and `/`
are `/api`); joining tRPC paths puts one `.` (`post` and `byId` are `post.byId`; an empty side adds
nothing).

## 5. Matching

A request matches an endpoint of its protocol whose method it shares, `*` sharing any.

**HTTP.** Both paths are split on `/`, empty segments dropped. A request segment `*` matches any one
segment, and `*` inside a segment matches any run of characters of an endpoint's literal; a leading
`*` and a `{name...}` match zero or more segments; a `{name}` matches any one. Literals compare by
code unit, case and percent-encoding as written. Of the endpoints a request matches, it is joined to
those whose literal segments match the most of its literal segments — the most specific, as a
router prefers a written route to a catch-all. Ties join each. Where either path is led by a `*`, a
match lines up at least one literal of each: a route with none behind its prefix, as
`@Controller() @Get()` declares at `*/`, would otherwise serve every request of its method.

**tRPC.** The paths are equal.

## 6. The edge

For each request a kept Symbol sends, from its locally detected effects, the scan lists the other
kept Symbols serving an endpoint it matches as the request's `servedBy`, ascending, and absent where
there are none. For each Symbol a request is served by, it writes one Dependency:

```jsonc
{ "from": "ts:apps/web/src/invoice-form.ts#submit",
  "to": "ts:apps/api/src/invoices.controller.ts#InvoicesController.create",
  "via": "http", "direction": "outbound", "effect": "network.http" }
```

`via` is `http` for both protocols ([multi-language-id.md](./multi-language-id.md) §4.2), and
`effect` is the request's effect id; where one Symbol's requests reach another under several, the
least by code unit. The pair is one edge however many requests make it ([ir-schema.md](./ir-schema.md)
§14 #13). A Symbol's request to a route it serves itself draws none. `servedBy` and the edges say
the same thing two ways, as `Call.resolved` and `via: "call"` do: the edges are what every reader of
`dependencies[]` sees, `servedBy` which request each came from ([ir-schema.md](./ir-schema.md) §14
#26).

The edge is a dependency, not a call: effects do not propagate along it
([multi-language-id.md](./multi-language-id.md) §6), `aburi explain` does not list it under Calls,
and `Symbol.calls[]` is unchanged. `aburi diff` compares it as it compares any dependency
([diff-algorithm.md](./diff-algorithm.md) §6.2), so a route renamed under its caller is a
dependency removed, and the Slice View clusters its ends and draws the request under its sender
([slice-view.md](./slice-view.md) §5.5, §12.2).

## 7. Configuration

`matchEndpoints` (default `true`, [config.md](./config.md) §10.4): `false` matches nothing, so no
request carries `servedBy` and no edge is drawn. Routes and requests are still recorded, since they
say what each Symbol serves and sends whatever is matched.

## 8. First-party plugins

| Plugin | Declares |
| --- | --- |
| `@aburi/framework-nestjs` | For a route method, each path of its controller joined with each of its own, behind `*`: `@Controller("billing")` and `@Get(":id")` serve `GET */billing/{id}`; `@All` serves `*` |
| `@aburi/framework-express` | For a registration, each route its chain registers on the receiver it starts from (`on`), and for `use(path, router)` a mount of the name; `all` serves `*` |
| `@aburi/framework-next` | For a route handler, each verb it exports at the path its `app/` directories spell: route groups `(name)` and slots `@name` leave none, `%5F` is `_` |
| `@aburi/framework-trpc` | For a router, each procedure written in it at its path, and a mount of each name a key or `mergeRouters` hands it; for a procedure, its own at the empty path |
| `@aburi/effects-fetch`, `@aburi/effects-axios` | For a request, its method and URL |
| `@aburi/effects-trpc` | For a client call, the procedure family and path |

## 9. What it does not match

- A prefix decided outside the files the plugins read: Next.js's `basePath`, a proxy's rewrite, an
  axios instance's `baseURL`. A request through one reads its base as unknown only when the source
  spells it as a substitution.
- A router mounted through what is no name: `app.use("/api", require("./api"))`.
- A URL longer than the 120 code points a plugin's spelling is cut at: it is matched as cut, so the
  segments past the cut match nothing.
- A tRPC client reached through a receiver of more than one name (`api.trpc.post.byId.useQuery()`):
  the plugin reads the extra name as a key, so the path matches no procedure.
- Events, shared tables and scripts ([multi-language-id.md](./multi-language-id.md) §4.1): their
  signals have no producer and consumer declaration yet.

## 10. Verifiable Properties

| ID | Input | Expected |
| --- | --- | --- |
| EM1 | `fetch("/api/invoices", { method: "POST" })` in one Component, a Next.js `app/api/invoices/route.ts` exporting `POST` in another | `{ from: <caller>, to: <POST>, via: "http", direction: "outbound", effect: "network.http" }`; the handler's `routes` is `[{ protocol: "http", method: "POST", path: "/api/invoices" }]`, and the request's `servedBy` is `[<POST>]` |
| EM2 | `` fetch(`${API}/billing/invoices/${id}`) `` and a NestJS `@Controller("billing")` method `@Get(":id")` | The request path is `*/billing/invoices/*`, the route `GET */billing/{id}`; no edge. With `@Controller("billing/invoices")`, an edge |
| EM3 | `axios.get("https://api.stripe.com/v1/charges")` beside an Express `app.get("/v1/charges", h)` | No `request` on the effect, no edge |
| EM4 | `app.use("/api", users)` where `users` is the router `routes/users.ts` exports, which registers `router.get("/:id", h)`; a request to `/api/42` | The registration's `routes` is `GET /api/{id}`, and the request has an edge to it; `/42` has none |
| EM5 | The same router also mounted at `/v2` | Its registration lists `GET /api/{id}` and `GET /v2/{id}` |
| EM6 | A request to `/api/invoices`, with `GET /api/invoices` and `GET /api/{name...}` served | An edge to the first only; with only the second, an edge to it |
| EM7 | `app.all("/health", h)` and `fetch("/health", { method: "DELETE" })` | An edge |
| EM8 | `appRouter = createTRPCRouter({ post: postRouter })`, `postRouter = createTRPCRouter({ byId: publicProcedure.query(fn) })`, and `api.post.byId.useQuery()` | The edge runs to `postRouter`, whose `routes` is `[{ protocol: "trpc", method: "query", path: "post.byId" }]`, with `effect: "network.rpc"`; `api.post.byId.useMutation()` matches none |
| EM9 | A router `{ byId }` mounting the procedure const `byId` | `byId` serves `byId` and the edge runs to it |
| EM10 | Two routers mounting each other | Neither is followed through the other; the scan completes |
| EM11 | `matchEndpoints: false` | No `via: "http"` dependency and no `servedBy`; `routes` and the rest of `request` as with it on |
| EM12 | A handler that fetches its own route | No edge |
| EM13 | A Symbol sending two requests to one handler, `network.http` and `x-acme:call` | One edge, `effect: "network.http"` |
| EM14 | A request matched to a dropped Symbol's route | No edge, and no `routes` on the dropped Symbol |
| EM15 | An IR whose `via: "http"` edge no request's `servedBy` names, or a `servedBy` naming a Symbol with no `routes` and no edge | `checkIRIntegrity` reports #26 |
| EM16 | A NestJS `@Controller()` method `@Get()`, whose route is `GET */`, and `fetch("/api/invoices")` | No edge; with `@Get("invoices")` and `fetch("/api/invoices")`, an edge |

## 11. Design Decisions

### 11.1 Why routes are declared, not read off `derivedBy`

A route's method and path are already in the evidence strings of some plugins
(`effects-plugin:fetch:POST:/api/invoices`), but `derivedBy` is each plugin's rationale in its own
words, and a matcher parsing it would tie the core to every plugin's spelling. A declared field
holds one grammar that every plugin writes and the schema checks.

### 11.2 Why mounts resolve through a call

A router mounted from another file is named there, and only call resolution reads which Symbol a
name in a file is. A mount names a call its plugin already reports, so the matcher reuses that
answer instead of resolving names a second way; and a framework that runs what it mounts —
Express calls the router, tRPC the procedures — is described by that call anyway.

### 11.3 Why the most specific match alone

A string-level matcher cannot know which deployment answers a request, so it joins every route it
could reach — except a less specific one where a more specific one matches. Without that rule a
single-page app's `app.get("*", sendIndex)` would draw an edge from every request in the front end,
which no reviewer reads as the request's target.

### 11.4 Why a named host matches nothing

A path is all the scan can compare, and `https://api.stripe.com/v1/charges` shares its path with
whatever route a service in the workspace happens to serve at `/v1/charges`. A request the source
sends to a named host is to that host; one sent to a host the source leaves to configuration, or to
this machine, may be to a service in the workspace, and is matched.

### 11.5 Why an unmatched request draws no edge

[multi-language-id.md](./multi-language-id.md) once planned an edge to the bare path for a request
nothing serves. A Dependency's ends are Symbols or Components, which the integrity check, the diff
and the projection all read as such; the request is already on the effect, where a consumer that
wants unmatched requests finds them.

### 11.6 Why the request lists what serves it

The Dependency alone would say that two Symbols are joined, but not by which of the sender's requests,
and a reader holding only the Symbols — the diff document carries Symbols, not `dependencies[]` —
could not draw the edge at all. `servedBy` puts the match where the request is, as `Call.resolved`
puts a call's callee where the call is, so the Slice View draws a request under the line that sends
it and `aburi explain` names what serves it, from the same data the edges are written from.
