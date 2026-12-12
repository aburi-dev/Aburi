# @aburi/framework-nitro

Nitro framework plugin for `@aburi/core`. It classifies the server routes and server middleware of
a Nuxt app or a standalone Nitro project into `framework:nitro:*` extKinds, keeps each route's URL
path and request method in the IR's `derivedBy`, and names what an object handler runs ahead of
it. Nuxt's server is Nitro, so one plugin covers both.

## Files

The plugin reads the project at the file's nearest `package.json` (else its Component's root), and
classifies the default export of each `.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, `.cts`, `.jsx` or
`.tsx` file under these directories, test (`.test`, `.spec`) and declaration files left out:

| Directory | `extKind` |
|---|---|
| `server/api/**` | `framework:nitro:route`, served under `/api` |
| `server/routes/**` | `framework:nitro:route` |
| `server/middleware/**` | `framework:nitro:middleware`, run ahead of every route |

A Nuxt app (a package recording `nuxt`) also has each local layer's `layers/<name>/server/`
read the same way. A Nitro project (one recording `nitro`) has `api/`, `routes/` and
`middleware/` read at its root as well as under `server/`, since its `srcDir` (Nitro 2) or
`serverDir` (Nitro 3) puts them at either.

The export is classified whatever builds it: `defineEventHandler(…)` and the other definers, a
wrapper of your own (`defineWrappedResponseHandler(…)`), a function, or a name exported as the
default. A handler is a `function` Symbol, or a `const` where the language plugin cannot see the
value is one; the file's `<default>` const for `export default defineEventHandler(…)`.

## Routes

`derivedBy` holds, for a route:

- `framework:nitro:route:<METHOD>` where a suffix restricts the handler to one method
  (`[id].post.ts` gives `framework:nitro:route:POST`; `connect`, `delete`, `get`, `head`,
  `options`, `patch`, `post`, `put`, `query` and `trace`), and `framework:nitro:route` where none
  does;
- `framework:nitro:websocket` for a `.ws` handler;
- `framework:nitro:env:<env>` for a handler only a `.dev`, `.prod` or `.prerender` build registers;
- `route-path:<path>`, the route Nitro registers, written as it writes one: a group's directory
  (`(admin)`) left out, `[id]` as `:id`, `[...]` as `**` and `[...path]` as `**:path`, an `index`
  file as its directory (`server/api/invoices/[id].delete.ts` → `/api/invoices/:id`).

## What runs ahead of a handler

An object handed to `defineEventHandler`, `eventHandler` or `defineHandler` names what h3 runs
around the handler. The functions of `onRequest` (h3 1) and `middleware` (h3 2) run ahead of it,
so the Symbol's `middleware` lists them in the order they are written:

```ts
export default defineEventHandler({
  onRequest: [requireUser, requireRole("admin")],
  handler: listReports,
})
```

gives `["requireUser", "requireRole(\"admin\")"]`, and taking `requireUser` out is a logic change
of the route. Each function the object hands over by name, `onRequest`, `middleware`,
`onBeforeResponse` and `handler` alike, is a call of the Symbol, and so is a handler a definer is
handed by name (`defineCachedEventHandler(listInvoices, { maxAge: 60 })`), so what they do reaches
the route as a propagated effect.

## Guards

`throw createError(…)` ends the request, and so does `return sendRedirect(…)` (or h3 2's
`return redirect(…)`), so an `if` around either is a `guard` rule, as `if (!user) throw …` is:
removing the check is a logic change of the route.

## Where the plugin reads

The plugin reads a file of a package whose recorded frameworks include `nuxt` (component detection
records it for `nuxt`, beside `vue` and `nitro`, which it implies) or `nitro` (for `nitropack` and
`nitro`). In a package recording none, it classifies a handler only with evidence: the export is
built by one of h3's or Nitro's definers, or the file imports `h3`, `nitro` or `nitropack`, since
`api/`, `routes/` and `middleware/` are common directory names elsewhere.

Not read today:

- directories moved by `serverDir`, `srcDir`, `apiDir`, `routesDir` or `apiBaseURL`, and handlers
  registered in config (`handlers`, `devHandlers`, `routeRules`);
- `server/plugins`, `server/tasks`, Nuxt's app (`pages/`, `.vue` components, route middleware);
- the server middleware a route runs behind, on the route's own Symbol: it is in other files;
- a call through Nuxt's or Nitro's auto-import of what `server/utils` exports, which is not
  resolved, so its effects reach a handler only where the handler imports it.

## Install

```bash
pnpm add -D @aburi/framework-nitro
```

## Usage

```ts
import { nitroFrameworkPlugin } from "@aburi/framework-nitro"
```

`aburi init` writes `"framework-nitro"` into `aburi.json` under `frameworks` for a package that
depends on `nuxt`, `nitropack` or `nitro`, and the framework id `nuxt` or `nitro` inside
`components[].frameworks`.

## See also

- [`docs/design/lang-plugin.md`](../../docs/design/lang-plugin.md) — the framework `classifySymbol` contract this plugin implements.
- [`docs/design/extension-vocab.md`](../../docs/design/extension-vocab.md) — how framework `extKind` namespaces plug into the shared vocab.
