---
description: "Install the Aburi CLI and plugins, write aburi.json with aburi init, and run your first semantic diff."
---

# Getting started

Five minutes from install to your first semantic diff. You need Node.js 24 or
newer and a git repository.

## 1. Install

Install the CLI and a language plugin, then add framework and effects plugins
for whatever your project uses. [Supported stacks](./supported-stacks.md)
lists them all.

::: code-group

```bash [pnpm]
pnpm add -D @aburi/cli @aburi/lang-typescript @aburi/framework-next @aburi/framework-react
```

```bash [npm]
npm install -D @aburi/cli @aburi/lang-typescript @aburi/framework-next @aburi/framework-react
```

```bash [yarn]
yarn add -D @aburi/cli @aburi/lang-typescript @aburi/framework-next @aburi/framework-react
```

```bash [bun]
bun add -D @aburi/cli @aburi/lang-typescript @aburi/framework-next @aburi/framework-react
```

:::

The rest of this page writes the commands bare. Run them through whichever
package manager you installed with:

::: code-group

```bash [pnpm]
pnpm exec aburi <command>
```

```bash [npm]
npx aburi <command>
```

```bash [yarn]
yarn aburi <command>
```

```bash [bun]
bunx aburi <command>
```

:::

## 2. Create a config

```bash
aburi init
```

`init` looks at your repository, works out the workspace layout, languages,
frameworks and the libraries an effects plugin reads, and reports what it found:

```
✓ Wrote /home/you/shop/aburi.json
  managers: pnpm
  languages: ts
  frameworks: nextjs, react
  effects: —
  components: 1
  lsp: off (ts: tsc, found)
```

The file it wrote names the plugins to load, the components it detected,
and the known language server command for each language plugin that defines
one. `init` checks whether that command is installed; it does not discover
other language servers.

This example shows TypeScript 7, which uses its own language server via
`tsc --lsp`. When the workspace's TypeScript includes `lib/tsserver.js`, as in a
Next.js project using TypeScript 5, `init` instead writes
`typescript-language-server --stdio`. The status line shows `found` or
`not found` for the selected command, and why a `tsc` it found is no language
server, as a global TypeScript 6 is not.

You can run `init` in any directory of the workspace: the file goes to its root.

```json
{
  "$schema": "https://aburi.dev/schema/aburi.config.v1.json",
  "languages": ["lang-typescript"],
  "frameworks": ["framework-next", "framework-react"],
  "effects": [],
  "components": [
    {
      "id": "storefront",
      "name": "storefront",
      "roots": ["apps/storefront"],
      "languages": ["ts"],
      "frameworks": ["nextjs", "react"]
    }
  ],
  "lsp": {
    "enabled": false,
    "servers": {
      "ts": { "command": "tsc", "args": ["--lsp", "--stdio"] }
    }
  }
}
```

LSP is off by default. Set `lsp.enabled` to `true` to use it on every scan, or
run `aburi scan --lsp` for one scan.

Everything else has a default, and [Configuration](./configuration.md) covers
the knobs you may want later.

::: tip
`aburi init --with-suggestions` also prints the plugin packages your project
calls for and has not installed, and the command that installs them. An
`aburi.jsonc` opens with that command as a comment; `aburi.json` stays plain JSON.
:::

## 3. Scan

```bash
aburi scan
```

The first line is the symbol census, the second says how much of the call graph
resolved, and the arrows name what was written. This is the output for
[cal.com](https://github.com/calcom/cal.com), a production Next.js monorepo:

```
14544 kept · 3683 dropped · 5003 files
calls 125299 · resolved 24873 · unresolved 100426 (local-scope 29177 · external 66111 · dynamic 1305 · no-match 3833)
→ /home/you/cal.com/.aburi/aburi.ir.json
→ /home/you/cal.com/.aburi/workspace.md
```

One call in five resolved is a normal rate: the public repositories of the
[benchmark](/benchmarks/#where-calls-go) lie between 15% and 36%. A call resolves
when it reaches a symbol of your workspace, and most calls have none to reach.
`external` counts the calls into packages, globals and builtin methods
(`z.string()`, `items.map()`), which never do. The others may lead into your
code unseen: `local-scope`, the calls through a parameter or a local variable,
holds callbacks and also the methods of a value whose type the source does not
write (`for (const repo of makeRepos()) repo.save()`), and `dynamic` and
`no-match` the ones whose receiver or name Aburi could not place.

Four things land in `.aburi/`, and the directory ignores itself, so nothing needs adding to
your own `.gitignore`.

| File | What it is |
|---|---|
| `.gitignore` | Written by the scan that creates `.aburi/`. It ignores everything in the directory, itself included. |
| `aburi.ir.json` | The analysis itself, as JSON. Everything else derives from it. |
| `workspace.md` | One page covering the whole repository: components, their languages and frameworks, the effect surface. |
| `components/*.md` | Per-component detail. Every kept symbol with its boundaries, rules, and effects. |

Open `workspace.md` first. On a codebase you have never seen, it is the fastest
map you will get.

## 4. Diff two revisions

```bash
aburi diff main..HEAD --fail-on 'removed,changed:>20'
```

The glyph line is the summary — added, removed, changed, moved, moved+changed:

```
+27 -1 ~118 ↔0 ⤴0
calls 125299 · resolved 24873 · unresolved 100426 (local-scope 29177 · external 66111 · dynamic 1305 · no-match 3833)
→ /home/you/cal.com/.aburi/diff.md
```

`.aburi/diff.md` is the report you hand to a reviewer, and `.aburi/diff.json` sits
beside it. Once `main` has commits your branch has not merged, write three dots,
`aburi diff main...HEAD`: the head is then compared with the last commit both
descend from, so what `main` gained since is not read as undone by your branch.
A tripped `--fail-on` clause prints the reason on stderr, with the Symbols that
tripped it, and exits `3`, which is what CI gates on:

```
--fail-on removed tripped (observed: 1 removed)
  ts:src/billing/legacy.ts#refundInvoice
```

See [CI integration](./ci-integration.md).

::: warning Quote the `--fail-on` value
`>` is a redirect in every shell. `--fail-on changed:>5` writes a file called
`5`. `--fail-on 'changed:>5'` sets a threshold.
:::

[Reading the report](./reading-the-report.md) explains what comes out.

## 5. Zoom in on one symbol

When the diff flags something and you want the full picture:

```bash
aburi explain submitOrder
```

The symbol's Markdown goes to stdout, so you can pipe it into a pager or a file:

```md
# `submitOrder` *(function)*

**Component**: storefront
**File**: `apps/storefront/src/app/orders/actions.ts:5-12`
**Visibility**: public
**Language**: ts

## Signature

`(cart: Cart): Promise<Order>` throws `EmptyCart` ⚡async

## Rules

- guard: `cart.items.length === 0` (L6)
- throw: `EmptyCart` (L7)

## Calls

- `EmptyCart` (L7)
- `createOrder` (L9)
- `sendReceipt` (L10)

## Derived by

- `export-keyword`

## Fingerprint

- api: `94f035a1f334`
- logic: `708d436dac4a`
- syntax: `d64c00d2efc8`
```

Sections for decorators, effects, and callers appear whenever the analysis has
them, and the component line whenever a component's roots hold the file. Pass a symbol name, a file path, or a full symbol id — Aburi
works out which one you meant. `--output <path>` writes the Markdown to a file
instead.

## Where to go next

- [Reading the report](./reading-the-report.md) explains each section.
- [Configuration](./configuration.md) covers every field of `aburi.json`.
- [CI integration](./ci-integration.md) runs this on every pull request.
- [CLI reference](../reference/cli.md) lists every flag and exit code.
