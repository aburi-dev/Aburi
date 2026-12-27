# @aburi/github-action

Composite GitHub Action that runs `aburi diff` on a pull request and upserts the
semantic-diff Markdown as a hidden-marker PR comment. `@aburi/cli` is either fetched
with `pnpm dlx @aburi/cli@<version>`, so consumers pin the CLI version rather than this
action's tag, or taken from the project's own install — see [Choosing `cli`](#choosing-cli).

## Usage

```yaml
name: aburi-diff
on:
  pull_request:
    branches: [main]

jobs:
  aburi:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: write
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      # The CLI and the plugins your aburi.json names, from your own lockfile.
      # pnpm/action-setup installs the pnpm your package.json pins in `packageManager` or
      # `devEngines.packageManager`, and refuses a different `version` beside a `packageManager`
      # pin; give it `with: { version: 10 }` only if it pins neither.
      - uses: pnpm/action-setup@v6
      - uses: actions/setup-node@v7
        with:
          node-version: 24
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      # Moves with every 0.x release, breaking input changes included. Pin the full
      # `v<x.y.z>` instead to hold one — see Pinning below.
      - uses: aburi-dev/Aburi/packages/github-action@v0
        with:
          cli: workspace
          fail-on: "removed,dropped-toggled:to-dropped:>10"
```

`fetch-depth: 0` is required so `aburi diff` can resolve the base ref locally, and so the
action can find that base from the commit checked out. `cli: workspace` runs the
`@aburi/cli` your project installed, beside the plugins a config from `aburi init` names by
package; the default, `cli: dlx`, fetches the CLI and loads those plugins only once the
workspace is installed ([Choosing `cli`](#choosing-cli)).

### Keeping the extraction cache between runs

`aburi diff` keeps what it extracted from each file under `<output-dir>/cache/`, and takes a file
from there on the next run when nothing it depends on changed. Restore it before the action and
save it after; the action leaves both to the workflow:

```yaml
- uses: actions/cache/restore@v5
  id: aburi-cache
  with:
    path: .aburi/cache
    key: aburi-${{ runner.os }}-${{ github.sha }}
    restore-keys: aburi-${{ runner.os }}-
- uses: aburi-dev/Aburi/packages/github-action@v0
  with:
    cli: workspace
    fail-on: "removed"
# Saved however the gate ended, since a run that trips it is the one most likely to run again,
# unless this commit's cache was restored as it is.
- uses: actions/cache/save@v5
  if: always() && steps.aburi-cache.outputs.cache-hit != 'true'
  with:
    path: .aburi/cache
    key: aburi-${{ runner.os }}-${{ github.sha }}
```

## Pinning

`uses:` takes `{owner}/{repo}[/path]@{ref}`. The runner splits that value on `@` and
rejects anything that is not exactly two segments, so the per-package tags `changeset
publish` writes — `@aburi/github-action@<x.y.z>` — cannot be used as a ref: a workflow
naming one fails to load with `Expected format {org}/{repo}[/path]@ref`, before any step
runs. Release runs push two aliases that do parse, pointing at the same commit.

| Ref | Moves? | Pick it when |
|---|---|---|
| `@v<x.y.z>` | Never | You want to keep running the bytes you reviewed. The release that creates the tag never re-points it. |
| `@v<major>` | On every release of this action, prereleases excepted | You want fixes without a bump. Mutable, so what you run can change under you. |
| `@main` | On every merge | You are tracking development, or you need something not released yet. |
| `@<full 40-char SHA>` | Never | Same guarantee as `v<x.y.z>`, without trusting that the tag was never moved. |

The `v*` tags begin at `v0.3.0`, the first release carrying this scheme. `v0.1.0` predates it
and happens to name the same commit as `@aburi/github-action@0.1.0`, because the whole
workspace released 0.1.0 at once; there is no `v0.2.0`. For anything older than `v0.3.0`,
prefer a SHA.

They are unprefixed because the path in front of them already says which action they belong
to, and `changeset publish` only ever writes scoped `@aburi/<pkg>@<ver>` tags — so nothing
else in this repository claims the `v*` namespace.

While the major is `0`, `v0` crosses breaking input changes, because a `0.x` minor bump is
where they land. Pin the full `v<x.y.z>` if that matters.

The same tags work as an `actions/checkout` `ref:`, which is how the companion workflow under
[Pull requests from a fork](#pull-requests-from-a-fork) pins the scripts it runs. A `ref:` is
a plain git ref, so `@aburi/github-action@<x.y.z>` is legal *there* — it is only a `uses:`
value that cannot hold it — but it names one release and nothing updates it, so the example
uses the alias.

## Inputs

| Input | Default | Purpose |
|---|---|---|
| `version` | `latest` | npm dist-tag or exact version of `@aburi/cli`. `cli: dlx` only. |
| `refspec` | *(empty)* | `<base>..<head>` passed to `aburi diff`, trimmed but otherwise as given. Empty, on `pull_request` / `pull_request_target` events, it is read from the checkout, which it names as the head so the report describes the tree the workflow checked out: the merge commit a plain `actions/checkout` gives a pull request is compared with its first parent, the base branch commit it was merged into, and a checkout of the PR's `head.sha` with its merge base with the base branch (`origin/<base.ref>`, and `base.sha`). Any other checkout, or a shallow clone, is exit 2. That includes the base branch a `pull_request_target` checks out by default, which holds none of the PR's code: check out the pull request's head or merge ref, or set `refspec` to name both sides yourself; a head it names that is not the checkout is checked out apart, as the base is, so it has to be a commit the clone holds. |
| `fail-on` | *(empty)* | Forwarded to `--fail-on`; see [the CLI reference](https://aburi.dev/reference/cli) for the grammar. Empty = the config's `diff.failOn`, read from the base revision first; report only where no config sets one. |
| `fail-on-scope` | *(empty)* | Forwarded to `--fail-on-scope`: `all`, or `non-test` to leave test code (the files the config's `testFiles` names, and what a Rust file marks for its tests) out of the gate, `exported` to count only the Symbols their modules export, or `non-test,exported` for both. Empty = the config's `diff.failOnScope`, or every change without one. |
| `config` | *(empty)* | Path to `aburi.json` / `aburi.jsonc`. |
| `base-config` | *(empty)* | Forwarded to `--base-config`: `base` scans the base with its own copy of the config the head reads, so the report shows what the pull request's config edits changed; a path names a config file. Empty scans both sides with the head's config. |
| `output-dir` | `.aburi` | Where the CLI writes `diff.json` / `diff.md`: a relative value is relative to `working-directory`, an absolute one is used as it is. Must not be empty or hold a line break. Always forwarded to `--output-dir`, because the action reads `diff.md` back to post it — so `config.output.dir` never applies here, and a workspace that sets it must set this input to match. |
| `format` | `both` | `json` / `md` / `both`. Must include Markdown when `comment: true`. Always forwarded to `--format`, so `config.output.format` never applies here. |
| `working-directory` | `.` | Directory to run the CLI from. |
| `cli` | `dlx` | How the CLI is resolved: `dlx` (`pnpm dlx @aburi/cli@<version>`) or `workspace` (the `@aburi/cli` your project installed). See [Choosing `cli`](#choosing-cli). |
| `comment` | `true` | Upsert the produced Markdown as a PR comment. |
| `pr-number` | *(empty)* | The pull request to comment on. Empty takes the one the event carries. On an event that carries none (`push`, `schedule`, `workflow_dispatch`) nothing is posted unless this names one, and a notice says so instead of failing the job. A positive integer, or empty. |
| `max-bytes` | *(empty)* | Cap for `diff.md`, in UTF-8 bytes, forwarded to `--max-bytes`. Empty means `65507` — GitHub's 65536-byte comment limit less the hidden marker. `0` means no cap. See [Report size](#report-size). |
| `source-links` | `true` | Link each `file:line` in `diff.md` to that line on this repository, at the base commit for a removed Symbol and the other locations marked `(base)`, and at the head commit for the rest (`--source-url`). `false` keeps plain locations. A CLI without `--source-url` writes plain ones either way. |
| `annotations` | `none` | Put the report's entries beside the code they are about: `check` as annotations on a check run, `review` as line comments of a review, `none` neither. See [Annotations](#annotations). |
| `post-annotations` | `true` | `false` places the annotations and posts nothing, leaving `github-annotations.json` for a companion workflow to post — what a fork's pull request needs. Not read under `annotations: none`. |
| `token` | `${{ github.token }}` | Token used for the comment, and for the check run or review of `annotations`. |
| `node-version` | `24` | Node.js version installed via `actions/setup-node`. `cli: dlx` only. |
| `pnpm-version` | *(empty)* | pnpm version installed via `pnpm/action-setup`. `cli: dlx` only. Empty installs the version your root `package.json` pins in `packageManager` or `devEngines.packageManager`, and pnpm 10 when it pins neither. A version set here must equal a `packageManager` pin, because `pnpm/action-setup` refuses any other, and replaces a `devEngines.packageManager` one. |

## Outputs

| Output | Meaning |
|---|---|
| `diff-json-path` | Absolute path to the `diff.json` this run wrote (empty when `format=md`, or when the run stopped before writing it). Read it together with `cli-exit-code`: a run that exits 1 or 2 can leave a path to something it could not clear. |
| `diff-md-path` | Absolute path to the `diff.md` this run wrote (empty when `format=json`, or when the run stopped before writing it). Read it together with `cli-exit-code`: a run that exits 1 or 2 can leave a path to something it could not clear. |
| `cli-exit-code` | `0` clean · `1` runtime error · `2` input error · `3` `--fail-on` gate or plugin error. Matches [`packages/cli/src/exit-codes.ts`](../cli/src/exit-codes.ts). Set even when the run stops before the diff: `2` for a rejected input, a ref spec that cannot be read from the checkout, or a `cli: workspace` that finds no CLI to run; `1` when a setup step failed. Never empty. |
| `comment-id` | Numeric id of the created/updated comment. Empty when no comment was written: `comment=false`, a run that skipped the comment step (exit 1 or 2, or no `diff.md`), an event with no pull request and no `pr-number`, or an upsert that failed. |
| `comment-action` | `created` / `updated` / `unchanged`; empty whenever `comment-id` is. |
| `annotations-path` | Absolute path to the `github-annotations.json` this run placed: the entries of `annotations.json`, each with the lines it holds at the commit it is posted on, or none. Empty under `annotations: none`, with a CLI that has no `--annotations`, and when the diff exited 1 or 2. |
| `annotations-id` | Numeric id of the check run or the review this run wrote, a failure after writing it included. Empty when it wrote none: nothing placed, `post-annotations: false`, a review with nothing new to say, no pull request to say it on or a head pushed to since, or a post that failed before writing anything. |

## Choosing `cli`

`dlx` fetches the CLI itself. A plugin your config names **by package**
(`languages: ["lang-typescript"]`) is imported from your project's `node_modules` first, so it
loads once the workspace is installed; with no install step it fails with `Cannot find package
'@aburi/lang-typescript'`. A ref written as a relative path (`./plugins/x.mjs`) resolves against
your workspace root, and an absolute path loads that file, so both work with no install at all.

`workspace` runs the `@aburi/cli` your project installed, resolved from `working-directory`,
with its plugins beside it — the install the [quick start](../../README.md#quick-start)
prescribes. Install the workspace first (and build it, if the CLI comes from source);
`version`, `node-version` and `pnpm-version` do not apply, because the toolchain that
installed the workspace is the one that should run it.

```yaml
- uses: actions/checkout@v7
  with:
    fetch-depth: 0
# The pnpm your package.json pins in `packageManager` or `devEngines.packageManager`; add
# `with: { version: 10 }` only if it pins neither.
- uses: pnpm/action-setup@v6
- uses: actions/setup-node@v7
  with:
    node-version: 24
    cache: pnpm
- run: pnpm install --frozen-lockfile
- uses: aburi-dev/Aburi/packages/github-action@v0
  with:
    cli: workspace
    fail-on: "removed"
```

This repository runs itself that way; [`.github/workflows/aburi.yml`](../../.github/workflows/aburi.yml)
is the whole file.

Resolution goes through Node's resolver rather than a `node_modules/.bin` entry, so npm, yarn
and bun projects work the same way, as does a workspace that builds the CLI from source and
therefore has no bin link at all. The exception is **Yarn PnP**, which has no `node_modules`
and needs `yarn node` to load `.pnp.cjs`: `cli: workspace` exits 2 there. Anything it cannot
resolve is exit 2 with a message naming the directory it looked in —
[`docs/design/github-action.md`](../../docs/design/github-action.md) has the details.

## Behaviour

- The comment is located by the hidden marker `<!-- aburi:diff-comment -->` at the start of
  its body and an author the token posts as (the `GET /user` login, or a `[bot]` account for an
  installation token such as `github.token`). Subsequent runs of the same workflow update the
  same comment instead of piling new ones on the PR. A person's comment that quotes the marker
  is left alone, and Aburi posts its own comment instead.
- When the produced Markdown matches the existing comment byte-for-byte the action reports
  `unchanged` and skips the PATCH request — this keeps notification noise low for
  no-op re-runs.
- A triggered `--fail-on` gate makes the step exit with the CLI's exit code (`3`),
  which fails the PR check while still leaving the comment on the PR for the reviewer.
- The comment step is skipped when the CLI exits with `1` (runtime error) or `2`
  (input error) so a missing `diff.md` cannot bury the real failure inside a
  secondary `ENOENT` from the comment upsert.

## Report size

GitHub rejects a comment body over 65536 bytes with a 422 and posts nothing. The report runs
about 210 bytes per symbol, so a branch adding a few hundred of them would hit that — and the
review that loses its comment would be the large one.

The action renders the report to fit instead: it passes `--max-bytes 65507` (the limit, less the
29-byte marker it prepends). The projection gives up the source links first and then the Overview,
each whole, and then the sections from the least important up: Generated files, Test code,
Rename-only, Confidence and Dropped changes, with API changes last. A section whose entries are whole
symbols (API, Logic and Type changes, Added, Removed, Unknown, Moved + Changed, Other code changes, Confidence changes) is
first cut down to one line per symbol, name and location, and any section is dropped only if it cannot fit even beside
every more important one cut that far; one with more symbols than even those lines fit lists as
many as the room left holds and counts the rest. The report says at
the top which sections are short, which were cut short and which went:

> ⚠ **2 sections were omitted** to keep this report within 65507 bytes: 💧 Dropped changes, 🏷 Rename-only changes. The full report, the same diff without a size cap, is `diff.full.md` beside `diff.md`.

`diff.json` is never capped, and when the cap changed the report the CLI also writes the
uncapped Markdown as `diff.full.md`, so an artefact upload of the output directory keeps
everything the comment could not.

The cap applies under `comment: false` too — that is the mode a fork's pull request runs in, where
the Markdown is posted later by the companion workflow below. Set `max-bytes: 0` if you want the
whole document written regardless; the comment step then refuses an oversized body with exit 2,
rather than letting the API reject it with a 422 that never mentions size.

A CLI older than `--max-bytes` is fine: the action asks `aburi diff --help` for the flag, and
warns and renders uncapped if it is not there. A probe that could not run at all — a registry
failure, a bad `version` — gets a different warning, naming what it saw, rather than being
reported as a missing flag.

Under `format: json` nothing is capped, because nothing writes `diff.md`.

## Annotations

The comment is the overview. `annotations` also puts the report's entries where a reviewer reads
the code: every API, logic and Type change, a new handler or a new Symbol with effects, and a
removal that duplicates nothing, each at the lines of the Symbol it is about, saying what the
report says of it.

```yaml
permissions:
  contents: read
  pull-requests: write
  checks: write          # for annotations: check
steps:
  # …checkout with fetch-depth: 0, and install…
  - uses: aburi-dev/Aburi/packages/github-action@v0
    with:
      cli: workspace
      annotations: check   # or review
```

- **`check`** creates a check run named `Aburi annotations` (`Aburi annotations (<dir>)` for a
  `working-directory` other than `.`) on the pull request's head commit,
  each entry an annotation at its Symbol's first line, which GitHub shows in the Checks tab and
  beside the code in the Files tab. API changes and removals are warnings, the rest notices; the
  run concludes `neutral` whatever they say, since the gate is `fail-on`'s. Don't make it a
  required check, and don't give the job that runs the action the same name: `neutral` counts as
  passing. A removed Symbol has no line in the head, so it is listed in the run's summary
  instead. Needs `checks: write` and `github.token` or a GitHub App's token: a personal access
  token cannot create check runs.
- **`review`** posts one review of line comments, each on the first line inside the Symbol that the
  pull request's diff shows, a removal on the deleted side. The next push keeps a comment that
  still stands, rewrites one whose text changed, and deletes one that no change asks for any
  more unless someone replied to it; with nothing new it posts no review, so nobody is notified.
  A run for another `working-directory` leaves these comments alone, and a run whose pull request
  has been pushed to since posts nothing, the newer run's comments being the ones to keep.
  Needs `pull-requests: write`.

An entry goes on a line only when the commit it is posted on holds the file the report read, byte
for byte: the report reads the merge commit a pull request's checkout holds, and where the base
branch has also changed a file, its line numbers there are not the pull request's. Such an entry
stays in the run's summary, or is counted in the review's body, and the report has it. `diff.md`
is not read for any of this: the CLI writes the entries as `annotations.json` with
`aburi diff --annotations`, under any `format`, and a CLI without the flag gets a warning and
posts nothing.

## Pull requests from a fork

A `pull_request` run started by a fork — and by Dependabot, whose branch lives inside the
repository — gets a read-only `GITHUB_TOKEN` whatever the workflow's `permissions` block says,
so the comment cannot be posted from there. `pull_request_target` is not the answer: it would
run with a writable token while `aburi diff` analyses code the contributor controls.

Post it from a second workflow instead. The first uploads the report; the second runs on
`workflow_run`, in the base repository's context, and comments.

```yaml
# .github/workflows/aburi.yml
name: Aburi
on: pull_request

jobs:
  diff:
    runs-on: ubuntu-latest
    env:
      # Tells the action not to try on a fork's pull request or Dependabot's, where the token is
      # read-only whatever `permissions:` says. The hand-offs below key on the *outcome*, not on
      # this — see the comment there.
      CAN_COMMENT: >-
        ${{ github.event.pull_request.head.repo.full_name == github.repository
            && github.actor != 'dependabot[bot]' }}
    steps:
      # …checkout, install, build…
      - uses: aburi-dev/Aburi/packages/github-action@v0
        id: aburi
        with:
          cli: workspace
          # `false` on a fork's pull request and Dependabot's; the diff and the gate still run.
          comment: ${{ env.CAN_COMMENT }}
          # With annotations, the same run places them, and the companion posts them.
          annotations: review
          post-annotations: ${{ env.CAN_COMMENT }}
      # The companion posts when this file is in the artifact and exits when it is not, so the
      # decision lives in one place instead of being written twice, in two event shapes.
      #
      # `comment-id` is empty both when the action was told not to comment and when it tried and
      # was refused — a 403, a rate limit, a `fetch failed`. Keying on `CAN_COMMENT` instead would
      # leave that second case with no marker, and the companion would read the absence as "a
      # comment is already there". The exit-code arm is the action's own comment gate: 1 and 2 mean
      # a report that is missing or partial.
      - name: Hand the comment to the companion workflow
        if: >-
          always() && hashFiles('.aburi/diff.md') != ''
          && steps.aburi.outputs.comment-id == ''
          && (steps.aburi.outputs.cli-exit-code == '0' || steps.aburi.outputs.cli-exit-code == '3')
        run: echo "posted by the companion" > .aburi/comment-pending
      # The same for the annotations: `annotations-id` is empty when they were not posted, and
      # when a review had nothing new to post, which the companion's run then finds again.
      - name: Hand the annotations to the companion workflow
        if: >-
          always() && steps.aburi.outputs.annotations-path != ''
          && steps.aburi.outputs.annotations-id == ''
        run: echo "posted by the companion" > .aburi/annotations-pending
      - uses: actions/upload-artifact@v7
        if: always() && hashFiles('.aburi/diff.md') != ''
        with:
          name: aburi-diff
          # The extraction cache the diff keeps beside the report is no part of it.
          path: |
            .aburi/
            !.aburi/cache/
          # `.aburi/` is a dot-directory, which upload-artifact leaves out unless told otherwise.
          include-hidden-files: true
```

The companion runs on `workflow_run`, checks out **this repository** for the upsert script — not
yours; a plain `actions/checkout@v7` would give you your own tree and the last step would fail on
a module that is not there — downloads the artifact from the run that triggered it, resolves the
pull request **from the event** rather than from the artifact, and posts:

```yaml
# .github/workflows/aburi-comment.yml
on:
  workflow_run:
    # Matches the analysis workflow's `name:`, not its filename.
    workflows: [Aburi]
    types: [completed]

permissions:
  contents: read
  actions: read
  pull-requests: write

jobs:
  comment:
    if: github.event.workflow_run.event == 'pull_request'
    runs-on: ubuntu-latest
    steps:
      # Third-party code in the half that holds a writable token, so pin the ref rather than
      # tracking a branch. `v0` follows the newest `0.x` release of the action, which is
      # what keeps this example from naming a version that goes stale; `v<x.y.z>` or a
      # commit SHA holds exact bytes instead — see Pinning above, the same trade as `uses:`.
      - uses: actions/checkout@v7
        with:
          repository: aburi-dev/Aburi
          ref: v0
          sparse-checkout: packages/github-action/scripts
          persist-credentials: false
      # …download the aburi-diff artifact from github.event.workflow_run.id, resolve the pull
      # request from the event, then…
      - env:
          GITHUB_TOKEN: ${{ github.token }}
          PR_NUMBER: ${{ steps.pr.outputs.number }}
          MARKDOWN_PATH: report/diff.md
        run: node packages/github-action/scripts/upsert-comment.mjs
      # With `annotations`: `pull-requests: write` covers a review, and `checks: write` a check run.
      - if: hashFiles('report/annotations-pending') != ''
        env:
          GITHUB_TOKEN: ${{ github.token }}
          PR_NUMBER: ${{ steps.pr.outputs.number }}
          PLACED_PATH: report/github-annotations.json
          # From the event, never the artifact: a file placed at another commit is refused.
          HEAD_SHA: ${{ github.event.workflow_run.head_sha }}
          # Where the analysing job sets `working-directory`, pass the same value here as
          # WORKING_DIRECTORY, or the check run and the comments are taken for another directory's.
        run: node packages/github-action/scripts/post-annotations.mjs
```

[`.github/workflows/aburi-comment.yml`](../../.github/workflows/aburi-comment.yml) is Aburi's own
working copy, with the artifact lookup and the pull-request resolution written out — read it as a
reference rather than copying it, since its checkout takes the script from the repository the
workflow lives in, which for you is not this one.
[`docs/design/github-action.md`](../../docs/design/github-action.md) explains what makes it
safe to give that half a writable token. Two things to know: GitHub runs the copy of a
`workflow_run` workflow that is on your **default branch**, so it does nothing until it is merged,
and it posts no check on the pull request.

### Posting the comment yourself

`scripts/upsert-comment.mjs` is plain `.mjs` with no dependencies, so anything with Node can run
it — including a job that installs nothing, which is how the companion above uses it: the script
is checked out from this repository, not resolved from `node_modules`. (It also ships in the npm
tarball, for a job that does have the package installed.) Input is environment only:

| Variable | |
|---|---|
| `GITHUB_TOKEN` | Token that may comment on the pull request. |
| `GITHUB_REPOSITORY` | `owner/repo`, as the runner already sets it. |
| `PR_NUMBER` | The pull request to comment on. |
| `MARKDOWN_PATH` | The report to post. |
| `GITHUB_API_URL` | Optional; the runner sets it, and Enterprise Server needs it. |
| `GITHUB_OUTPUT` | Optional; `action` and `comment-id` are appended when set. |

Exit `0` posted, `2` the invocation is wrong, `1` the API refused — each failure one
`::error::` line.

### Posting the annotations yourself

`scripts/post-annotations.mjs` posts a `github-annotations.json` — the `annotations-path` of a run
with `post-annotations: false` — the same way, environment only:

| Variable | |
|---|---|
| `GITHUB_TOKEN` | Token that may write check runs (`checks: write`) or reviews (`pull-requests: write`). |
| `GITHUB_REPOSITORY` | `owner/repo`, as the runner already sets it. |
| `PLACED_PATH` | The `github-annotations.json` to post. Its mode, `check` or `review`, is the run's. |
| `PR_NUMBER` | The pull request to review. Empty under `review` posts nothing, with a notice. |
| `HEAD_SHA` | The commit the file must have been placed at: the pull request's head, from the event (`workflow_run.head_sha`), never from the file. |
| `WORKING_DIRECTORY` | Optional; the action's `working-directory` the annotations were made under, `.` by default. It names the check run, `Aburi annotations (<dir>)` elsewhere than `.`, and scopes a review's comments, so runs for two directories leave each other's alone. |
| `GITHUB_API_URL` | Optional; the runner sets it, and Enterprise Server needs it. |
| `GITHUB_OUTPUT` | Optional; `annotations-id` is appended when set. |

Exit codes as for the comment.

## Programmatic API

The same upsert primitive is exported as a library for callers who want to post
Aburi-style diff comments without the full action:

```ts
import { upsertPullRequestComment } from "@aburi/github-action"

await upsertPullRequestComment({
  ref: { owner: "aburi-dev", repo: "Aburi", pullNumber: 42 },
  body: "…markdown produced by aburi diff…",
  token: process.env.GITHUB_TOKEN!,
})
```

It measures the body — marker included — before it calls GitHub, and throws rather than sending
one over the 65536-byte limit. Render with a cap to stay under it:

```ts
import { ABURI_COMMENT_BODY_MAX_BYTES } from "@aburi/github-action"
import { projectDiff } from "@aburi/markdown-projection"

const body = projectDiff(diff, { maxBytes: ABURI_COMMENT_BODY_MAX_BYTES })
```
