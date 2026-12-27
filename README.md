<img src="docs/public/brand/mark.svg" alt="" width="72" height="72">

# Aburi

Aburi reads a pull request and tells you what the change did: which endpoints
are new, which methods now write to the database, which validation guard
disappeared.

It parses both revisions with tree-sitter, matches functions and methods across
them, and writes the answer as Markdown. Your CI can fail the build on any of it.

Documentation: **[aburi.dev](https://aburi.dev)**

## What the report looks like

````md
# Aburi diff: `main`..`HEAD`

**Summary**: +2 added · -1 removed · ~3 changed · 1 moved · 0 moved+changed

## ⚠ API changes

### `submitOrder` *(function)*
**File**: `src/app/orders/actions.ts:18`
**Callers**: 2 in 2 files
**Entry points**: `POST /api/orders`

```diff
- returns    Promise<Order>
+ returns    Promise<OrderWithReceipt>
+ throws     PaymentDeclined
```

## 🔧 Logic changes

### `POST` *(function)*
**File**: `src/app/api/orders/route.ts:9`
**Callers**: none resolved
**Entry points**: itself

```diff
- guard      session.user.role !== 'admin'  base L14
+ effect     db.write prisma.auditLog.create  L31 [effects-prisma]
```
````

That deleted guard is a single red line somewhere in a 2,000-line `git diff`.
Aburi gives it a heading.

## Why not `git diff`

Rename a file without touching its logic and Aburi reports `moved`, where
`git diff` reports a delete plus an add. Change only a body's layout, comments,
quotes or trailing commas and Aburi reports nothing. Empty bodies drop out
before the comparison, so they stay out of the summary. A name one of a
package's entry points gains or loses, by a re-export too, is listed under
**Package exports**. An interface or a data class that gained, lost or
rewrote a member is counted as changed, and its members are listed under
**Type changes**.

Aburi runs static analysis. No model, no sampling, so the same commit produces
the same report, and you can gate CI on any category it counts:
`--fail-on 'removed,changed:>20'`.

## Quick start

```bash
pnpm add -D @aburi/cli @aburi/lang-typescript @aburi/framework-next @aburi/framework-react

pnpm exec aburi init                # detect the project, write aburi.json
pnpm exec aburi scan                # analyse the workspace → .aburi/
pnpm exec aburi diff main..HEAD --fail-on 'removed,changed:>20'
```

With another package manager, install with `npm install -D …`, `yarn add -D …`,
or `bun add -D …`, and run the CLI as `npx aburi …`, `yarn aburi …`, or
`bunx aburi …`.

Exit code `3` means a gate tripped. The full walkthrough is in
[Getting started](https://aburi.dev/guide/getting-started).

### In GitHub Actions

```yaml
- uses: actions/checkout@v7
  with: { fetch-depth: 0 }
# The pnpm your package.json pins in `packageManager` or `devEngines.packageManager`; add
# `with: { version: 10 }` only if it pins neither.
- uses: pnpm/action-setup@v6
- uses: actions/setup-node@v7
  with: { node-version: 24, cache: pnpm }
- run: pnpm install --frozen-lockfile
- uses: aburi-dev/Aburi/packages/github-action@v0
  with:
    cli: workspace
    fail-on: "removed,dropped-toggled:to-dropped:>10"
```

The action posts the report as a pull request comment, and rewrites that same
comment on every push.

`@v0` moves to the newest `0.x` release, breaking input changes included. Pin the full
`@v<x.y.z>` — created by the release, never moved — to hold one;
[Pinning](packages/github-action/README.md#pinning) has the rest of the options, and why
the tag `changeset publish` writes is not one of them.

`cli: workspace` runs the `@aburi/cli` those install steps put in your `node_modules`, so your
lockfile pins it along with the plugins your `aburi.json` names. Set `cli: dlx` instead and the
action fetches the CLI itself; the plugins still load from your `node_modules`, so keep the
install step. Aburi runs itself the first way:
[`.github/workflows/aburi.yml`](.github/workflows/aburi.yml).

## Documentation

| | |
|---|---|
| [What is Aburi?](https://aburi.dev/guide/what-is-aburi) | The idea, in five minutes. |
| [Getting started](https://aburi.dev/guide/getting-started) | Install to first diff. |
| [Reading the report](https://aburi.dev/guide/reading-the-report) | What each section means. |
| [Supported stacks](https://aburi.dev/guide/supported-stacks) | Which plugins cover your framework. |
| [Configuration](https://aburi.dev/guide/configuration) | Every field of `aburi.json`. |
| [CI integration](https://aburi.dev/guide/ci-integration) | Gates and pull request comments. |
| [MCP server for AI coding agents](https://aburi.dev/guide/ai-agents) | The MCP server, for Claude Code and other agents. |
| [Editor integration](https://aburi.dev/guide/editors) | `aburi serve`, the language server for your editor. |
| [CLI reference](https://aburi.dev/reference/cli) | Every flag and exit code. |
| [Architecture](https://aburi.dev/extend/architecture) | How the pipeline fits together. |
| [Plugin development](https://aburi.dev/extend/plugin-development) | Add a language, framework, or library. |
| [Roadmap](https://aburi.dev/roadmap) | What works today, what is next. |

Design documents live in [`docs/design/`](docs/design/), the JSON Schemas in
[`schema/`](schema/). The site serves each schema at the `$id` it carries, so
`https://aburi.dev/schema/aburi.config.v1.json` is the same file your
editor resolves from the `$schema` line of an `aburi.json`.

## Contributing

You need Node.js 24+ and pnpm (`corepack enable pnpm`).

```bash
pnpm install
pnpm check       # lint + format
pnpm hygiene     # no citations of design docs, spec ids or issues in code
pnpm typecheck
pnpm test
pnpm build
```

Read [`CONTRIBUTING.md`](CONTRIBUTING.md) before you open a pull request. We
would love new language, framework, and effects plugins.

## License

Apache License 2.0. See [`LICENSE`](LICENSE).
