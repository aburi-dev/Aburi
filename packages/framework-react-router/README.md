# @aburi/framework-react-router

React Router framework plugin for `@aburi/core`, for React Router's framework mode (v7) and for
Remix (v2), which it grew out of. It classifies what a route module exports into
`framework:react-router:*` extKinds, keeps the URL path of the route in the IR's `derivedBy`,
and names the middleware a route's data functions run behind, so their effects reach them.

## Route modules

The plugin reads the app directory, `app/` in the project: the directory of the file's nearest
`package.json` at or below its Component's root, else the Component's root. A module there is a
route module where one of these says so, in this order:

| Evidence | `derivedBy` |
|---|---|
| it is the root module, `app/root.{js,jsx,ts,tsx,mjs,mts}` | `framework:react-router:root` |
| the route config, `app/routes.{js,jsx,ts,tsx,mjs,mts}` (the first React Router finds), names it | `framework:react-router:route-config` |
| it is a file route of a directory the route config hands `flatRoutes()`, or of `app/routes/` where there is no route config, as in a Remix app | `framework:react-router:file-routes` |
| it imports the types React Router generates for it, `./+types/<module>` | `framework:react-router:route-types` |

The route config is read as React Router evaluates it, from the default export, an array written
in the file or a binding the file declares:

- `route(path, file, options?, children?)`, `index(file, options?)`, `layout(file, options?, children?)`
  and `...prefix(path, routes)` from `@react-router/dev/routes` (or Remix's
  `@remix-run/route-config`), imported by name, under another name, or through a namespace;
- route objects (`{ path, file, index, children }`);
- `...(await flatRoutes({ rootDirectory, ignoredRouteFiles }))` from `@react-router/fs-routes`
  (or `@remix-run/fs-routes`), and `flatRoutes()` as the whole config.

File routes follow the flat routes convention: `_index`, `$param`, `($optional)`, `$` for a splat,
`[escaped]` text, a pathless `_layout` prefix, a `parent_` suffix that leaves its layout, and a
folder holding `route.*` or `index.*`; `ignoredRouteFiles` and dot files are left out.

The route config is read through the core as a companion file: an edit to it, or adding one,
extracts again the modules whose classification read it, and the extraction cache keeps every
other file.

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

## Middleware

`loader` and `action` run behind the module's `middleware` export, and `clientLoader` and
`clientAction` behind its `clientMiddleware` export. For each, the plugin writes the names in the
exported array to the Symbol's `middleware`, in order (`[requireUser, rateLimit(…)]` gives
`requireUser` and `rateLimit(…)`), and a call to each named function, so the effects of
`requireUser` reach the loader it guards. Removing one from the array is a logic change of the
loader and the action in `aburi diff`, reported as `- middleware requireUser`.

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
  array); a module such an entry names falls back to the `./+types/` evidence, with no path;
- a route module outside the app directory.

A route's path changing shows in `derivedBy` of the next scan, not as a change in `aburi diff`.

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
