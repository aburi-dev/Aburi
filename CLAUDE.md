# Aburi

Semantic IR extraction for code review: `aburi scan` turns a TypeScript/JavaScript workspace into one JSON
document (the IR), `aburi diff` compares two of them and renders a Markdown report a CI can gate on.
Architecture: `docs/extend/architecture.md`. Contracts: `docs/design/*.md` and the JSON Schemas in `schema/`.

## Commands

```bash
pnpm install
pnpm check                       # Biome; `pnpm format` writes the fixes
pnpm hygiene                     # no citations of design docs, spec ids or issues (CI runs it)
pnpm typecheck | test | build    # turbo across the workspace
pnpm turbo run test --filter=@aburi/core --force   # one package, deps built first, cache bypassed
cd packages/<name> && pnpm exec vitest run [file]  # fastest loop; see the note below
```

Turbo prints a task's log only on failure and vitest prints console output only for failing tests, so a
green run is a few summary lines. Turbo replays cached results: verify with `--force` and check the footer
says `Cached: 0 cached`. The `verify` skill has the full routine.

A suite imports its own package's `src`, every other published `@aburi/*` package through its built `dist`
(rebuild it before trusting a direct vitest run), and `@aburi/schema`, `@aburi/test-support`,
`@aburi/test-harness` and every `@aburi/*-support` package from source — none of those ever needs a
build.

## Layout and dependency direction

```
@aburi/types ─┬─ @aburi/plugin-registry ── @aburi/config
              ├─ @aburi/core ─┬─ @aburi/lang-typescript, @aburi/lang-python, @aburi/lang-go, @aburi/lang-rust
              │               ├─ @aburi/framework-*   (framework-nestjs also uses plugin-registry)
              │               └─ @aburi/diff
              ├─ @aburi/effects-*            (types + plugin-registry)
              └─ @aburi/markdown-projection ── @aburi/graph-view
@aburi/cli ── types, config, core, diff, markdown-projection, graph-view, plugin-registry   (loads plugins at runtime)
@aburi/github-action ── runs the CLI
@aburi/mcp ── cli                           (runs the CLI, the workspace's own first)
@aburi/plugin-process                       (no dependencies; drives a plugin's parser process)
```

Private packages:

- `@aburi/schema` (`schema/`) — the JSON Schemas. Import them by name
  (`@aburi/schema/aburi.ir.v1.json`), never by walking up the tree. `v1` is frozen: additive changes only.
- `@aburi/test-support` — helpers every suite may use: IR and diff builders (`makeIR`, `makeSymbol`,
  `makeDiff`, `changed`, …), plugin contexts and candidates (`makeCtx`, `makeCandidate`, `importEdge`),
  `noopRegistry`, `recordingLogger`, `useScratchWorkspace`, `linkDirectory`, `errorFrom`,
  `symbolById`, `irSchemaViolations`, `generatedRun`, `fakeLanguageServer`, and scratch git
  repositories (`git`, `gitTestEnv`, `initRepository`, `commitAll`). `initRepository` creates `main`
  (`-b main`), and its callers depend on that name. Depends on nothing above `@aburi/types`.
- `@aburi/test-harness` — the real pipeline for suites: `scanWith` (scan over a plugin lineup), `diffIRs`,
  `diffOfEditWith` (scan, edit, rescan, diff), `scanWithoutWarnings` and `editWithoutWarnings` (the same,
  failing on any warning), `extractFile`, `languageFixtures` (a language plugin's parse, Symbols and body
  walk over in-memory source), `nodeReads` and `classificationGrowth` (how much a language or a framework
  plugin reads off a tree, for a test of how its work grows), `classifyInputsAround`. It depends on core,
  diff, plugin-registry and test-support and never on a plugin (plugins are passed in), so the plugins,
  lang-typescript, plugin-process and the CLI may devDepend on it; core, diff, plugin-registry and test-support may not.
- `@aburi/tree-sitter-support` — what the tree-sitter language plugins share: `VendoredGrammar` (load a
  grammar's wasm, parse with its syntax errors), `reparsePatched` (parse a file again with what the
  grammar has no rule for replaced in place), node helpers (`writtenChildren`, `walkDescendants`,
  `sourceRange`, …), `Unread`, the list a walk keeps what it has yet to read in so that no depth of
  nesting overflows the stack, what is read once per node of a tree (`parentOf`, `nearestAbove`,
  `oncePerNode`, `walkedOnce`), the `TokenWriter` canonical text is spelled with, `unlexedPieces`,
  `elidedChains` (a chain of calls as rule text, what each is given left out),
  `readText` for a workspace file that may be missing, and what the framework plugins classify routes
  with: a path read segment by segment (`pathOf`, `pathUnder`), what runs ahead of one (`Ahead`,
  `joinAhead`, `aheadOfRoutes`, `aheadUnder`) and `roleClassification`. A plugin takes it as a devDependency so tsdown
  bundles it into the build: as a dependency it would be an import of a package npm does not have. It
  takes `@aburi/core`, which stays an import of the plugin's build, as a dependency.
- `@aburi/python-support` — what lang-python and the Python framework plugins share: `canonicalText`,
  the statements a block runs itself, what a name, a string or a list holds through the file and its
  companions (`pythonFileOf`, `wholeText`, `entriesOf`, `heldBy`), the bases of a class (`lineageOf`),
  and the two readings a router-based framework is classified by, `routerClassifier` and
  `classViewClassifier`, each handed what one framework names things. Taken as a devDependency and
  bundled, as tree-sitter-support is; nothing in it loads the grammar, so no framework plugin ships
  a parser.
- `@aburi/go-support` and `@aburi/rust-support` — the same for lang-go and framework-gin, and for
  lang-rust and framework-axum: the scopes of a file and what a name is bound to in them, the type a
  value is written with, the callee of a call and the function a reference names (`calledFunction`,
  `referredFunction`), strings, imports and `canonicalText`. Tested through the language plugins.
- `@aburi/javascript-support` — what the framework plugins of TypeScript share: the names a file gives
  a library's exports (`libraryNamesOf`), what a block binds (`bindingsIn`), the path a string spells
  (`pathText`), the parts of an object followed through the module (`objectParts`), what a composer is
  handed (`composedIn`) and the routes a file's exports serve (`exportedRoutes`). Tested through the
  framework plugins.
- `@aburi/examples` (`examples/`) — the docs Showcase; its build runs `aburi diff` over each example.
- `@aburi/docs` (`docs/`) — the VitePress site. Its `build` builds the packages it renders first. A
  Worker (`docs/worker/`) fronts its pages and answers `Accept: text/markdown` with the Markdown copy
  vitepress-plugin-llms writes beside each page (`/` gets `llms.txt`); its tests need no build.
- `@aburi/benchmark-public-repos` (`benchmarks/public-repos/`) — measures `scan` and `diff` on pinned
  public repositories; run by hand or by `benchmark.yml`. Its report helpers have unit tests.
- `@aburi/benchmark-perf-1k` (`benchmarks/perf-1k/`) — generates the 1,200-file reference corpus and
  holds `scan` on it to the absolute wall-time and peak-RSS thresholds; `benchmark.yml` gates every
  pull request that touches the packages on it. It reuses public-repos' measuring child and helpers.
- `@aburi/changelog` — the changelog functions `.changeset/config.json` names, which write every
  CHANGELOG.md and so every GitHub release: each changeset as `@changesets/changelog-git` writes it,
  and the dependencies a release picked up in one line. Plain `.mjs` with no build, because
  `changeset version` loads it from source before anything is built.

Generated, gitignored, rebuilt by turbo: `packages/types/src/generated/` (the `codegen` task, from the
schemas), `packages/lang-typescript/wasm/`, `packages/lang-python/wasm/`, `packages/lang-go/wasm/` and `packages/lang-rust/wasm/` (grammars each package's
`build` vendors through `scripts/vendor-grammars.mjs`).

## Where a test goes

A test lives in the package whose behaviour it pins and depends only on what it needs. Single-plugin scans
live in that plugin; TypeScript-only scans and diffs in `lang-typescript`; pipeline runs across several
plugins and the CLI in `packages/cli/test/e2e` (fixture projects in `test/e2e/projects/`). No runtime
dependency reaches every package. `@aburi/cli`'s devDependencies reach every plugin and every package the
pipeline is built from (not github-action, mcp, plugin-process or changelog), because `test/e2e` runs the
whole pipeline, and its tests run against its own built bin.

- Pin behaviour, not text: no test reads repository files to check how they are written.
- Use the real pipeline (`scanWith`) instead of re-implementing parse → extract → classify in a test.
- Shared helpers go to `@aburi/test-support` / `@aburi/test-harness`, never copied between suites.
- Near-identical cases become one `it.each` table.
- Scratch directories go under `os.tmpdir()` (`useScratchWorkspace`): config discovery walks up to the
  repository's own `aburi.json`.

## Code conventions

- Code says how. A comment says only the why the code cannot, in a line or two. No what-comments: a
  comment that states behaviour is a test to write. No references that rot — `§` sections, `*.md` files,
  spec ids, invariant numbers, issue or PR numbers — in code, comments or test titles.
- ESM, strict TypeScript, no `any` escapes, no linter-suppression comments.
- Dependencies are added with `pnpm add` (workspace packages as `'@aburi/x@workspace:*'`), never by
  writing versions into `package.json`. One that two or more packages declare is a `catalog:` entry,
  its range kept once in `pnpm-workspace.yaml`: `pnpm add` writes `catalog:` for a name the catalog
  lists, and `pnpm add <dep> --save-catalog`, run for every package that declares it, moves one there.
- Behaviour is specified in `docs/design/` first; change the doc and schema in the same branch.
- A change to a published package needs a changeset (`pnpm changeset`).
- Branch from `main`; changes land through pull requests.

## Things that are not obvious

- `.gitattributes` forces LF: Biome is configured for LF and Windows checkouts would otherwise fail it.
- `declarationMap` stays off: turning it on makes rolldown-plugin-dts enable sourcemaps for every
  tsdown build and ships ~1.6 MB of `.map` files.
- `isolatedDeclarations` is on for every package, tests included: it is what makes tsdown emit
  declarations with Oxc instead of the deprecated tsgo generator, so an export needs an explicit
  type wherever it is not a literal.
- `docs/vite.config.ts` builds only the Worker, for `cf`, with the built site as its `publicDir`.
  VitePress would load that file too, so `.vitepress/config.ts` sets `configFile: false` and holds the
  site's own Vite options. `cf deploy` does not build the site: run the docs `build` first.
- `cf` cannot run through `pnpm dlx`: `docs/cloudflare.config.ts` imports `cf/config`. `cf migrate`
  refuses a VitePress project; edit the config files by hand.
- The docs site ships with a release, not a merge (`release.yml` calls `docs.yml`). Pull requests get
  a preview version from `docs-preview.yml`, never a deploy.
- `aburi diff <base>..<head>` scans the base on a worker thread that runs cli's built
  `dist/scan-worker.mjs`, and a scan whose parser pool is sized above 1 extracts on workers that run
  `dist/parse-worker.mjs`, even under a direct vitest run of `src`. Rebuild cli before that run, or
  those threads run the last build (and, never built, every ref diff and every such scan exits 1).
- `packages/github-action/test/resolve-cli-bin.test.ts` › "anchors on the working directory…" fails in
  a long-lived checkout whose pnpm store exposes `@aburi/cli` through vitest's `NODE_PATH`; it passes in a
  fresh install and in CI.
- Workflow settings that look like oversights (no `registry-url`, a constant docs concurrency group,
  `fetch-depth: 0`) carry a one-line reason beside them; npm's trusted-publisher setup is in
  `CONTRIBUTING.md`.
- `.github/workflows/actions.lock` locks every `uses:` in the workflows and in
  `packages/github-action/action.yml` to a commit. Change a `uses:` and rerun `gh actions-lock`, or CI's
  `actions lockfile` job fails. Never edit the lockfile by hand. The
  workflows call the repository's own action as `$/packages/github-action`, because the lockfile cannot
  cover a `./` path.

## Skills

`verify` (the checks), `code-hygiene` (duplicates, redundant tests, rotting references),
`new-plugin`, `add-showcase-example`.
