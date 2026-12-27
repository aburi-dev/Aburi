# Roadmap

Where Aburi stands today, and what comes next.

::: tip Status
The `v1` schemas are frozen. Every published package is implemented, unit
tested, and exercised end to end against a NestJS-shaped fixture project.
:::

## Working today

**Analysis.** TypeScript and JavaScript, the `<script>` blocks of Vue and
Svelte components among them, Python through
[`@aburi/lang-python`](./design/lang-python.md), Go through
[`@aburi/lang-go`](./design/lang-go.md), and Rust through
[`@aburi/lang-rust`](./design/lang-rust.md), parsed with tree-sitter WASM. Aburi
detects pnpm, npm, Yarn, and Bun workspaces and nx projects on its own, uv,
hatch, and poetry workspaces through the Python plugin, `go.work` and `go.mod`
modules through the Go plugin, and Cargo workspaces through the Rust plugin.
The Rust plugin writes the functional vocabulary: enums as algebraic data
types, `match` arms as rules, exhaustive matches, and `async` and `Future`
effect wrappers. Aburi recognises NestJS, Next.js (App
Router and Pages Router), Express, Fastify, Hono, Koa, React, React Router and Remix, SvelteKit, Nuxt and Nitro, Astro, the tRPC server,
Python's FastAPI, Flask and Django, Go's gin and Rust's axum as frameworks, and reads Prisma,
Drizzle, Kysely, Knex, TypeORM, Sequelize, Mongoose, SQL handed to a database driver, the MongoDB
driver, Supabase, the AWS SDK, Stripe, Socket.IO, mail, tRPC client calls, NestJS events, `fetch`,
got, ky and axios requests, BullMQ jobs, Kafka and AMQP messages, Redis commands, and the files,
processes and environment Node.js gives as effects. It leaves the calls into
pino, winston and OpenTelemetry, and on the loggers and spans they make, out of
the report.

**Dependencies.** Aburi resolves calls to the symbols they reach within a file,
an import, a component, or the workspace, and builds a symbol-level dependency
graph from them. It draws an edge between two components wherever a file of one
imports a module of the other, and from a `fetch`, axios or tRPC client request
to the NestJS, Express, Hono, Koa, Next.js or tRPC route that serves it, across components, and to the
FastAPI, Flask, Django, gin or axum route that does, across languages. The HTTP clients of Python, Go
and Rust are not read yet. It counts and buckets the calls it could not resolve, so you
can see what the graph is missing. Effects propagate along that graph, so a
controller that reaches `prisma.invoice.create` through a service carries the
`db.write` too.

**Diff.** All seven statuses (`added`, `removed`, `moved`, `changed`,
`moved+changed`, `dropped-toggled`, and `unknown` for a file one revision could
not read), a `--fail-on` gate, a `--filter` that narrows the report to chosen
statuses, a configurable threshold for pairing renamed symbols, and Slice View, which
clusters changed symbols along the call graph so a feature cutting through
controller, service, and repository reads as one section, headed by the route,
page, procedure or handler it holds or is reached from. `aburi diff main...HEAD`
compares a branch with its merge base with `main`, as a GitHub compare URL does.

**Output.** The JSON analysis, a workspace overview, per-component detail, the pull request diff, per-symbol explain views, and, with `--graph`, a [graph view](./design/graph-view.md) that opens from disk in a browser to browse the components, the call graph, the path from a route to the effects it reaches, and what a diff changed. `aburi vocab` lists the effect ids and extension kinds the configured plugins declare, and which plugin owns each. `aburi watch` keeps all of it current while you edit, rescanning on each change and, unless the cache is off, taking the files that did not change from the extraction cache.

**Terminal.** Coloured warnings and errors and a progress line on an interactive terminal,
honouring `NO_COLOR`, `FORCE_COLOR` and CI, with stdout left plain for pipes.

**Delivery.** `@aburi/cli` on npm, `@aburi/github-action` for pull request
comments and for annotations on the diff, as a check run or a review, `@aburi/mcp`, an MCP server through which an AI coding agent asks
what its edits did, what a component exposes, or what one symbol reaches, and
`aburi serve`, a language server that shows the same in an editor as the code is
written.

**Performance.** Measured monthly against nine public repositories at pinned
commits, from `zustand`'s 49 files to `cal-com`'s 5,003. In the [2026-11-01
sweep](https://github.com/aburi-dev/Aburi/blob/main/benchmarks/public-repos/results/2026-11-01.md),
the last before the worker pool, a 4-core runner scanned 1,062 files in 3.5 s and
5,003 in 15.2 s on one thread, with no scan passing 578 MiB peak — cost is roughly
linear in file count;
[`results/`](https://github.com/aburi-dev/Aburi/tree/main/benchmarks/public-repos/results)
holds every sweep. Three consecutive scans of an unchanged tree produce
byte-identical IR. `aburi diff` runs its two scans at once on a machine with two
or more CPUs: on four, a diff of the last 50 commits of `nest` (1,828 files) took
4.4 s where one scan of the head took 3.4 s, down from 6.9 s, when that landed in
[`@aburi/cli` 0.7.0](https://github.com/aburi-dev/Aburi/blob/main/packages/cli/CHANGELOG.md#070).
On one CPU it still runs them in turn. Each scan extracts its files on a [pool
of worker threads](./design/performance.md), one fewer than the processors by default and
none for a small workspace, and writes the same analysis and log as on one thread:
on four processors it took a scan of Aburi's own 878 files from 6.0 s to 3.9 s
when it landed in November 2026. `--concurrency 1` keeps every file on the main
thread.

## Not yet

| Limitation | Status |
|---|---|
| TypeScript, JavaScript, Python, Go and Rust only; Python, Go and Rust calls resolve by syntax alone, a language server configured or not, Rust macros are not expanded, of the frameworks of Go and Rust only gin and axum are read, and the libraries of none of the three are read as effects | More languages planned below |
| Call resolution is syntactic, but for the `this.` / `super.` calls a TypeScript language server answers — 15–36% of call sites resolve on public repositories | Opt-in [LSP enrichment](./design/lsp-enrichment.md) (`lsp.enabled` with `lsp.servers.ts`) resolves `this.` / `super.` calls. A receiver declared with a workspace interface resolves without a server where its implementers lead to one method; one whose type the source does not write does not yet |
| Vue and Svelte templates are not read: a handler bound only in markup is not a call, and an edit to markup alone shows no change | Their `<script>` blocks are read |
| No LLM integration | Deliberate. Aburi produces the facts, and interpreting them belongs to a separate tool, which the [MCP server](./guide/ai-agents.md) hands them to. |

## Next

- **LSP enrichment.** Use type resolution to sharpen effect inference and to
  resolve calls on interface-typed receivers whose type the source does not write. The number it has to beat is measured on the
  benchmark's public repositories: from 15.2% of call sites resolved on
  `trpc` to 35.9% on `zod` in the [sweep of December 2026](/benchmarks/#where-calls-go).
  Most of the rest has nothing in the workspace to resolve to: `external`, the
  calls into packages, globals and builtin methods, is the largest bucket
  everywhere. What a type could still turn into call edges is in the others:
  the method calls in `local-scope` on a parameter or a local whose type the
  source does not write, beside the callbacks counted there, and `dynamic` and
  `no-match`.

## Later

- **More languages.** A single analysis spanning every language in one
  monorepo. A plugin can already run a parser written in its own language as a
  [process of its own](./design/plugin-process.md), so Python can use a type
  checker rather than syntax alone, and can
  [detect its language's workspaces](./design/component-detect.md)
  and their public API.
- **More framework plugins.** Echo, actix-web, Solid, Angular, Apollo Server.
- **More effects plugins.** Django's ORM, SQLAlchemy, GORM, sqlx.

## Under consideration

Nothing here is committed.

- `aburi review`, feeding the diff to a model for automated review comments.

---

The [design documents](./design/overview.md) specify everything above, and the JSON
Schemas live in [`schema/`](https://github.com/aburi-dev/Aburi/blob/main/schema/).
