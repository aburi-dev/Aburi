# @aburi/effects-fetch

Fetch effect plugin for `@aburi/core`. Classifies a request made through the
Fetch API, or through a client's request function, into the core `network.http`
effect, so the IR shows that a handler calls a remote service rather than
leaving `fetch` as an opaque string in `Symbol.calls[]`.

Recognised shapes, each at `high` but where a section below says otherwise:

| Source shape | Effect | `derivedBy` |
|---|---|---|
| `fetch(url, init)`, `globalThis.fetch(…)`, `window.fetch(…)`, `self.fetch(…)`, `global.fetch(…)` | `network.http` | `effects-plugin:fetch:<METHOD>:<url>` |
| `fetch(…)` / `request(…)` imported from `undici` | `network.http` | `effects-plugin:fetch:<METHOD>:<url>` |
| the `fetch` SvelteKit hands a `load`, an endpoint, an action, `handle`, `handleFetch`, `handleError` or `reroute`: `load({ fetch })`, `event.fetch(…)` | `network.http` | `effects-plugin:fetch:<METHOD>:<url>` |
| the default export of `node-fetch`, the default export or `fetch` of `cross-fetch` | `network.http` | `effects-plugin:fetch:<METHOD>:<url>` |
| `ofetch(…)` and `$fetch(…)` imported from `ofetch`, their `raw` and `native`, and an instance `ofetch.create(…)` makes or a type `$Fetch` declares | `network.http` | `effects-plugin:fetch:<METHOD>:<url>` |
| `got(…)` and `ky(…)`, a method's name of either (`got.post(…)`, `ky.get(…)`), got's `stream` and `paginate`, an instance `got.extend(…)`, `ky.create(…)` or `ky.extend(…)` makes, and a type `Got` or `KyInstance` declares | `network.http` | `effects-plugin:fetch:<METHOD>:<url>` |
| in a Nuxt or Nitro package, the global `$fetch(…)`; in a Nuxt one `useFetch(…)`, `useLazyFetch(…)` and what `useRequestFetch()` gives back, imported from `#imports` or not; the `event.$fetch(…)` and `event.fetch(…)` of a Nitro handler | `network.http` | `effects-plugin:fetch:<METHOD>:<url>` |
| a Hono client's `client.users[":id"].$get()`, and its `$ws()` | `network.http`, `network.ws` | `effects-plugin:fetch:<METHOD>:<url>` |
| an `openapi-fetch` client's `client.GET("/users/{id}", …)`, `client.request(…)` and `client["/users/{id}"].GET(…)` | `network.http` | `effects-plugin:fetch:<METHOD>:<url>` |
| the `fetchJson`, `fetchText` and `fetchBlob` of the runtime a client `oazapfts` generates calls | `network.http` | `effects-plugin:fetch:<METHOD>:<url>` |
| a function of your own that [`requestFunctions`](#your-own-request-functions) names | `network.http` | `effects-plugin:fetch:<METHOD>:<url>` |

The global forms count only where nothing around the call declares the leading
name: a `fetch` parameter, a local `const window` or an import named `fetch`
from another module is not the runtime's. The one parameter that is known is
SvelteKit's: in one of the functions above, which `@aburi/framework-sveltekit`
tells by their `extKind`, a `fetch` read off the first parameter is the
runtime's, whether a pattern or `event.fetch` reads it. In a function such a
handler passes it on to, it is not. A client import is followed under any local
name, through a namespace import (`undici.request(…)`), through what
`require` binds (`const fetch = require("node-fetch")`, whose module is the
function), and through a workspace module that re-exports it, renamed or whole
(`export { default as fetch } from "node-fetch"`,
`export * as http from "undici"`).

### Method and URL

- `<url>` is the first argument when it is a string literal, or a template's
  text with each run of substitutions read as one `*`:
  `` fetch(`/api/invoices/${id}`) `` records `/api/invoices/*`. Its whitespace
  is collapsed to one space and it is cut to 120 code points plus `...`, as a
  rule's text is. It is `*` for any other value.
- `<METHOD>` is the init's `method` when it is a string. `fetch` upper-cases the
  six methods the Fetch API normalizes (`{ method: "post" }` records `POST`) and
  keeps any other as written, so `{ method: "patch" }`, which the Fetch API
  sends lowercase, records `patch`. Left unstated it is `GET`, except for a
  `fetch` whose first argument is neither a string literal nor a template: that
  may be a `Request`, which carries a method of its own, so the method is `*`.
- undici's `request` takes its options second, or alone in place of the URL, and
  sends `PUT` for options with a `body` and no `method`. Its method is kept as
  written. A `path` option replaces the URL's path, so the URL is then `*`, and
  a lone options object's URL is its `origin` and `path`.
- `ofetch`, `$fetch` and Nuxt's composables upper-case any method, and join a
  `baseURL` their options write, or else the one their instance was made with, to
  the URL: `*` where the instance's options are a name, or spread one. `useFetch` may be handed a function that gives back the URL
  (`` useFetch(() => `/api/users/${id}`) ``), and is a `GET` where it names no
  method.
- `got` and `ky` upper-case any method too, and join the `prefixUrl` (version 2
  of ky: `prefix`) their options write, or else the one their instance was made
  with, to the URL, an instance made from another adding to what that one has.
  Ky's `baseUrl` is what the URL is resolved against, as a link on a page is.
- The method is `*` wherever the source does not say it: a `method` that is not
  a string, and an init or options that are not an object literal. In one that
  spreads another object, what is written past the spread is read:
  `{ ...init, method: "DELETE" }` is `DELETE`, and `{ method: "DELETE", ...init }`
  is `*`.

```ts
await fetch(`https://api.example.com/v1/charges/${id}`, { method: "POST", body })
// network.http `fetch`, effects-plugin:fetch:POST:https://api.example.com/v1/charges/*
```

The classification also declares the request, its method and its whole URL, never cut as the
evidence is, which the scan reads a path from and matches to the routes the workspace serves: a
relative URL, a base left to a substitution (`*/v1/charges`) or a URL to `localhost` or to a host
left wholly to a substitution can be served in the workspace; a URL to a named host, around a
substitution or on any port (`` `https://${region}.stripe.com/…` ``), is not.
[`endpoint-matching.md`](../../docs/design/endpoint-matching.md) has the contract.

The effect's `clauses` name the headers the options write, in lower case, their query and their
credentials (`headers.authorization`, `credentials`), and never a value, so the diff reports a
request that dropped its `Authorization` header as a change of its effect. `*` stands for options
the call does not spell.

### Typed clients

A client typed by a server or by an OpenAPI document spells its request in its members or in a
path template. It is told by the call that makes it, in the file, in a class field or in the module
it is imported from, or by `openapi-fetch`'s own type (`export const api: Client<paths> = …`). Its
URL is under the base that call is handed, `*` where the source does not spell it or gives the type
alone:

```ts
const client = hc<AppType>("http://localhost:8787")
await client.users[":id"].$get({ param: { id } })
// network.http, effects-plugin:fetch:GET:http://localhost:8787/users/*

const api = createClient<paths>({ baseUrl: "/api" })
await api.GET("/users/{id}", { params: { path: { id } } })
// network.http, effects-plugin:fetch:GET:/api/users/*
```

In a package that depends on `hono`, a chain that ends in `$get`, `$post`, `$put`, `$patch`,
`$delete`, `$options` or `$head` is read as a Hono client's at `medium` where nothing says what
made the client, with `*` for its base: a server's module often hands out a function that calls
`hc` for its own routes. `$url()` and `$path()` send nothing and are left alone.

### Your own request functions

Generators such as `openapi-typescript-codegen` write the function that sends the request into
your workspace, and a wrapper of your own is no different: inside it the URL is a parameter. Name the function, and each call of it is read as the request it spells:

```json
{
  "effects": ["effects-fetch"],
  "pluginOptions": {
    "effects-fetch": {
      "requestFunctions": [
        { "function": "request", "module": "core/request", "url": "1.url", "method": "1.method" },
        { "function": "api.remove", "url": 0, "method": "DELETE", "baseUrl": "/api" }
      ]
    }
  }
}
```

| key | |
|---|---|
| `function` | the function as a call spells it (`request`, `api.remove`), or with `module`, as that module exports it |
| `module` | the end of the path the function is imported from: `"core/request"` is `"../core/request"` and `"@/core/request.ts"` |
| `url` | where a call spells the URL: an argument, counted from `0`, or a member of the object there (`"1.url"`) |
| `method` | the same for the method, or the method every call sends; `GET` when left out |
| `baseUrl` | the URL the function sends a path under; the base is `*` when left out |

The first entry reads `request(OpenAPI, { method: "GET", url: "/users/{id}", path: { id } })` as
`GET:*/users/*`; a `{id}` and a `:id` segment of the path are each `*`. A method of one of your
classes is named as a call spells it, `this.httpRequest.request` in the class client
`openapi-typescript-codegen` generates. A value of any other shape stops the scan at startup.

### Wrappers

A function that wraps `fetch` in `lib/http.ts` is classified at the `fetch` it
calls, and its callers get the effect as any effect reaches them: propagated
along the calls the resolver links. A route that calls `post("/orders", body)`
carries `network.http` `[propagated from post]`, with the wrapper's own
`derivedBy`, which reads `*` where the wrapper passes its parameters through. A
wrapper [`requestFunctions`](#your-own-request-functions) names is read at each call instead.

### Known limitations

- **A request is read unless its URL names another host.** `Effect.target` is
  the callee (`fetch`, `request`), the string the call would have in `calls[]`,
  so the method and the URL ride in each Effect's `derivedBy` and `request`. The
  `logic` fingerprint and the diff's effect delta read the request's method and
  path, so an edit to either is a logic change with the effect modified, whether
  or not a route in the workspace serves it; the query is not part of the path.
  A URL naming a host outside the workspace records no request, and neither does
  one the source does not spell, such as a variable: an edit to its URL, or to
  the method of `fetch(url, { method })`, moves `syntax` alone where the call
  sits outside every rule, as an edit to a value a Prisma call's `where` compares does; inside
  one, such as `return await fetch(…)`, the rule's text carries it and `logic`
  moves. A request added, removed or sent through another client is an effect
  added or removed.
- **A caller sees one request per effect and target.** Propagation merges a caller's
  effects by effect and target, keeping one `derivedBy`, so a route that reaches
  `GET /users` and `DELETE /users/*` through two wrappers carries one
  `network.http fetch`, and a route that makes a `fetch` of its own carries no
  propagated one. `derivedFrom` leads to the functions the rest come from.
- **A namespace import of a workspace barrel is not followed.**
  `import * as http from "./http"; http.fetch(…)` is left in `calls[]`, as is a
  name a barrel passes on through `export * from "undici"`.
- **`new Request(…)` is not a request.** It builds one without sending it, and
  the `fetch(request)` that sends it records the method as `*`.
- **A Hono endpoint held in a name is not read.** `const get = client.users.$get`
  and the `get()` that follows spell the path apart from the call.
- **An instance the global `$fetch.create(…)` makes is read in its own file.**
  Imported from another module it is not: make it with `ofetch.create(…)` from
  `ofetch`, whose import says what it is. A `$fetch` read off a plugin
  (`useNuxtApp().$api`) is not read either.
- **A client `@hey-api/openapi-ts` generates is not read.** Its requests are in
  `*.gen.ts` files, which a scan leaves out by default, and a call of one names
  no URL.
- **A URL another function builds is `*`.** The `fetch` client orval generates
  sends `fetch(getUserUrl(id), …)`, whose method is read and whose path is not.
- **Other HTTP clients** have their own surfaces: `axios` is read by
  `@aburi/effects-axios`, and `ky`, `got` and `superagent` are not read.

## Install

```bash
pnpm add -D @aburi/effects-fetch
```

## Usage

```ts
import { fetchEffectsPlugin } from "@aburi/effects-fetch"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-fetch"] }
```

`aburi init` lists it for a workspace that depends on `undici`, `node-fetch`,
`cross-fetch`, `ofetch`, `hono`, `openapi-fetch` or `oazapfts`, and for one on Next.js, Nuxt,
Nitro, SvelteKit, Astro, Remix or React Router's framework mode, whose server code calls the
global `fetch`. That
`fetch` is the runtime's, which no manifest declares, so any other workspace
that calls only it adds the plugin itself.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
