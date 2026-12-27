# @aburi/effects-axios

axios effect plugin for `@aburi/core`. Classifies a request made through
[axios](https://axios-http.com) into the core `network.http` effect, so the IR
shows that a handler calls a remote service rather than leaving `api.get` as an
opaque string in `Symbol.calls[]`.

Recognised receivers, each at `high`:

| Receiver | Example |
|---|---|
| the default instance, under any import of it: a default, a namespace or a `require`, and through a workspace module's re-export, renamed or not | `axios.get(…)`, `axios(config)`, `http.post(…)` after `import http from "axios"` or `const http = require("axios")` |
| an instance `axios.create(…)` makes in the same module | `api.get(…)` and `api(config)` beside `const api = axios.create(…)`, `this.api.get(…)` beside a field `private api = axios.create(…)`, `axios.create(…).get(…)` |
| the same, made in another workspace module, through a barrel too | `api.get(…)` and `api(config)` beside `import { api } from "./lib/api"`, where that module writes `export const api = axios.create(…)` or `export default axios.create(…)` |
| a name or a field declared as `AxiosInstance`, `AxiosStatic` or `Axios` | `this.client.get(…)` and `this.client(config)` beside `constructor(private client: AxiosInstance)` |
| `@nestjs/axios`'s `HttpService`, and the instance it hands on as `axiosRef` | `this.http.post(…)`, `this.http.axiosRef.get(…)` and `this.http.axiosRef(config)` beside `constructor(private http: HttpService)` |

The receiver is placed by what the source says it is, never by its name: a
`cache.get(…)` beside `const cache = makeCache()` is left alone in a file that
imports axios, and so is a call through a parameter or a local variable named
`axios`.

| Method | Arguments | `derivedBy` |
|---|---|---|
| `get`, `delete`, `head`, `options` | `(url, config)` | `effects-plugin:axios:<METHOD>:<url>`, the method its name says |
| `post`, `put`, `patch`, `postForm`, `putForm`, `patchForm` | `(url, data, config)` | the same |
| `request(config)`, a call of an instance, `axios(config)` or `api(config)` | `(config)` | the config's `method` and `url` |
| `axios(url, config)` or `api(url, config)`: a first argument the source spells as a URL, or any first argument beside a second | `(url, config)` | the URL, and the config's `method` |

`create`, `getUri`, `isAxiosError` and `all` send nothing and are left alone. A
call with more arguments than its method takes is `medium`.

## Method and URL

- `<url>` is the argument when it is a string literal, or a template's text with
  each run of substitutions read as one `*`: `` api.get(`/orders/${id}`) ``
  records `/orders/*`. A config's `url` is read the same way:
  `` axios({ url: `/orders/${id}` }) `` records `/orders/*` too. It is cut to
  120 code points plus `...`, and is `*` for any other value.
- `<METHOD>` is the one the method name sends, or the config's `method` when it
  is a literal, upper-cased in full, as axios sends it:
  `axios({ method: "post", url })` records `POST`. A config that names no
  method, or an empty one, is `GET`, axios's default. It is `*` for a `method`
  that is not a literal, and for a config that is not an object literal. In one
  that spreads another object into itself, what is written past the spread is
  read: `{ ...options, method: "post" }` is `POST`, and `{ method: "post",
  ...options }` is `*`.

```ts
const carrier = axios.create({ baseURL: process.env.CARRIER_URL })
await carrier.get(`/shipments/${id}`)
// network.http `carrier.get`, effects-plugin:axios:GET:*/shipments/*
```

The classification also declares the request, its method and its whole URL, which the scan
matches to the routes the workspace serves, as `effects-fetch` describes. A relative URL is joined
to a `baseURL` the call's own config writes, as axios joins them, so
`axios.get("/v1/charges", { baseURL: "https://api.stripe.com" })` is a request to a named host and
matches nothing, and a `baseURL` the source does not spell is a base left to a substitution
(`*/v1/charges`). Where the call states none, the one its instance was made with is joined, in the
file or in the module the instance is imported from: `api.get("/users")` beside
`const api = axios.create({ baseURL: "/api" })` is a request for `/api/users`. An instance known by
its type alone (`private api: AxiosInstance`), or made with a config held in a name, has a base the
source does not say, so the same call is one for `*/users`. [`endpoint-matching.md`](../../docs/design/endpoint-matching.md)
has the contract.

The effect's `clauses` name the headers a config writes, in lower case, its `params`, its `auth`
and `withCredentials` (`headers.authorization`, `params.userId`), and never a value, so the diff
reports a request that dropped its `Authorization` header as a change of its effect. `*` stands
for a config the call does not spell.

## Known limitations

- **A request is read unless its URL names another host.** `Effect.target` is
  the callee (`carrier.get`), the string the call would have in `calls[]`, so
  the method and the URL ride in `derivedBy` and `request`. The `logic`
  fingerprint and the diff's effect delta read the request's method and path,
  so an edit to the URL alone is a logic change with the effect modified,
  whether or not a route in the workspace serves it. A URL naming a host
  outside the workspace records no request, and neither does one the source
  does not spell, such as a variable; an edit to it is reported as a `syntax`
  change. A request added or removed is an effect added or removed, and so is
  one switched to another method of the instance (`carrier.get` →
  `carrier.delete`), which is its target; a method a config names
  (`axios.request({ method: "get" })` → `"post"`) keeps the target, so the
  effect is modified.
- **A `baseURL` the source gives elsewhere is not joined.** One in a config a
  call hands as a name (`axios.get("/users", config)`), and one set later
  (`api.defaults.baseURL = …`), leave the URL as the call writes it.
- **An instance the source neither types nor holds in a `const` or a field is not
  placed.** A `let`, a field the file assigns again, and an instance returned
  from a function reach the plugin as a name alone. Annotate it as
  `AxiosInstance`, or hold it in a `const`.
- **An instance read off another value is not followed.** `const { axiosRef } =
  this.http` and `const api = this.http.axiosRef` reach the plugin as names
  alone. Call through `this.http.axiosRef`, or annotate the `const` as
  `AxiosInstance`.

## Install

```bash
pnpm add -D @aburi/effects-axios
```

## Usage

```ts
import { axiosEffectsPlugin } from "@aburi/effects-axios"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-axios"] }
```

`aburi init` lists it for a workspace that depends on `axios` or
`@nestjs/axios`.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
