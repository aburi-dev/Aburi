# @aburi/framework-sveltekit

SvelteKit framework plugin for `@aburi/core`. It classifies what SvelteKit's route modules and
hooks export into `framework:sveltekit:*` extKinds, keeps each route's URL path in the IR's
`derivedBy`, names the handles a `sequence()` composes, and makes an `if` around `error()` or
`redirect()` a guard. It reads the `.js` and `.ts` modules SvelteKit runs on the server and in
the browser; `.svelte` components are not read.

## Modules

The plugin reads the project at the file's nearest `package.json`; where the file's Component is
rooted below that directory, outside its `src/` (as in a workspace whose only `package.json` is at
the top), it reads the project at the Component's root:

| Module | Exports classified |
|---|---|
| `src/routes/**/+server.{js,ts}` | `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`, `HEAD`, `QUERY`, `fallback`; `entries`; `prerender`, `trailingSlash`, `config` |
| `src/routes/**/+page.{js,ts}` | `load`; `entries`; `prerender`, `ssr`, `csr`, `trailingSlash`, `config` |
| `src/routes/**/+page.server.{js,ts}` | `load`; `actions` and each action; `entries`; the page options |
| `src/routes/**/+layout.{js,ts}`, `+layout.server.{js,ts}` | `load`; the page options |
| `src/hooks.server.{js,ts}` (or `src/hooks.server/index.{js,ts}`) | `handle`, `handleFetch`, `handleError`, `handleValidationError` (SvelteKit 2), `init` |
| `src/hooks.client.{js,ts}` | `handleError`, `init` |
| `src/hooks.{js,ts}` | `reroute`, `transport` |

| `extKind` | What |
|---|---|
| `framework:sveltekit:endpoint` | a `+server` request handler; `derivedBy` names each method it is exported as (`framework:sveltekit:endpoint:GET`) |
| `framework:sveltekit:page-load`, `layout-load` | the universal `load` of `+page` and `+layout` |
| `framework:sveltekit:page-server-load`, `layout-server-load` | the server `load` of `+page.server` and `+layout.server` |
| `framework:sveltekit:actions` | the `actions` object; `derivedBy` names each action (`framework:sveltekit:action:default`) |
| `framework:sveltekit:action` | a function the `actions` object holds as a member, a method Symbol of its own (`actions.cancel`) |
| `framework:sveltekit:entries` | `entries`, which names a dynamic route's pages to prerender |
| `framework:sveltekit:page-option` | `prerender`, `ssr`, `csr`, `trailingSlash` or `config`; `derivedBy` names which |
| `framework:sveltekit:handle`, `handle-fetch`, `handle-error`, `init` | the hooks of those names |
| `framework:sveltekit:reroute`, `transport` | the universal hooks |

The export name is what counts, written by the `export` keyword or an export clause
(`export { remove as DELETE, remove as PATCH }` gives `remove` both methods). A function is a
`function` Symbol, or a `const` where the language plugin cannot see the value is one; `actions`,
`transport` and a page option are values. An export SvelteKit calls that is initialised with a
function by name (`export const DELETE = wipe`, `export const handle = authenticate`,
`export const load = data.loadPage`) calls it, so what that function does reaches the export.

## Route paths

A route module's `derivedBy` holds `route-path:<path>`: its directory under `src/routes`, a
group's directory (`(app)`) left out and an `[x+nn]` or `[u+nnnn]` escape read as the character
it stands for, with the parameters as SvelteKit writes them (`/blog/[slug]`, `/[[lang]]/about`,
`/files/[...path]`, `/fruit/[page=fruit]`). A layout's path is the directory it lays out. A `;`,
which separates `derivedBy` entries, is written `%3B` there and in an action's name.

A `+server` handler also declares the endpoint it serves for each method it is exported as,
`DELETE /api/orders/{id}` for `DELETE` in `src/routes/api/orders/[id]/+server.ts` and any method for
`fallback`, which the scan writes to its `routes`. A request the app sends is matched to it,
`fallback` only where the module exports no handler for the request's method, and a directory moved to another path is an API change of the handler in `aburi diff`. An optional
parameter gives two paths, with it and without, and a matcher is left out: `[page=fruit]` is
`{page}`. A segment holding a parameter beside text (`post-[id]`) and a rest parameter before the
last segment declare none. Pages, layouts and form actions declare none either, so `aburi diff`
reports a page's move as a move.
[`endpoint-matching.md`](../../docs/design/endpoint-matching.md) has the contract.

## Form actions

The `actions` object of `+page.server` is read member by member, followed through the module's
own bindings: `export const actions = acts` reads the object `acts` holds, and a spread of an
object the module declares (`...shared`) reads that object's members in its place. A member
written as a function (`default: async (event) => …`, `async cancel(event) { … }`) under a key
that spells an identifier is a method Symbol of its own (`actions.cancel`, `acts.save`,
`shared.ping`), `framework:sveltekit:action`, which carries its own effects and guards. A member
that hands over a function by reference (`publish`, `archive: orders.archive`, a spread of an
imported object, named `...shared`) is a call of the `actions` object, so what that function does
reaches `actions` as a propagated effect.

Two shapes leave the action without a Symbol of its own, its body read as part of `actions`, whose
effects and guards it then carries: a function under a key that spells no identifier
(`"move-to": async () => …`, `[name]: async () => …`), and a function handed to a wrapper
(`save: withAuth(async () => …)`).

## Hooks

`handle` initialised by `sequence(…)` from `@sveltejs/kit/hooks` names the handles it composes as
its `middleware`, in the order they run, and calls each, so a database read `authenticate` makes
reaches `handle` and taking it out of the sequence is a logic change. A `sequence(…)` nested in
one runs its handles in its place (`sequence(sequence(a, b), c)` names `a`, `b` and `c`), and a
spread is named `...rest` and called as `rest`.

## Wrappers

A `load`, a request handler, a form action or a hook that is wrapped in functions of the app's own
names them as its `middleware`, outermost first, each with what it is handed and `…` for the
function itself: `export const load = withUser(async () => { … }, { role: "admin" })` gives
`withUser(…, { role: "admin" })`. `actions` names each action's after the action
(`save:withUser(…, { role: "admin" })`), behind the call that makes the object where one does
(`guardActions({ save }, { role: "admin" })`). Dropping one, or handing it other options, is a logic
change.
An export or an action written as a name is read as what the module binds the name to, and a function
a wrapper is handed by name (`withUser(publish)`) is called by the Symbol, so its effects reach it.

## Guards

`error()` and `redirect()` from `@sveltejs/kit` throw on every call (from SvelteKit 2 on), as does
`invalid()` (from 2.47.3), so the manifest declares them under `provides.exitCalls`, and an `if` whose consequence calls one is a
`guard` rule, as `if (!user) throw …` is. Removing the check is a logic change of the `load`,
action or handler it was in.

## Where the plugin reads

The plugin reads a file of a package whose recorded frameworks include `sveltekit` (component
detection records it for `@sveltejs/kit`, beside `svelte` for `svelte`), or of one recording none.

In SvelteKit 2, `$lib` imports resolve through the `paths` `svelte-kit sync` writes to
`.svelte-kit/tsconfig.json`, which the app's `tsconfig.json` extends; the default template runs it
on install. Without that file, `$lib` reads as an outside package, so a call through it stays
unresolved.

Not read today:

- a routes or hooks directory moved by the `files` option;
- remote functions (`*.remote.js`), `.svelte` components and their `<script>` blocks, and param
  matchers;
- the hooks a route runs behind, on the route's own Symbols: `handle` is in another file;
- SvelteKit 3's `#lib` imports, which resolve through the `imports` field of `package.json`: the
  language plugin does not read it, so a call through `#lib` stays unresolved and its effects do
  not reach the caller;
- a hook or a route export the module re-exports (`export { handle } from "./lib/auth"`, or an
  import exported again), which declares no Symbol to classify.

## Install

```bash
pnpm add -D @aburi/framework-sveltekit
```

## Usage

```ts
import { svelteKitFrameworkPlugin } from "@aburi/framework-sveltekit"
```

`aburi init` writes `"framework-sveltekit"` into `aburi.json` under `frameworks` for a package that
depends on `@sveltejs/kit`, and the framework id `sveltekit` inside `components[].frameworks`.

## See also

- [`docs/design/lang-plugin.md`](../../docs/design/lang-plugin.md) — the framework `classifySymbol` contract this plugin implements.
- [`docs/design/extension-vocab.md`](../../docs/design/extension-vocab.md) — how framework `extKind` namespaces plug into the shared vocab.
