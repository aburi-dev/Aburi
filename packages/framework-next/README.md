# @aburi/framework-next

Next.js framework plugin for `@aburi/core`. Recognises the App Router special
files and the Pages Router's pages, API routes and data functions by path
convention and classifies them into `framework:next:*` extKinds so downstream
tooling can group them (e.g. surface every `page` as a boundary in the
workspace projection).

Recognised files under the App Router directory: `app/` or `src/app/` directly in the
Next.js project. The project is the directory of the nearest `package.json` at or above the
file, where that lies at or below the root of the file's Component (the workspace root for a
file no Component holds), so an app in a directory of its own that no workspace lists, or below
a Component root holding several apps, is found by its manifest. A Component rooted at the App
Router directory itself (`apps/web/app`) or inside it (`apps/shop/src/app/checkout`) is routed
from the project that directory belongs to. Under no `package.json`, the project is the
Component's root, or the directory above a `src/app` the root lies in. An `app` anywhere else
(`lib/app/`, a package itself named `app` in `apps/app/`, or packages kept under a top-level
`app/`) is no App Router. Where a project has both, `src/app/` is routed as well as `app/`,
though Next.js reads only `app/`. A private folder (`_components`) opts itself and every folder
under it out of routing, as Next.js does, while `%5F` stands for a routed `_`.

| File | `extKind` |
|---|---|
| `page.{ts,tsx,js,jsx}` | `framework:next:page` |
| `layout.{ts,tsx,js,jsx}` | `framework:next:layout` |
| `template.{ts,tsx,js,jsx}` | `framework:next:template` |
| `loading.{ts,tsx,js,jsx}` | `framework:next:loading` |
| `error.{ts,tsx,js,jsx}` | `framework:next:error` |
| `not-found.{ts,tsx,js,jsx}` | `framework:next:not-found` |
| `route.{ts,tsx,js,jsx}` | `framework:next:route` |

A component role (`page` through `not-found`) is the file's default export, written
`export default function Page()`, `export default Page` or `export { Page as default }`.
A default export written as a call handed a function (`export default withAuth(function Page() { … })`)
is one too, and so is a default-exported `const` initialised by such a call
(`const Page = withAuth(() => { … })` with `export default Page`). A `const` whose call is
handed no function (`const Page = withAuth(Inner)`) gets no role.

A route is what `route.{ts,tsx,js,jsx}` exports under an HTTP verb name (`GET`, `POST`, `PUT`,
`DELETE`, `PATCH`, `OPTIONS`, `HEAD`). Next.js dispatches to the module's exports by name, so
the plugin reads the export, not the declaration's name:

| Written | Routes |
|---|---|
| `export async function GET() {}` | `GET` |
| `export const GET = async () => …` | `GET` |
| `export const { GET, POST } = handlers` (Auth.js) | `GET`, `POST` |
| `export const GET = auth(async (req) => …)` | `GET` |
| `async function POST() {}` with `export { POST }` | `POST` |
| `const handler = NextAuth(options)` with `export { handler as GET, handler as POST }` | `GET` and `POST`, both on the one Symbol `handler` |
| `function OPTIONS() {}`, not exported | none |
| `function GET() {}` with `export type { GET }` | none: a type-only export is erased at runtime |
| `export { GET, POST } from "@/auth"` (Auth.js v5 beta) | none: a re-export declares nothing in the route file, so there is no Symbol to classify |
| `function GET() {}` with CommonJS `module.exports = { GET }` | none: only ESM exports are read |

A declaration exported only as `default`, or from inside a namespace, is not a route either.
The handler is a `function` Symbol where the language plugin can see its value is a function,
and a `const` where it cannot (a destructuring, a call's result). Both get the one extKind
`framework:next:route`, so a consumer filtering on it sees every route; its manifest
`baseKind` is `function`, what Next.js calls, and the Symbol's `kind` stays the language
plugin's reading. Export clauses are read by `@aburi/lang-typescript`, which records the name
each clause exports a declaration under.

The names a declaration is exported under are an input of its `api` fingerprint, so a
clause-exported handler gaining or losing a verb (`export { handler as GET }` becoming
`export { handler as GET, handler as DELETE }`) is an API change in `aburi diff`, reported with
the export names it gained and lost. A handler exported by its keyword is named by its verb, so
changing the verb reports it as removed and added.

Every role, `route` included, accepts `.ts`, `.tsx`, `.js` and `.jsx`, the extensions Next.js
matches App Router files against by default: an Open Graph image handler renders JSX, so it is
written as `app/api/og/route.tsx`. List `framework-next` ahead of `framework-react`, as `aburi
init` does: the first framework plugin to classify a symbol wins, and framework-react files a
page's default-exported component (`export default function Page() { return <main /> }`) as a
component.

The middleware Next.js runs ahead of matched requests is `framework:next:middleware`: the
`middleware` export, or the default export, of `middleware.{ts,tsx,js,jsx}`, and the `proxy`
export, or the default export, of `proxy.{ts,tsx,js,jsx}` (the name from Next.js 16 on), each
directly in the project or in its `src/`, and a `const` where the value is a call's result
(`export const middleware = auth(…)`). Those names are common outside Next.js, so the file
must also be one of a package that depends on `next`, as the frameworks recorded for it say,
or import `next` or a `next/*` module (`NextResponse` from `next/server`). Its `config` export
is not classified. `export { auth as middleware } from "@/auth"`, as Auth.js v5 suggests,
gets no role: a re-export declares nothing in the file, so there is no Symbol to classify, as
for the route table's `export { GET, POST } from "@/auth"`.

Not classified today (documented for completeness): `default`, `global-error`,
`instrumentation`, and the metadata files (`sitemap`, `icon`, `opengraph-image`, …). Adding
them is a table extension inside `app-router.ts`.

The calls that never return are guards. `redirect`, `permanentRedirect`, `notFound`, `forbidden`
and `unauthorized` from `next/navigation` throw on every call (`forbidden` and `unauthorized`
answer 403 and 401 only under `experimental.authInterrupts`, and throw a plain error without it),
so the manifest declares them under `provides.exitCalls`, and an `if` whose consequence calls one
is recorded as a `guard` rule, as `if (!session) throw …` is:

```tsx
import { notFound, redirect } from "next/navigation"

export default async function AdminPage({ params }: { params: { id: string } }) {
  const session = await auth()
  if (!session?.user.isAdmin) redirect("/login") // guard
  const report = await loadReport(params.id)
  if (!report) notFound() // guard
  return <Dashboard user={session.user} report={report} />
}
```

Removing either check is then a logic change in `aburi diff`. The call is read through its import
(an alias, `import * as nav` or `import nav = require("next/navigation")` included), so a local
function named `redirect` is not one.

Client / server discrimination folds into `derivedBy`: a `"use client"` or `"use server"` directive
at the top of an App Router file adds `framework:next:client-component` or
`framework:next:server-action` to the Symbols classified above.

A server action is `framework:next:server-action`: what a module whose first statement is
`"use server"` exports, at any path (`app/orders/actions.ts`, `src/actions/posts.ts`,
`lib/actions.ts`), since the client can call each export. That is an exported async function
(`export async function`, `export const f = async () => …`, a clause or default export), or a
`const` initialised by a call handed a function, as `actionClient.action(async () => …)` is.
An action declared inside a component with a function-level `"use server"` stays part of that
component.

The plugin reads a file only where the frameworks recorded for it include `nextjs`, or none are
recorded: those of the file's nearest `package.json` below its Component's root, else the
Component's `frameworks`. So a `"use server"` module in a package with no Next.js dependency is
left alone.

A route handler declares, for each verb it is exported as, the path its `app/` directories
spell, served from the root, which the scan writes to its `routes` and matches requests to: route groups `(name)` and
slots `@name` add no segment, `[id]` is `{id}`, `[...slug]`, which takes one segment at least, is
`{slug}/{...}`, and `[[...slug]]` is `{slug...}`. A
handler below an intercepting route declares none. A handler whose directory moved to another path is an API
change in `aburi diff`, its code untouched; a page declares no route, so its move is a move. [`endpoint-matching.md`](../../docs/design/endpoint-matching.md) has the contract.

## Pages Router

Every file Next.js reads by its extension (`.ts`, `.tsx`, `.js`, `.jsx`) under `pages/` or
`src/pages/` directly in the project is routed, so its place says what it is. The project is found
as for the App Router, and a project that routes through both `app/` and `pages/` is read in both,
as Next.js serves both. Where a project has both `pages/` and `src/pages/`, both are read, though
Next.js reads only `pages/`, as for `app/` and `src/app/`. A `pages/` directory is common outside
Next.js (a Vite app's `src/pages/`), so a file there is read only where the frameworks recorded for
its package include `nextjs`, or where it imports `next` or a `next/*` module, as for middleware.

| File | Symbol | `extKind` |
|---|---|---|
| `pages/**`, outside `pages/api.*` and `pages/api/` | the default export | `framework:next:page` |
| `pages/api.*`, `pages/api/**` | the default export | `framework:next:api-route` |
| a page, `404` or `500` | `getServerSideProps`, `getStaticProps`, `getStaticPaths`, by the name it is exported under | `framework:next:data` |
| any of them but an API route | the `static getInitialProps()` of a class, and a function's `Page.getInitialProps = async (ctx) => …` | `framework:next:data` |
| a page or an API route | `export const config` | `framework:next:config` |
| `pages/_app` | the default export | `framework:next:app` |
| `pages/_document` | the default export | `framework:next:document` |
| `pages/_error`, `pages/500` | the default export | `framework:next:error` |
| `pages/404` | the default export | `framework:next:not-found` |

Next.js renders whatever a file under `pages/` other than an API route exports as default, so the
default export there is read whatever it is: a function, a class component (`export default class
MyDocument extends Document`), or a call's result, as `export default withRouter(Page)` and
`export default appWithTranslation(MyApp)` are, where an App Router file's call must be handed a
function. The function such a call is handed by name gets no role of its own. An API route's default
export is a function or a call's result, as `export default NextAuth(options)` in
`pages/api/auth/[...nextauth].ts` is. `_app`, `_document` and `_error` are Next.js's own only
directly in `pages/`; a `pages/blog/_app.tsx` is the page at `/blog/_app`, as Next.js serves it,
and so is a `pages/_offline.tsx` at `/_offline`. Next.js calls `getServerSideProps`,
`getStaticProps` and `getStaticPaths` on a page alone, so those names are left alone in `_app`,
`_document` and `_error`. Each classification adds `framework:next:pages-router` to `derivedBy` beside
its role, so a page or an error page can be told from the App Router's, and a data function names
itself: `framework:next:data:getServerSideProps`.

An API route answers every HTTP method, so it declares a root scope and `*` at the path its
directories and its name spell, `[id]` as `{id}`, `[...slug]` as `{slug}/{...}`, `[[...slug]]` as
`{slug...}`, and `index` as nothing: `pages/api/invoices/[id].ts` serves `* /api/invoices/{id}`, which a
`fetch("/api/invoices/1", { method: "DELETE" })` elsewhere in the workspace reaches, and
`pages/api.ts` serves `* /api`.

`pageExtensions` in `next.config.js` is not read, so a project that renames its pages
(`index.page.tsx`) is read with every file under `pages/` outside `pages/api/` as a page, as Next.js
would read it without the option.

## Wrappers

Next.js finds a function by the file and the name it is exported from, so an app guards one by
wrapping it: `export const POST = withAuth(async (req) => { … }, { role: "admin" })`. Every Symbol
this plugin classifies, in either router, names the functions it is wrapped in as its `middleware`,
outermost first, each with what it is handed and `…` for the function itself
(`withAuth(…, { role: "admin" })`). Dropping `withAuth`, or handing it `{ role: "user" }`, is a logic
change of the handler in `aburi diff`, reported on `middleware` lines. An export written as a name
(`export const GET = guarded`) is read as what the module binds the name to, one taken out of what a
call makes (`export const { GET, POST } = createHandlers({ role: "admin" })`) is named as the call's
member (`createHandlers({ role: "admin" }).GET`), and a function a wrapper is handed by name
(`withAuth(listUsers)`) is called by the Symbol, so its effects reach the route.

## Install

```bash
pnpm add -D @aburi/framework-next
```

## Usage

```ts
import { nextFrameworkPlugin } from "@aburi/framework-next"
```

`aburi init` writes `"framework-next"` into `aburi.json` under `frameworks`,
which is the plugin manifest name the loader resolves (to `@aburi/framework-next`
via the bare-name prefix — see
[`docs/extend/plugin-development.md`](../../docs/extend/plugin-development.md)). The short
framework id `"nextjs"` that component autodetect uses stays inside
`components[].frameworks`; the two fields carry different vocabularies and no
hand-editing is needed.

## See also

- [`docs/design/lang-plugin.md`](../../docs/design/lang-plugin.md) — the framework `classifySymbol` contract this plugin implements.
- [`docs/design/extension-vocab.md`](../../docs/design/extension-vocab.md) — how framework `extKind` namespaces (`framework:next:*`) plug into the shared vocab.
