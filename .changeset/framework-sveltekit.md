---
"@aburi/framework-sveltekit": minor
"@aburi/core": minor
"@aburi/cli": minor
"@aburi/markdown-projection": minor
"@aburi/framework-trpc": patch
"@aburi/framework-express": patch
"@aburi/framework-nestjs": patch
---

New package `@aburi/framework-sveltekit` classifies the exports of a SvelteKit app's route modules under `src/routes` and of its hooks files, each as `framework:sveltekit:<role>`: a `+server` module's request handlers (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`, `HEAD`, `QUERY` and `fallback`), the `load` of `+page`, `+layout`, `+page.server` and `+layout.server`, a `+page.server` module's `actions` and each of its form actions (`actions.default`, `actions.create`, …), `entries`, the page options (`prerender`, `ssr`, `csr`, `trailingSlash`, `config`), and the hooks `handle`, `handleFetch`, `handleError`, `handleValidationError`, `init`, `reroute` and `transport`. `derivedBy` names each role's export and the `route-path:<path>` a route module serves, with groups dropped and `[x+..]`/`[u+..]` escapes decoded. A `handle` built with `sequence(...)` from `@sveltejs/kit/hooks` names the handles it runs as middleware, with a call to each, so their effects reach it and removing one is a logic change; an `if` around `error(...)` or `redirect(...)` from `@sveltejs/kit` is a guard. Every role but a page option counts as an entry point in the report.

Component detection now records `sveltekit` for `@sveltejs/kit`, apart from the `svelte` it implies, and `aburi init` writes `framework-sveltekit` for it. A component that declares its frameworks in `aburi.json` and lists only `svelte` for a SvelteKit app now rules the SvelteKit plugin out: list `sveltekit` too. `@aburi/core` exports four helpers for framework plugins: `parentNode` and `moduleRoot`, which walk up a syntax tree, `moduleExportNames`, which maps a module's local bindings to the names it exports them under, and `propertyKeyName`, which reads the name of an object property's key. The tRPC, Express and NestJS plugins use them in place of their own copies.
