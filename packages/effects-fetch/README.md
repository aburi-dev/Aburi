# @aburi/effects-fetch

Fetch effect plugin for `@aburi/core`. Classifies a request made through the
Fetch API, or through a client that copies it, into the core `network.http`
effect, so the IR shows that a handler calls a remote service rather than
leaving `fetch` as an opaque string in `Symbol.calls[]`.

Recognised shapes, each at `high`:

| Source shape | Effect | `derivedBy` |
|---|---|---|
| `fetch(url, init)`, `globalThis.fetch(…)`, `window.fetch(…)`, `self.fetch(…)`, `global.fetch(…)` | `network.http` | `effects-plugin:fetch:<METHOD>:<url>` |
| `fetch(…)` / `request(…)` imported from `undici` | `network.http` | `effects-plugin:fetch:<METHOD>:<url>` |
| the default export of `node-fetch`, the default export or `fetch` of `cross-fetch` | `network.http` | `effects-plugin:fetch:<METHOD>:<url>` |

The global forms count only where nothing around the call declares the leading
name: a `fetch` parameter, a local `const window` or an import named `fetch`
from another module is not the runtime's. A client import is followed under any
local name, through a namespace import (`undici.request(…)`) and through a
workspace module that re-exports it.

## Method and URL

- `<url>` is the first argument when it is a string literal, or a template's
  text with each run of substitutions read as one `*`:
  `` fetch(`/api/invoices/${id}`) `` records `/api/invoices/*`. It is cut to 120
  code points plus `...`, and is `*` for any other value.
- `<METHOD>` is the init's `method` when it is a literal, upper-cased:
  `{ method: "post" }` records `POST`. Left unstated it is `GET`, the default of
  the Fetch API and of `undici.request`, except for a `fetch` whose first
  argument is not a literal: that may be a `Request`, which carries a method of
  its own, so the method is `*`. It is `*` too for a `method` that is not a
  literal, and for an init that is not an object literal or that spreads another
  object into itself.

```ts
await fetch(`https://api.example.com/v1/charges/${id}`, { method: "POST", body })
// network.http `fetch`, effects-plugin:fetch:POST:https://api.example.com/v1/charges/*
```

## Wrappers

A function that wraps `fetch` in `lib/http.ts` is classified at the `fetch` it
calls, and its callers get the effect as any effect reaches them: propagated
along the calls the resolver links. A route that calls `post("/orders", body)`
carries `network.http` `[propagated from post]`, with the wrapper's own
`derivedBy`, which reads `*` where the wrapper passes its parameters through.

## Known limitations

- **The method and the URL are evidence, not identity.** `Effect.target` is the
  callee (`fetch`, `request`), the string the call would have in `calls[]`, so
  the method and the URL ride in `derivedBy`. Neither the `logic` fingerprint
  nor the diff's effect delta reads `derivedBy`: an edit to the URL or the
  method alone is reported as a `syntax` change, as an edit to a Prisma call's
  `where` is. A request added, removed or sent through another client is an
  effect added or removed.
- **`new Request(…)` is not a request.** It builds one without sending it, and
  the `fetch(request)` that sends it records the method as `*`.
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

`aburi init` lists it for a workspace that depends on `undici`, `node-fetch` or
`cross-fetch`. The global `fetch` is the runtime's, which no manifest declares,
so a workspace that calls only it adds the plugin itself.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
