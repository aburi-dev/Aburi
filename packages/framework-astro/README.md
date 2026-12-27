# @aburi/framework-astro

Astro framework plugin for `@aburi/core`. It classifies what an Astro site runs on its
server into `framework:astro:*` extKinds: the endpoints under `src/pages`, the
middleware `src/middleware` exports and the actions `src/actions` holds. It names what
`sequence()` composes, declares the path each endpoint and each action is served at, so
a request in the workspace is matched to it, and keeps the path as Astro writes it in
the IR's `derivedBy`. It reads `.js` and `.ts` modules; `.astro` files are not read.

## Modules

The plugin reads the project at the file's nearest `package.json`; where the file's
Component is rooted below that directory, outside its `src/`, it reads the project at the
Component's root:

| Module | Exports classified |
|---|---|
| `src/pages/**/*.{js,ts}` | `GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`, `QUERY`, `ALL`; `getStaticPaths`; `prerender` |
| `src/middleware.{js,ts}`, or `src/middleware/index.{js,ts}` | `onRequest` |
| `src/actions.{js,ts}`, or `src/actions/index.{js,ts}` | `server` |

A file or a directory whose name opens with `_` is no page, nor is a hidden one but
`.well-known`, as Astro has it.

| `extKind` | What |
|---|---|
| `framework:astro:endpoint` | an endpoint's handler; `derivedBy` names each method it is exported as (`framework:astro:endpoint:GET`) |
| `framework:astro:static-paths` | `getStaticPaths`, which names the pages a dynamic path is prerendered at |
| `framework:astro:page-option` | `prerender` |
| `framework:astro:middleware` | the site's `onRequest` |
| `framework:astro:middleware-definition` | in any module, a function `defineMiddleware` or `sequence` makes, one typed `MiddlewareHandler`, or one whose parameters are typed `APIContext` and `MiddlewareNext` |
| `framework:astro:actions` | the `server` object of `src/actions`, or in any module an object that holds what `defineAction` makes; `derivedBy` names each action (`framework:astro:action:user.create`) |
| `framework:astro:action` | a const `defineAction` makes, on its own or handed to a function of the app's own (`withUser(defineAction(…))`) |

The export name is what counts, written by the `export` keyword, an export clause
(`export { remove as DELETE }`) or a destructured const
(`export const { GET, POST } = createHandlers()`). An export initialised with a function
by name (`export const DELETE = wipe`) calls it, so what that function does reaches the
export.

## Routes

An endpoint declares the path it serves for each method it is exported as:
`DELETE /api/items/{id}` for `DELETE` in `src/pages/api/items/[id].ts`,
`GET /feed.xml` for `GET` in `src/pages/feed.xml.ts`, and any method for `ALL`, which a
request is matched to only where the module exports no handler for its method.
`[...path]` at the end is the rest of the path. A parameter beside text (`[id].json.ts`)
and a rest parameter before the last segment declare none. `derivedBy` holds
`route-path:/api/items/[id]` for each.

`server` declares each action it holds at the path Astro serves it at,
`POST /_actions/user.create` for `server = { user: { create: defineAction(…) } }`,
through the objects of the module it names or spreads. A const that holds the action
lists the route, or the function its `handler` names; one written in place is listed by
`server`. A call of `actions.user.create(…)` in a component is not matched to it.

## Middleware

`onRequest` made by `sequence(…)` from `astro:middleware` names what it composes as its
`middleware`, in the order it runs, a `sequence` nested in one included, and calls each,
so a database read `authenticate` makes reaches `onRequest`, and taking it out of the
sequence is a logic change.

An endpoint, an `onRequest`, a `defineAction` and its `handler` that are wrapped in functions
of the app's own name them too, outermost first, each with what it is handed and `…` for
the function itself: `export const GET = withUser(async () => { … }, { role: "admin" })`
gives `withUser(…, { role: "admin" })`. An object of actions names each action's after
the action (`post.like:withUser(…)`).

## Where the plugin reads

The plugin reads a file of a package whose recorded frameworks include `astro`, or of
one recording none.

Not read today:

- `.astro` pages and components, their frontmatter included;
- the middleware on an endpoint's own Symbol: `onRequest` is in another file, and guards
  every page;
- the route of an action, or of an object of them, that another module declares: it is
  named in `derivedBy` and called by `server`, so its effects reach `server`;
- a handler the module re-exports (`export { GET } from "./lib/feed"`), which declares no
  Symbol to classify;
- a `srcDir` or a `base` the Astro config sets, the routes an integration adds with
  `injectRoute`, and `src/fetch.ts`.

## Install

```bash
pnpm add -D @aburi/framework-astro
```

## Usage

```ts
import { astroFrameworkPlugin } from "@aburi/framework-astro"
```

The plugin's `provides.frameworks: ["astro"]` matches the framework component detection
records for a package that depends on `astro`, and `aburi init` proposes it there, beside
`@aburi/effects-fetch` for the requests an endpoint sends.

## See also

- [`docs/design/lang-plugin.md`](../../docs/design/lang-plugin.md): the framework `classifySymbol` contract this plugin implements.
- [`docs/design/endpoint-matching.md`](../../docs/design/endpoint-matching.md): how the routes it declares are matched to requests.
