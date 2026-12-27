# @aburi/framework-nitro

Nitro framework plugin for `@aburi/core`. It classifies the server routes and server middleware of
a Nuxt app or a standalone Nitro project into `framework:nitro:*` extKinds, keeps each route's URL
path and request method in the IR's `derivedBy`, and names what an object handler runs ahead of
it. Nuxt's server is Nitro, so one plugin covers both.

## Files

The plugin reads the project at the file's nearest `package.json`, or at its Component's root
where the Component is rooted below that directory outside `server/`, `layers/`, `api/`, `routes/`
and `middleware/` (as in a workspace whose only `package.json` is at the top), and classifies the default export of each `.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, `.cts`, `.jsx` or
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
default. A wrapper of your own is named in the Symbol's `middleware` with what it is handed, since
what it adds around the handler is not read: swapping `defineProtectedHandler(list, { role: "admin" })`
for `defineEventHandler(list)`, or its role for another, is a logic change of the route. A handler is a `function` Symbol, or a `const` where the language plugin cannot see the
value is one; the file's `<default>` const for `export default defineEventHandler(…)`.

## Routes

`derivedBy` holds, for a route:

- `framework:nitro:route:<METHOD>` where a suffix restricts the handler to one method
  (`[id].post.ts` gives `framework:nitro:route:POST`; `connect`, `delete`, `get`, `head`,
  `options`, `patch`, `post`, `put` and `trace`, and in a Nitro project Nitro 3's `query`), and
  `framework:nitro:route` where none does;
- `framework:nitro:websocket` for a `.ws` handler of a Nitro project. `.query` and `.ws` are
  Nitro 3's suffixes: a Nuxt app runs on nitropack 2, which registers `report.query.ts` at
  `/report.query` for every method, and so does the plugin there. In a Nitro project the version
  is not known, so they are read as Nitro 3 reads them;
- `framework:nitro:env:<env>` for a handler only a `.dev`, `.prod` or `.prerender` build registers;
- `route-path:<path>`, the route Nitro registers, in Nitro 2's spelling for both versions: a
  group's directory (`(admin)`) left out, `[id]` as `:id`, `[...]` as `**` and `[...path]` as
  `**:path` (Nitro 3 registers `:path(.*)`, and `[user-id]` as `:user_id`), an `index` file as its
  directory (`server/api/invoices/[id].delete.ts` → `/api/invoices/:id`). `route-path:` is the
  vocabulary the route plugins share, written beside the plugin's own entries.

A route also declares the endpoint it serves, `DELETE /api/invoices/{id}` for
`server/api/invoices/[id].delete.ts` and any method where no suffix names one, which the scan
writes to its `routes`. A request the app sends (`fetch("/api/invoices/42", …)`, `$fetch` or `useFetch`, read by
`@aburi/effects-fetch`) is matched to it, a file with no suffix only where no other file of the path
names the request's method, and a file moved to another path is an API change of the handler in
`aburi diff`. A handler only a `.dev` or `.prerender` build registers, a WebSocket handler, a segment
holding a parameter beside text (`v[version]`, `[slug].xml`) and a catch-all before the last segment
declare none.
[`endpoint-matching.md`](../../docs/design/endpoint-matching.md) has the contract.

## What runs ahead of a handler

An object handed to `defineEventHandler`, `eventHandler`, `defineHandler` or
`defineValidatedHandler` names what h3 runs around the handler. What runs ahead of it is what the
running h3 version reads: `middleware` on `defineHandler` and `defineValidatedHandler`, which only
h3 2 has; `onRequest` on the others in a Nuxt app, which runs h3 1; and both in a Nitro project,
whose version is not known. The Symbol's `middleware` lists those functions, one or an array, in
the order they are written:

```ts
export default defineEventHandler({
  onRequest: [requireUser, requireRole("admin")],
  handler: listReports,
})
```

gives `["requireUser", "requireRole(\"admin\")"]`, and taking `requireUser` out is a logic change
of the route. A spread in the object may hold any key, so it is named in its place (`...guarded`).
Each function the object hands over by name, what runs ahead, `onBeforeResponse` (h3 1) and
`handler` alike, is a call of the Symbol, and so is a handler a definer is handed by name
(`defineCachedEventHandler(listInvoices, { maxAge: 60 })`), so what they do reaches the route as a
propagated effect. A definer handed another definer's result, as an argument or as the object's
`handler` (`defineCachedEventHandler(defineEventHandler({ onRequest, handler }))`), is read through
to it. A WebSocket handler's hooks are calls too, and `upgrade`, which may refuse the connection,
is named in `middleware`.

## Guards

`throw createError(…)` ends the request, and so does `return sendRedirect(…)` (or h3 2's
`return redirect(…)`), so an `if` around either is a `guard` rule, as `if (!user) throw …` is:
removing the check is a logic change of the route.

## Where the plugin reads

The plugin reads a file of a package whose recorded frameworks include `nuxt` (component detection
records it for `nuxt`, beside `vue` and `nitro`, which it implies) or `nitro` (for `nitropack` and
`nitro`). In a package recording none, it classifies a handler only with evidence: the export is
built by one of h3's or Nitro's definers, or the file imports `h3`, `nitro` or `nitropack`, since
`api/`, `routes/` and `middleware/` are common directory names elsewhere. A package recording
another framework the detector knows, such as Express, rules the plugin out.

Not read today:

- directories moved by `serverDir`, `srcDir`, `apiDir`, `routesDir` or `apiBaseURL`, and handlers
  registered in config (`handlers`, `devHandlers`, `routeRules`);
- `server/plugins`, `server/tasks`, Nuxt's app (`pages/`, `.vue` components, route middleware);
- the server middleware a route runs behind, on the route's own Symbol: it is in other files;
- a call through the auto-import of what `server/utils` exports (Nuxt's and Nitro 2's; Nitro 3
  has none), which is not resolved, so its effects reach a handler only where the handler imports
  it;
- what a wrapper of your own adds around the handler, beyond its name;
- Nitro 3's spelling of a route's path (`route-path` keeps Nitro 2's).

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
