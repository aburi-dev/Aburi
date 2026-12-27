# @aburi/framework-react-router

React Router framework plugin for `@aburi/core`, for React Router's framework mode (v7) and for
Remix (v2), which it grew out of. It classifies what a route module exports into
`framework:react-router:*` extKinds, keeps the URL path of the route in the IR's `derivedBy`,
declares what its `loader` and `action` serve there, so a request for it finds them, and names the
middleware a route's data functions run behind, so their effects reach them. It reads the route
config too, so a change to it is a change in the report.

## Route modules

The plugin reads the app directory, `app/` in the project. The project is the directory of the
file's nearest `package.json`; where the file's Component is rooted below that directory, outside
its `app/` (as in a workspace whose only `package.json` is at the top), it is the Component's root.
A module there is a route module where one of these says so, in this order:

| Evidence | `derivedBy` | `confidence` |
|---|---|---|
| it is the root module, `app/root.{js,jsx,ts,tsx,mjs,mts}` | `framework:react-router:root` | high |
| the route config, `app/routes.{js,jsx,ts,tsx,mjs,mts}` (the first React Router finds), names it | `framework:react-router:route-config` | high |
| it is a file route of a directory the route config hands `flatRoutes()`, or of `app/routes/` where a Remix app has no route config | `framework:react-router:file-routes` | high; medium where the config computes `ignoredRouteFiles` |
| it imports the types React Router generates for it, `./+types/<module>` | `framework:react-router:route-types` | high |
| it exports a data function or middleware, and the route config holds what the plugin cannot read | `framework:react-router:route-exports` | low |

The route config is read as React Router evaluates it, from the default export (`export default`
or `export { routes as default }`), following the bindings the file declares wherever it names
one, a route entry, a path, an options object or a shorthand property (`{ path, file }`):

- `route(path, file, options?, children?)`, `index(file, options?)`, `layout(file, options?, children?)`
  and `...prefix(path, routes)` from `@react-router/dev/routes` (or Remix's
  `@remix-run/route-config`), imported by name, under another name, or through a namespace;
- route objects (`{ path, file, index, children }`);
- `...(await flatRoutes({ rootDirectory, ignoredRouteFiles }))` from `@react-router/fs-routes`
  (or `@remix-run/fs-routes`), and `flatRoutes()` as the whole config, under a `prefix()` or as a
  route's children too, which puts its routes under that path.

What the plugin cannot read is unknown, never absent: a spread or entry it cannot follow, a path
or prefix the config computes (the module is named with no `route-path`), a key a spread in a
route object may write, a binding that refers to itself, and text the parser skipped in a config
with a syntax error. Where the config holds any of them, a module it does not name may still be a
route, so one that exports a data function or middleware is taken at low confidence, its
middleware read as for any route: editing the config into a shape the plugin cannot read does not
read as the guards of an untouched loader removed.

React Router requires a route config, so an app that records `react-router` and has none, or whose
config the scan does not read (one `ignore` leaves out, or over the size limit), names no route
by the file conventions; a Remix app, one that records `remix` or imports a `@remix-run/` module,
reads `app/routes/` by them.

File routes follow the flat routes convention: `_index`, `$param`, `($optional)`, `$` for a splat,
`[escaped]` text, a pathless `_layout` prefix, a `parent_` suffix that leaves its layout, and a
folder holding `route.*` or `index.*` (`route` where it holds both). `ignoredRouteFiles` is
matched with minimatch against the path under the app directory, as `@react-router/fs-routes`
matches it, and dot files are always left out.

The route config, and beside a folder's `index.*` its `route.*`, are read through the core as
companion files: an edit to one, or adding one, extracts again the modules whose classification
read it, and the extraction cache keeps every other file.

## Exports

| Export | `extKind` |
|---|---|
| `loader` | `framework:react-router:loader` |
| `action` | `framework:react-router:action` |
| `clientLoader` | `framework:react-router:client-loader` |
| `clientAction` | `framework:react-router:client-action` |
| `middleware` (`unstable_middleware` before React Router 7.9) | `framework:react-router:middleware` |
| `clientMiddleware` (`unstable_clientMiddleware` before 7.9) | `framework:react-router:client-middleware` |
| `default` | `framework:react-router:component` |
| `Layout`, of the root module alone | `framework:react-router:layout` |
| `ErrorBoundary` | `framework:react-router:error-boundary` |
| `HydrateFallback` | `framework:react-router:hydrate-fallback` |
| `meta` | `framework:react-router:meta` |
| `links` | `framework:react-router:links` |
| `headers` | `framework:react-router:headers` |
| `shouldRevalidate` | `framework:react-router:should-revalidate` |

The export name is what counts, written by the `export` keyword, an export clause
(`export { Page as default }`) or `export default`. A component (`default`, `Layout`,
`ErrorBoundary`, `HydrateFallback`) is a function, or a `const` initialised by a call handed a
function (`export default withAuth(function Page() { … })`); a middleware export is a `const`;
the other exports are a function or a `const`. A Symbol exported under several names takes the
extKind of the first in the table, and `derivedBy` lists each.

Beside the evidence, `derivedBy` holds `route-path:<path>` for each path the module is routed at
(`/concerts/:city`, `/` for an index route at the top), `index-route` where one of its routes is an
index route, and `pathless-route` where one is a layout with no path. A module the route config
names at two places has both paths.

## Routes

A `loader` serves `GET` at each path its module is routed at, and an `action` serves `POST`, `PUT`,
`PATCH` and `DELETE`: `loader` of the module at `shop/orders/:id` has `GET /shop/orders/{id}` in the
IR's `routes`, and `fetch("/shop/orders/42", { method: "POST" })` gets an edge to the `action`. An
optional segment is two paths, and a splat any number of segments. The root module and a pathless
layout serve no path of their own, and a path the config computes is not known, so the functions
there have no `routes`; `clientLoader` and `clientAction` run in the browser and answer no request.

The route config is a Symbol of its own, `framework:react-router:routes`: its default export, or the
`const` it exports by name. Its `middleware` lists what it routes, sorted, since React Router ranks
routes by their paths and not by their place in the config:

```text
"flatRoutes /" routes except "**/*.test.tsx"
"index /" home
"route /orders/:id" shell order
"routes /admin" adminRoutes
```

An entry names the path and then the modules a request to it goes through, the outermost layout
first, each by its path under `app/` without its extension. A directory of file routes is named with
the globs it leaves out, and an entry the plugin cannot read by the name it is written with, under
`routes`. So a route moved to another URL, taken out, or put under another layout is a logic change
of `app/routes.ts` in `aburi diff`:

```diff
- middleware "route /orders/:id" order
+ middleware "route /admin/orders/:id" order
```

## Middleware

`loader` and `action` run behind the module's `middleware` export, and `clientLoader` and
`clientAction` behind its `clientMiddleware` export. For each, the plugin writes the names in the
exported array to the Symbol's `middleware`, in order (`[requireUser, rateLimit({ max: 5 })]` gives
`requireUser` and `rateLimit({ max: 5 })`), and a call to each named function, so the effects of
`requireUser` reach the loader it guards. Removing one from the array is a logic change of the
loader and the action in `aburi diff`, reported as `- middleware requireUser`.

The export is followed through the module's own bindings (`const guards = [requireUser]` then
`export const middleware = guards`, or `export { middleware }`). An array it cannot follow, one
imported or a call's result, is one entry, its name behind `...` (`...guards`), with a call to it.
An inline function in the array is no name: its body is the array binding's, so removing a guard
inside it is a logic change of `middleware`, and the data functions call that binding, which
carries the body's effects to them.

An export that is wrapped in functions of the app's own names those as well, after the module's
middleware, outermost first and `…` for the function itself: `export const loader =
withUser(async () => { … }, { role: "admin" })` adds `withUser(…, { role: "admin" })`, so another
role is a logic change of the loader. An export written as a name (`export const action = guarded`) is
read as what the module binds the name to, and a function a wrapper is handed by name
(`withUser(save)`) is called by the Symbol, so its effects reach it.

## Where the plugin reads

A route module's file name is common outside React Router, so the plugin reads a file only of a
package whose recorded frameworks include `react-router` or `remix` (component detection records
them for `@react-router/dev` and `@remix-run/dev`), or one that imports `react-router`, a
`@react-router/*` or `@remix-run/*` module, or its own `./+types/` types.

List `framework-react-router` ahead of `framework-react`, as `aburi init` does: the first
framework plugin to classify a Symbol wins, and framework-react files a route's component as a
plain component.

Not read today:

- an app directory other than `app/` (`appDirectory` in `react-router.config.ts`, or the Remix
  Vite plugin's option), and the `routes` option of the Remix Vite plugin;
- the middleware a parent route exports, the root module's included, which runs ahead of the
  module's own;
- a route config entry whose file is computed (a `relative()` helper's result, an imported route
  array); a module such an entry names falls back to the `./+types/` evidence, or to its exports,
  with no path;
- a route module outside the app directory.

A file route's path is its file's name, so one that serves another URL is a module that moved: its
`loader` and `action` are reported with the route each served before and after, as an API change.

## Install

```bash
pnpm add -D @aburi/framework-react-router
```

## Usage

```ts
import { reactRouterFrameworkPlugin } from "@aburi/framework-react-router"
```

`aburi init` writes `"framework-react-router"` into `aburi.json` under `frameworks` for a package
that depends on `@react-router/dev` or `@remix-run/dev`, and the framework ids `react-router` or
`remix` inside `components[].frameworks`.

## See also

- [`docs/design/lang-plugin.md`](../../docs/design/lang-plugin.md) — the framework `classifySymbol` and `companionFiles` contracts this plugin implements.
- [`docs/design/extension-vocab.md`](../../docs/design/extension-vocab.md) — how framework `extKind` namespaces plug into the shared vocab.
