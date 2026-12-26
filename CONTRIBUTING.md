# Contributing to Aburi

Thanks for your interest in contributing! This document explains how to set up
a development environment and what we expect from contributions.

## Prerequisites

- Node.js `>= 24`
- pnpm (pinned via the `packageManager` field; enable with `corepack enable pnpm`)

## Setup

```bash
git clone https://github.com/aburi-dev/Aburi.git
cd Aburi
pnpm install
```

## Development commands

```bash
pnpm check       # Biome lint + format check (pnpm format to write fixes)
pnpm hygiene     # no citations of design docs, spec ids or issues in code
pnpm typecheck   # tsc --noEmit across packages (turbo)
pnpm test        # Vitest across packages
pnpm build       # tsdown across packages
```

All five must pass before a pull request can merge — CI runs the tests on
Ubuntu and Windows, and the other four once, on Ubuntu. macOS runs nightly and on
the release pull request.

## Workflow

1. Branch from `main`; changes always land via PR.
2. Follow a test-first flow: define acceptance criteria from the relevant
   design doc under [`docs/design/`](docs/design/), write the tests, then the
   implementation.
3. If the change affects a published package, add a changeset:
   `pnpm changeset`. A change that moves a stored fingerprint of previously
   correct output, so that an IR scanned before the release, compared with one
   scanned after, reports Symbols nobody edited as changed, is `minor`; `patch`
   only when no stored fingerprint moves.
4. Open a pull request against `main`.

Up to four workflows then run on your pull request:

- [`ci.yml`](.github/workflows/ci.yml) runs the tests on Ubuntu and Windows, split across
  three jobs on each, the other four commands once on Ubuntu, and verifies the actions lockfile.
  Its last job, `CI passed`, is green when all of those are.
- [`aburi.yml`](.github/workflows/aburi.yml) runs Aburi on itself, as below.
- [`benchmark.yml`](.github/workflows/benchmark.yml) runs when the pull request touches `packages/`,
  `benchmarks/public-repos/`, `benchmarks/perf-1k/`, `pnpm-lock.yaml` or the workflow itself. It
  scans the 1,200-file reference corpus and is red when the wall time or the peak memory passes its
  threshold, whatever the tests say. It also measures `express` against the pull request's base, and
  is red when that grew by more than 20% or took more than 2048 MiB.
- [`docs-preview.yml`](.github/workflows/docs-preview.yml) uploads a preview of the docs site,
  unless the branch is a fork's or Dependabot's, which get no secrets.

The self-run builds your branch, diffs it against the pull request's base with the CLI your branch
contains, and posts the report as a comment it rewrites on every push. Its gate
(`removed,dropped-toggled:to-dropped:>10`) turns the check red when a symbol disappears or
bodies are emptied in bulk. A helper deleted while one with the same body stays does not count
when that body holds a guard (an `if` that returns or throws), a `throw`, a `switch`, a computed
return value or an effect: the report lists it as a removed duplicate of the one that stayed. A
body that only calls something, or returns a literal, a variable or a property, has nothing to
compare, so deleting it still counts. `fail-on-scope: non-test,exported` leaves two things out of
the gate. A Symbol its module does not export, such as a private helper, is one, so removing it does
not turn the check red. The files the `testFiles` in [`aburi.json`](aburi.json) name (the tests, the
test helpers and the showcase's sample projects) are the other, and their changes are in the report's
folded `🧪 Test files` section instead. An exported Symbol of any other file the scan reads counts,
the docs site, `examples/src` and the repository's scripts included. On a large pull request that section is among the first the comment's size
cap drops, after the links to the source, the Overview and `⚙ Generated files`; `diff.full.md` in the run's `aburi-diff` artifact holds the
whole report. A second job in the same workflow runs the action your branch contains the way a
consumer's `cli: dlx` workflow does, with the published CLI and TypeScript plugin, and posts
nothing: it is red when the action's own toolchain steps fail.

From a fork, that run's token is read-only and cannot post, so another workflow does it:
[`aburi-comment.yml`](.github/workflows/aburi-comment.yml) picks the report up from the
`aburi-diff` artifact afterwards and comments with this repository's own token. It posts no
check of its own — the comment appearing is the signal — so expect it a minute or so after the
Aburi check finishes, and if it never arrives, the report is still that artifact on the run.

The job has no bypass switch: a tripped gate stays red for that commit. Say in the pull
request why the removal is deliberate — merging past a red Aburi check is then a
maintainer's call, and the design docs are what the argument is made against.

The repository's own `aburi.json` loads no effects plugin, so the self-run's report never shows an
effect. The test suite pins them instead:
[`effects-coverage.test.ts`](packages/cli/test/e2e/effects-coverage.test.ts) scans a fixture that
calls the libraries the effects plugins model, diffs one edit per plugin, and compares what each
plugin attributes with a recorded list, so a change in what a plugin attributes fails until that
list is updated.

Two things about this repository's own dogfooding are worth knowing before they surprise
you:

- A fresh `pnpm install` warns `Failed to create bin at …/node_modules/.bin/aburi`. That
  is expected. The root `package.json` depends on `@aburi/cli`, whose bin is build output
  and does not exist yet at install time; nothing needs the link, because the action
  resolves the package rather than the link
  ([`docs/design/github-action.md`](docs/design/github-action.md)).
- There is an `aburi.json` at the repository root, and config discovery walks parent
  directories to the filesystem root. A test fixture built inside the repository would
  pick it up; build fixtures under `os.tmpdir()`, as the existing ones do.

### What `main` requires

The ruleset on `main` is a repository setting, so it is written down here:

- `CI passed` is the one required status check. It stands for the other jobs of `ci.yml`, so adding
  a shard or a platform there needs no change to the ruleset. The Aburi check is not required,
  because a deliberate removal merges past it, and neither are the benchmark and the docs
  preview, which not every pull request runs.
- Pull requests merge through a merge queue, which tests each one on top of those ahead of it. Two
  that are green alone can break `main` together without a conflict: a dependency bump opened before
  another pull request changed the lockfile did.

macOS is not part of that. GitHub cancels a macOS job when it finds no runner for it, and a red
`main` that says nothing about the code hides one that does. The tests run there every night, by
hand from the Actions tab, and on the release pull request.
[`rerun-macos.yml`](.github/workflows/rerun-macos.yml) runs the cancelled jobs of a nightly run again, up
to three times, when nothing else in it went wrong. A nightly that still finds no runner leaves the latest
commit of `main` red, and says nothing about the code. On the release pull request, re-run cancelled
macOS jobs by hand before merging it.

[`release.yml`](.github/workflows/release.yml) runs beside CI and does not wait for it. A red `main`
still updates the release pull request, and publishes nothing by itself: the publish runs the typecheck,
the tests and the build first, on Ubuntu, and stops when one fails. Merging the release pull request while
`main` is red for a reason is what to avoid.

## Design docs

Behaviour is specified before it is implemented. Every package's contract
lives under [`docs/design/`](docs/design/), and the JSON Schemas under
[`schema/`](schema/) are the source of truth for the IR, diff, diff annotations,
config, and plugin manifest shapes. If your change alters a contract, update the design
doc and schema in the same PR.

The `v1` schemas are frozen: additive changes only. Anything that would break
an existing consumer of `aburi.ir.v1.json` / `aburi.diff.v1.json` needs a new
schema version.

## Writing plugins

New language / framework / effects plugins are the most welcome kind of
contribution. See [`docs/extend/plugin-development.md`](docs/extend/plugin-development.md)
for the plugin contracts and a walkthrough.

## Docs site

[aburi.dev](https://aburi.dev) is the VitePress site under
[`docs/`](docs/), served by a Cloudflare Worker configured in
[`docs/cloudflare.config.ts`](docs/cloudflare.config.ts) and deployed with
Cloudflare's [`cf`](https://developers.cloudflare.com/cf/) CLI. `cf` builds the
Worker with Vite: [`docs/vite.config.ts`](docs/vite.config.ts) is that build alone,
taking the finished site as its assets, and the site's own Vite options are in
`docs/.vitepress/config.ts`. Both deploys run in GitHub Actions: production from
[`.github/workflows/docs.yml`](.github/workflows/docs.yml), pull-request previews
from [`.github/workflows/docs-preview.yml`](.github/workflows/docs-preview.yml).
The site's `build` script first builds the workspace packages it renders — the
Showcase runs the CLI over `examples/` — so whatever runs `pnpm --filter
@aburi/docs build` gets a complete site.

**Production ships with the release, not with the merge.**
[`release.yml`](.github/workflows/release.yml) calls the docs workflow only on
the run where changesets actually published to npm, so the site never documents
a version that cannot be installed yet. A documentation fix that should not
wait for the next release can be shipped on its own by running the **Docs**
workflow from the Actions tab.

After a site build, `pnpm exec cf deploy --dry-run` in `docs/` bundles the Worker
and checks the configuration without credentials or an upload.

Every push to a pull request uploads a *version* with
`cf workers versions create --preview-alias pr-<number>`: the site is built and
reachable at `https://pr-<number>-aburi.<account subdomain>.workers.dev`, but
no traffic moves off the deployed version. The workflow comments that URL on
the pull request and rewrites the comment on every push, so the alias always
serves the latest push. Pull requests from forks and from Dependabot get no
preview, because their runs are not given the repository secrets.

What the deploys need:

- `previewUrls` in [`docs/cloudflare.config.ts`](docs/cloudflare.config.ts). It
  is set explicitly because the default follows `workersDev`, which is off for a
  Worker with custom domains.
- Two repository secrets, because Cloudflare has no equivalent of the OIDC
  trusted publishing the npm release leans on: `CLOUDFLARE_API_TOKEN` (a token
  with *Workers Scripts: Edit* on this account) and `CLOUDFLARE_ACCOUNT_ID`.
- No Git integration on the Worker (**Workers & Pages → aburi → Settings →
  Build** shows no connected repository). Connected, Cloudflare builds every
  push a second time, and a production-branch build deploys `main` the moment
  it merges — before the release it is supposed to wait for.

## Conventions

- ESM only, TypeScript strict mode, no `any` escapes.
- Never hardcode dependency versions in `package.json` — install via
  `pnpm add` so the latest compatible version is recorded.
- A dependency that two or more workspace packages declare is a `catalog:`
  entry, so its range is kept once, in `pnpm-workspace.yaml`. `pnpm add` writes
  `catalog:` for a name the catalog already lists; `pnpm add <dep> --save-catalog`,
  run for every package that declares it, moves a newly shared one there.
- No linter-suppression comments; fix the root cause instead.
- Every action a workflow or `packages/github-action/action.yml` uses is pinned
  to a release tag and locked to its commit in `.github/workflows/actions.lock`,
  which the runner checks at job start. After adding or changing a `uses:`, run
  `gh actions-lock` (`gh extension install github/gh-actions-lock`) and commit
  the lockfile with it; CI's `actions lockfile` job runs `gh actions-lock --verify`.
  The workflows reach the repository's own action as `$/packages/github-action`,
  never `./`, which the lockfile cannot cover.
- Generated files are never edited by hand:
  `packages/types/src/generated/` is regenerated from `schema/`, and
  `packages/lang-typescript/wasm/`, `packages/lang-python/wasm/`,
  `packages/lang-go/wasm/` and `packages/lang-rust/wasm/` are vendored
  from the `@vscode/tree-sitter-wasm` devDependency by each package's `build`
  (`scripts/vendor-grammars.mjs`). All are gitignored; each `wasm/` is also
  published, so it must exist before `pnpm pack`.

## Dependency updates

Dependabot proposes updates on Monday mornings, Japan time, grouped by
[`.github/dependabot.yml`](.github/dependabot.yml) so that what has to move
together arrives in one pull request and a major arrives on its own. A release
waits a week before it is proposed; security updates do not wait.
CI and the Aburi self-run treat these pull requests like any other, and some
need a hand before they merge:

- Biome changes its formatter output even in patch releases. Run `pnpm format`
  on the branch, and `pnpm exec biome migrate --write` to move the schema URL in
  `biome.json`. Its Markdown formatter stays off and `pnpm-workspace.yaml` stays
  out of its files: changesets writes every CHANGELOG, and pnpm and Dependabot
  write the catalog, each in a style the next check would flag.
- The workflow examples in the READMEs and under `docs/` use the same action
  majors as `.github/workflows/`; move them in the same pull request when a
  major lands. Dependabot is meant to move `.github/workflows/actions.lock`
  with the `uses:` lines; when CI's `actions lockfile` job is red on its pull
  request, run `gh actions-lock` on the branch and push the lockfile. A bump
  that reaches [`packages/github-action/action.yml`](packages/github-action/action.yml)
  changes what the action's users run and needs a changeset for
  `@aburi/github-action`.
- A change to a published package's `dependencies`, or to
  `@vscode/tree-sitter-wasm`, whose grammars `@aburi/lang-typescript`,
  `@aburi/lang-python`, `@aburi/lang-go` and `@aburi/lang-rust` ship,
  needs a changeset like any other change to a published package; `minor` when
  the new grammars move a stored fingerprint. A catalog entry that a published
  package lists in `dependencies` counts, though its pull request touches only
  `pnpm-workspace.yaml` and the lockfile.

## Releases

Releases are cut from `main` via [changesets](https://github.com/changesets/changesets):
merging the release PR created by the release workflow publishes the packages
to npm, and that same run deploys the docs site (see above).

Publishing uses npm Trusted Publishing (OIDC), so no npm token exists anywhere. On npmjs.com every
`@aburi/*` package needs a trusted publisher entry for repository `aburi-dev/Aburi` and workflow
`.github/workflows/release.yml`, with no environment restriction. Renaming that workflow, or adding
an `environment:` to its job, breaks publishing until every entry is updated to match.

npm accepts a trusted publisher only for a package that already exists, so a new package is
published once by hand before the release PR that first versions it is merged:

1. From an account that can publish to the `@aburi` scope, publish a `0.0.0` that holds no code —
   a `package.json` with the package's name, license and `repository`, its `LICENSE`, and a README
   saying the version only reserves the name — with `npm publish <directory> --access public`.
   That leaves the first real version to the release workflow, which publishes it with provenance.
2. Add the trusted publisher above, with npm 11.15 or later:
   `npm trust github @aburi/<name> --file release.yml --repo aburi-dev/Aburi --allow-publish --yes`.
   `--allow-publish` is what `changeset publish` needs; `--allow-stage-publish` allows only
   `npm stage publish`. The first call asks for two-factor authentication and can skip it for the
   next five minutes, so several packages go in one loop with a two-second pause between calls.
   The package's access page (`https://www.npmjs.com/package/@aburi/<name>/access`) takes the same
   entry; allow **npm publish** there, which a new entry leaves off.
3. Wait until `npm view @aburi/<name> version` answers `0.0.0` for every new package, which can take
   about five minutes after the publish, then merge the release PR the same day: an entry that no
   publish uses within two days expires.
4. Once the release is out, deprecate `0.0.0` and the `0.0.0-stage` npm creates beside it.

Skip a step and the release run publishes every other package, fails on the new one, and skips
the docs deploy and the action tag.
