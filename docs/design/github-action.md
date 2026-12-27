# GitHub Action

The contract of `@aburi/github-action`: a composite action that runs `aburi diff` for a pull
request, posts the report as one comment it keeps rewriting, can put the report's entries beside
the lines they are about, and fails the check when a `--fail-on` gate trips.

See: [`cli-spec.md`](./cli-spec.md) §6.4 (`aburi diff`), §9 (exit codes), §6.7 (`--fail-on` grammar)
Implementation: [`packages/github-action/action.yml`](https://github.com/aburi-dev/Aburi/blob/main/packages/github-action/action.yml)

---

## 1. Purpose

Put the report where reviewers already are, and give CI a status to gate on. The action owns three
things the CLI deliberately does not: deciding which refs a pull request means, deciding where the
Markdown goes, and turning the CLI's exit code into a check.

Everything else it forwards. The action never interprets a diff, never edits the Markdown beyond
prefixing a marker, and never decides what is worth failing on — `--fail-on` is the caller's.

## 2. Inputs

| Input | Default | Contract |
|---|---|---|
| `version` | `latest` | `@aburi/cli` version for `cli: dlx`. Not read under `cli: workspace`. |
| `refspec` | *(empty)* | `<base>..<head>` for `aburi diff`, used as given. Empty, on `pull_request` and `pull_request_target`, is resolved from what is checked out (§2.1); any other event with an empty `refspec` is exit 2. |
| `fail-on` | *(empty)* | Forwarded to `--fail-on` verbatim. Empty passes no flag, so the run is held to the base revision's `diff.failOn` (cli-spec.md §6.7.1), and is report-only where no config sets one. |
| `fail-on-scope` | *(empty)* | Forwarded to `--fail-on-scope` verbatim (cli-spec.md §6.7). Empty passes no flag, so the config's `diff.failOnScope` applies, and every change counts without one. |
| `config` | *(empty)* | Forwarded to `--config`. |
| `base-config` | *(empty)* | Forwarded to `--base-config` (cli-spec.md §6): `base` for the base's own copy of the config the head reads, or the path of a config file. Empty passes no flag, and both sides are scanned with the head's config. |
| `output-dir` | `.aburi` | Forwarded to `--output-dir`, always, because the action reads `diff.md` back. A workspace that sets `config.output.dir` must set this to match. Relative to `working-directory`, or absolute; how the comment step finds the file either way is §4. Empty is exit 2. |
| `format` | `both` | Forwarded to `--format`. Must include Markdown when `comment: true`. |
| `working-directory` | `.` | Where the CLI runs, and — under `cli: workspace` — where it is resolved from. |
| `cli` | `dlx` | Resolution mode. §3. |
| `comment` | `true` | Whether to upsert the report as a comment. |
| `pr-number` | *(empty)* | The pull request the comment goes on. Empty takes the event's own (`pull_request.number`, or `issue.number` for a comment); an event with neither posts nothing (§5). A positive integer or empty, else exit 2. |
| `max-bytes` | *(empty)* | Forwarded to `--max-bytes`. Empty means 65507; `0` means no cap. §5.2. |
| `source-links` | `true` | Whether `diff.md` links each location to this repository's file at its side's commit, through `--source-url`. §5.3. |
| `annotations` | `none` | `check` puts the report's entries on a check run's annotations, `review` on a review's line comments, at the lines they are about; `none` posts neither. §6. |
| `post-annotations` | `true` | `false` places the annotations and posts nothing, for a companion workflow to post them (§6.5). Not read under `annotations: none`. |
| `token` | `github.token` | Token for the comment, check run and review APIs. |
| `node-version` / `pnpm-version` | `24` / *(empty)* | Toolchain for `cli: dlx` only. An empty `pnpm-version` installs the pnpm the repository pins, or 10 (§3.1). |

Ten input values are validated up front rather than at the point of use: `format`, `cli`,
`comment`, `source-links`, `annotations` and `post-annotations`, because each of them has a wrong
value that otherwise runs green and does nothing (`comment: yes` is the sharp one: every non-`true`
value reads as false, silently), and
`max-bytes` (a non-negative integer, or empty), `pr-number` (a positive integer, or empty),
`output-dir` (not empty, and holding no line break, since the action names its reports in
`$GITHUB_OUTPUT` lines) and `pnpm-version` under `cli: dlx`, the only mode that reads it (no line
break either, since its resolved value is a `$GITHUB_OUTPUT` line too). A number is matched as the
whole value, so `12` and a second line `number=99` is refused rather than read as `12` with a line
more for `$GITHUB_OUTPUT`. A rejected input is exit 2 from the first step, which is what "your
invocation is wrong" means in `cli-spec.md` §9. The step is
[`scripts/validate-inputs.sh`](https://github.com/aburi-dev/Aburi/blob/main/packages/github-action/scripts/validate-inputs.sh),
committed so that tests run it.

**No description may hold a GitHub expression.** The runner parses a manifest's descriptions and
defaults as templates, with a context set that does not include `github`, so an expression written
in prose fails the whole manifest to load, for every consumer, before any step runs:

```
action.yml (Line: 19, Col: 18): Unrecognized named-value: 'github'.
Located at position 1 within expression: github.event.pull_request.base.sha
```

A default is evaluated the same way. The one documented exception is the token default every action
uses, which works because `github.token` is in scope there:

```yaml
  token:
    default: ${{ github.token }}
```

### 2.1 The refs a pull request means

`aburi diff` reads the head from the working tree when `<head>` names the commit checked out, and
checks any other head out apart, with the working tree's config and plugins
([`cli-spec.md`](./cli-spec.md) §6.3). With no `refspec`, the action names the checkout as the
head, so the report describes the tree the workflow checked out and built, and the base has to be
the tree that checkout grew from; the action reads the checkout to find it rather than taking the
event's word for it.

The event's `pull_request.base.sha` is not that tree. A plain `actions/checkout` on `pull_request`
checks out `refs/pull/<n>/merge`, the pull request's head merged into the base branch as it stood
when GitHub last computed that merge, and `base.sha` does not follow the base branch. Once the base
branch moves past it, `base.sha..head.sha` compares a tree without the base branch's newer commits
against one that has them: everything the base branch added, changed or removed since is reported
as the pull request's own, `--fail-on removed` fails a pull request that deleted nothing, and the
header names `head.sha` for a tree that is the merge.

The fallback, [`scripts/resolve-refspec.mjs`](https://github.com/aburi-dev/Aburi/blob/main/packages/github-action/scripts/resolve-refspec.mjs),
reads the commit checked out in `working-directory`, where the CLI will run:

| Checked out | Ref spec | Reports |
|---|---|---|
| A merge whose second parent is `head.sha` and whose first parent is on `origin/<base.ref>`, which is what the merge ref is | `HEAD^1..HEAD` | What merging the pull request changes on the base branch commit it was merged into |
| `head.sha` itself | `<merge base>..head.sha`, the merge base of `head.sha` with `origin/<base.ref>` and `base.sha` | The pull request's own commits, without the base branch's commits it has not merged |
| Anything else | — | Exit 2 |

Both sides are written as full SHAs, so the report's header names the trees that were compared and
the rename map is collected between them.

The head row reads the base branch as the clone fetched it, `origin/<base.ref>`, beside `base.sha`.
`base.sha` alone is not enough: a pull request that merged the base branch after the event recorded
it has `base.sha` as an ancestor, so the merge base would be `base.sha` itself, and the comparison
would take in every base-branch commit up to the one merged. The merge base with the tracking ref is
the last base-branch commit the head contains. `git merge-base` compares the head with a merge of
both, so `base.sha` can only move the base forward: it decides when the base branch was rewritten
past it, and the step's log names whichever of the two decided. A `base.sha` the clone does not
have is left out. A clone with no tracking ref falls back to `base.sha` alone, with a `::warning::`
naming `origin/<base.ref>`, because the base branch's changes may then be charged to the pull
request; a tracking ref that is there but cannot be read stops the step instead.

The merge row checks the first parent against the same tracking ref: a merge of the head into
anything not on the base branch would report on a base the pull request does not have, and is
refused. A clone with no tracking ref skips that check, and the log says so.

Anything else is refused rather than guessed at, as a malformed event always was (both SHAs must be
full commit SHAs, and `base.ref` present). The report would name one tree and describe another. When
the checkout is a commit on the base branch, which is what a `pull_request_target` checks out by
default, there is no tree to name: the checkout holds none of the pull request's code, so the only
way out is to check out the pull request's head or merge ref. A `refspec` input skips the check and
is used as given: that is how a workflow names both sides itself (an earlier push's merge ref, a
commit the workflow made itself), and a head in it that is not the checkout is checked out apart. A shallow clone is refused too, and the refusal names
what is checked out before it says the clone is shallow: `aburi diff` refuses one anyway, and the
`fetch-depth: 0` it needs for the base worktree also gives this step the parents and merge bases it
reads.

The base branch under `pull_request_target` is refused, not given a fallback, because there is no
right one. A warning with an empty report would turn the misconfiguration into a green check.
Checking out the pull request's code is the fix, and it is the workflow's decision, not this
action's: under `pull_request_target` that code runs next to a writable token (§5.1). So the refusal
says the checkout is the base branch and points at a ref for `actions/checkout`.

The step runs after the toolchain setup, so the resolver uses the pinned Node when there is one, and
from `working-directory`, because the commit it reads has to be the one the CLI scans. Its body is
[`scripts/refspec-step.sh`](https://github.com/aburi-dev/Aburi/blob/main/packages/github-action/scripts/refspec-step.sh),
a committed script for the reason the resolvers are (§3.2). A step output ends at a newline and
`$(...)` strips only the last one, so it writes `value` only for a one-line answer, and the resolver
refuses a `refspec` input that spans lines. Any other outcome records its exit code as
`cli-exit-code` and stops the step (§4).

## 3. CLI resolution

Two modes, because two things are true at once: a pull request should be able to run Aburi with no
install step, and a plugin the config names has to be loadable.

### 3.1 `dlx`

`pnpm dlx @aburi/cli@<version>`. Nothing to install, and the version is pinned by the caller
rather than by this action's tag.

The pnpm it runs on is installed by `pnpm/action-setup`, which reads the root `package.json`'s
`devEngines.packageManager` and `packageManager` (the former first) and refuses a `version` input
that differs from a `packageManager` pin, down to the patch: a major such as `10` never equals
`10.12.1`. So the action passes `pnpm-version` only when the caller set it, or as `10` when the
repository pins no pnpm (`devEngines.packageManager` naming `pnpm` with a version, or
`packageManager` naming `pnpm@` with one; that action reads an empty version as no pin), and
otherwise passes nothing and lets that action install the pin. The repository's pin is what pnpm
would switch to anyway when it runs there, so honouring it costs the caller nothing. A
`pnpm-version` the caller set is passed as it is. Beside a `packageManager` pin it has to equal
the pin, since overriding that is not something `pnpm/action-setup` allows; beside a
`devEngines.packageManager` pin it replaces the pin, which that action does without a word.

This repository pins pnpm in `packageManager`, so `aburi.yml` runs the action under `cli: dlx` as
well, beside its `cli: workspace` gate: a toolchain step that refuses the pin fails that job.
That job installs nothing in the checkout, so it installs the published `lang-typescript`
beside it and names its file in a config of its own.

A plugin named **by package** is imported from the workspace's own `node_modules` first, and
from the CLI's location only when the workspace has none ([`config.md`](./config.md) §5.2).
Under `pnpm dlx` that location is the pnpm store, which holds nothing the consumer installs, so
a config naming plugins by package needs the workspace installed before the action runs, as it
does under `workspace`. With no install step it fails:

```
Failed to import plugin "lang-typescript" (resolved to "@aburi/lang-typescript"):
Cannot find package '@aburi/lang-typescript' in /home/runner/work/app/app or a directory above
it, nor where the CLI runs from (/root/.local/share/pnpm/store/v11/links/@aburi/cli/…/dist/)
```

A ref written as a **relative path** (`./plugins/x.mjs`) resolves against the workspace root,
and an **absolute path** names its file directly, so either loads with no install at all.

### 3.2 `workspace`

The `@aburi/cli` the project installed, resolved from `working-directory` and run on `node`. Its
plugins sit beside it in the same `node_modules`, so a config naming them by package works.

Resolution goes through Node's resolver — `require.resolve("@aburi/cli/package.json")` anchored at
the working directory, then `bin.aburi` from that manifest — and **not** through
`node_modules/.bin/aburi`, for two reasons:

1. **A workspace that builds its own CLI has no such link.** pnpm writes bin links at install
   time. If the bin file does not exist then (it is build output, and the build has not run), the
   link is skipped with a warning, and no later install recreates it: the tree is up to date by
   then, so `pnpm install`, `--force` and `pnpm rebuild` all no-op. This repository is that case.
2. **`pnpm exec` is not everyone's.** npm, yarn and bun projects have no such command, and
   resolving the package works for all of them.

The one arrangement it does not serve is Yarn PnP, which has no `node_modules` and needs
`yarn node` to load `.pnp.cjs`. `cli: workspace` exits 2 there; `cli: dlx` is the answer for a PnP
project whose config names no plugin by package.

The resolver is [`scripts/resolve-cli-bin.mjs`](https://github.com/aburi-dev/Aburi/blob/main/packages/github-action/scripts/resolve-cli-bin.mjs) —
a committed script rather than an inline heredoc, so that it can be run in tests, and plain `.mjs`
rather than built output, because a consumer references the action by path and nothing builds this
repository for them. Its contract:

| Outcome | stdout | stderr | Exit |
|---|---|---|---|
| Resolved | absolute path of the bin | — | 0 |
| `@aburi/cli` not resolvable from the working directory | — | one line, naming the directory | 2 |
| Manifest declares no `bin.aburi` | — | one line, naming the manifest | 2 |
| `bin.aburi` names a file that is not there | — | one line, saying it is build output | 2 |

Every failure is one line, because the caller renders it as a `::error::` annotation and the Checks
UI shows the first line of one. The existence check matters as much as the resolution: without it,
a missing build reaches the runner as the CLI's own `MODULE_NOT_FOUND` — exit 1, a *runtime* error
by §9, which sends the reader to look at their code rather than at their pipeline.

### 3.3 What this repository's own run does and does not prove

Aburi runs this action on its own pull requests with `cli: workspace`, and the root `package.json`
names `@aburi/cli` and `@aburi/lang-typescript` as workspace devDependencies for it: the first is
what the resolver finds at the repository root, the second so the plugin `aburi.json` names has a
declared provider here rather than one inherited from `@aburi/cli`'s own devDependencies.

Both are workspace links, so a green run here says the mode works against a linked checkout. It
says nothing about a consumer's install, where the manifest sits under
`node_modules/.pnpm/@aburi+cli@x/node_modules/@aburi/cli` and resolution walks up from there. That
path is covered by `test/resolve-cli-bin.test.ts`, whose fixtures are ordinary `node_modules`
trees, and not by CI here.

A pull request's run always carries its number, so the path with no pull request to comment on
(§5) never runs there. `ci.yml` runs it on each push to `main`, and by hand on any branch: the
action under `comment: true` with no `pr-number` and a `refspec` of `HEAD~1..HEAD`, failing the
job unless the diff exits 0 with `comment-id` and `comment-action` empty.

## 4. Exit codes and the check

The CLI's code is preserved end to end: 0 clean, 1 runtime error, 2 input error, 3 a `--fail-on`
gate or a plugin error. The action's own input errors, a ref spec it cannot read from the checkout
(§2.1) and a failed CLI resolution are 2, the same code for the same reason — the caller has to
change something.

The step that runs the diff does not fail on a non-zero code; it records it and lets the comment
step run first, because a tripped gate is precisely what the reviewer needs to read. The final step
propagates it, and runs under `if: always()`: a composite action stops at its first failing step,
so without that a 403 in the comment step would end the job on an API error and never report the
gate.

That final step also sets the `cli-exit-code` output, so a failure always surfaces as a number,
including to a caller that runs the action under `continue-on-error` and gates on the output. Each
step that can stop the action before the diff records its own code, and the final step passes on
the diff's or, failing that, the stopping step's. None recorded means a setup step failed: that is
1, with an annotation, rather than an empty output that reads as a pass. Its body is
[`scripts/exit-code-step.sh`](https://github.com/aburi-dev/Aburi/blob/main/packages/github-action/scripts/exit-code-step.sh).

The comment step is skipped for exit 1 and 2, where `diff.md` is missing or partial and an ENOENT
from the upsert would bury the real failure. Exit 3 alone does not say a report exists, since a
plugin error exits 3 before anything is written, so the step also needs a non-empty
`diff-md-path`, and the diff step sets one only for a file that is there after the CLI returns
([`scripts/report-paths.mjs`](https://github.com/aburi-dev/Aburi/blob/main/packages/github-action/scripts/report-paths.mjs)).
That check means "this run wrote it" because `aburi diff` removes the reports an earlier run left
before it compares anything. A path it does set is absolute, resolved from `working-directory`, so
an absolute `output-dir` reaches the comment step as itself. A resolved path holding a line break,
which a working directory can still bring after the input check, sets no path and fails the step
with exit 1: each line the script writes is a `$GITHUB_OUTPUT` entry, so such a path would add one.

## 5. The comment

One comment per pull request, found by the marker `<!-- aburi:diff-comment -->` and rewritten in
place, so a pushed branch does not accumulate a column of reports. A body identical to what is
already there is left alone (`unchanged`), which keeps a re-run from notifying everyone again.

The pull request is `pr-number`, or the one the event carries. A `push`, `schedule` or
`workflow_dispatch` run names both sides in `refspec` and carries no pull request, and a clean diff
there is not a failed job: with no `pr-number` the comment step is skipped and a `::notice::` says
the report was not posted, naming `pr-number` and `comment: false`. `comment: true` therefore means
"comment on the pull request there is", not "fail when there is none".

The step's outputs say what it did: `comment-id`, the comment's numeric id, and `comment-action`,
`created`, `updated` or `unchanged`. Both are empty when no comment was written — under
`comment: false`, when the step was skipped (§4), when there was no pull request to comment on, and
when the upsert failed — which is how the fork hand-off of §5.1 tells "nothing posted" from a
comment that is there.

The comment meant is the one Aburi wrote: its body opens with the marker, and its author is the
account the token posts as. A personal token names that account through `GET /user`; an
installation token (the default `github.token`, or a GitHub App's) is refused there and posts as a
`[bot]` account, so under one any bot's comment that opens with the marker is taken. A person's
comment is never rewritten, whether it quotes the marker in a code span or opens with it, as a
fork's author could post one before the `workflow_run` companion (§5.1) runs. Both writers put the
marker first, even in a report that quotes it further down.

The upsert itself is [`scripts/upsert-comment.mjs`](https://github.com/aburi-dev/Aburi/blob/main/packages/github-action/scripts/upsert-comment.mjs),
a committed dependency-free script rather than an inline `actions/github-script` block, for the
reason the CLI resolver is a script too — it can be run in a test — and for one the resolver does
not have: a second caller runs it (§5.1), and an inline block cannot be called from a workflow.
Its input is environment only — `GITHUB_TOKEN`, `GITHUB_REPOSITORY`, `PR_NUMBER`, `MARKDOWN_PATH`,
and `GITHUB_API_URL` for Enterprise Server — because on a fork's pull request the Markdown names
symbols that pull request declares, and a body on a command line is one quoting mistake from being
run. `src/comment.ts` is the same flow as a library, for importers, and the two write the same marker.

### 5.1 A pull request that cannot comment for itself

A fork's pull request carries a read-only `GITHUB_TOKEN` regardless of the workflow's `permissions`
block, and so does Dependabot's — whose branch lives inside the repository and therefore passes any
`head.repo` check. No input to this action changes that: `pull_request` decides the token's scope
before any step runs.

Widening it is the wrong fix. `pull_request_target` would run with a writable token in the base
repository's context, and `aburi diff` has to analyse the head — which on a fork is code the
contributor controls. The report is not worth handing out write access to produce.

So the work splits across two workflows, which is what this repository does:

| | Runs as | Does |
|---|---|---|
| [`aburi.yml`](https://github.com/aburi-dev/Aburi/blob/main/.github/workflows/aburi.yml) | `pull_request`, read-only on a fork | Analyses the head, gates the check, uploads `.aburi/`, but for the extraction cache in `.aburi/cache/`, as the `aburi-diff` artifact, hidden files included since the directory is one |
| [`aburi-comment.yml`](https://github.com/aburi-dev/Aburi/blob/main/.github/workflows/aburi-comment.yml) | `workflow_run`, base repository | Downloads that artifact and upserts the comment |

Three things make the second half safe to give a writable token:

1. **It executes nothing from the head.** It checks out the default branch, sparsely, for the
   upsert script alone, and reads the report as data.
2. **The pull request number comes from the event.** A fork's pull request can edit `aburi.yml`,
   and so decide what its run uploads; it cannot edit the head repository and branch GitHub
   records for that run. The number is resolved by listing open pull requests for
   `<head owner>:<head branch>` and matching `head.sha` — never read out of the artifact, which
   would let a crafted upload address a comment to a different pull request. When no open pull
   request is at that SHA the branch has moved on since the analysis ran, and a single open pull
   request on it is still unambiguous: it gets the report, one push stale, with a `::warning::` and
   a line at the top of the comment naming the commit it actually describes. Several, and none of
   them at that SHA, is a guess: the job fails rather than picking one.
3. **Nothing from the artifact is interpolated.** `${{ }}` of artifact content is pasted into the
   shell before bash sees it; the report reaches the script as a path in the environment.

The report body is still written by a run the contributor's branch configured, exactly as their
pull request description is. What the split buys is that this is the whole of their reach.

Which half comments is decided once, in `aburi.yml`, and travels in the artifact as a
`comment-pending` file. The companion posts when that file is there and exits when it is not. The
alternative — re-deriving the decision against a `workflow_run` payload — is a second copy that can
disagree with the first, and the way it disagrees is that nobody comments at all.

The decision is the **outcome**, not the permission: the marker is written when the analysis run
finished with no comment of its own, which is `comment-id` empty — the action was told not to post
(`CAN_COMMENT` false), or it tried and was refused. Keying on `CAN_COMMENT` alone would leave a
403, a rate limit or a `fetch failed` with no marker, and the companion would read that absence as
"a comment is already there" and say so in green, on a pull request that has none. The same test
gates the notice that run writes, so the two can never describe different runs, and the same
`cli-exit-code` arm as the action's own comment step keeps a partial report from being handed on.

Two properties of `workflow_run` are worth knowing before editing that file. GitHub runs the copy
on the **default branch**, so a change to it takes effect when it merges, not on the pull request
that makes it — and it produces **no check on the pull request**: the comment appearing is the
signal, and a failure shows up in the Actions tab.

`aburi-comment.yml` is this repository's own configuration rather than a template: its checkout
takes the upsert script from the repository the workflow lives in. A consumer's copy needs
`repository: aburi-dev/Aburi` and a pinned `ref:` on that step — which adds a line to the argument
above, since it runs third-party code in the privileged half — and
[`packages/github-action/README.md`](https://github.com/aburi-dev/Aburi/blob/main/packages/github-action/README.md)
carries that recipe. A consumer who does not want the second workflow at all can keep
`comment: false` on fork pull requests and read the report from the artifact; the diff and the gate
run either way.

### 5.2 The size the comment has to fit

GitHub rejects a comment body over **65536 bytes** with a 422 and posts nothing at all. The report
is roughly 210 bytes per symbol, so a pull request adding about 310 symbols reaches it — and the
run that loses its comment is the large refactor, the one most worth reading.

So the action renders the report to fit rather than discovering the ceiling at the API: it passes
`--max-bytes 65507`, which is the 65536-byte limit less the 29-byte marker line the upsert
prepends. The projection meets that least important first: it keeps sections most important
first at their smallest, a section of whole symbols as a name-and-location list, drops a section
only when it cannot fit even beside every more important one cut that far, and then grows the
lists back to full entries from the top. The report says at the top which sections it shortened
and which it dropped ([`markdown-projection.md`](./markdown-projection.md)
§6.4). `diff.json` is not capped, and when the cap changed the report the CLI writes the uncapped
Markdown beside it as `diff.full.md`, which the note names: an upload of the output directory, as
`aburi.yml` does with its `aburi-diff` artifact, keeps everything the comment could not.

The budget is `ABURI_COMMENT_BODY_MAX_BYTES` in `src/comment.ts`, and
`scripts/resolve-diff-flags.mjs` copies the number as its `DEFAULT_BUDGET`, the value an empty
`max-bytes` (the manifest's default) stands for: a marker of a different length moves the budget,
and a script still passing the old one is either 29 bytes short or 29 bytes over.

The decision lives in [`scripts/resolve-diff-flags.mjs`](https://github.com/aburi-dev/Aburi/blob/main/packages/github-action/scripts/resolve-diff-flags.mjs)
rather than in a branch inside the step, for the reason the CLI resolver does (§3.2): a `run:`
block is never executed by a test, so everything a test can say about one is spelling. Dropping a
guard from it would leave CI green and break every run — and the failure here is the quiet kind,
an oversized report and a comment that never posts. The script decides `--source-url` (§5.3) as
well, from the same `diff --help`, so the step starts the CLI once to ask rather than once a flag;
it writes the arguments one to a line, and the step adds each to the command.
`test/resolve-diff-flags.test.ts` runs the script as a process, against CLIs that do and do not
carry each flag and one that cannot start.

Four details are deliberate:

- **The cap applies under `comment: false` too.** That is the mode a fork's pull request runs in
  (§5.1), where the Markdown travels as an artefact for the companion workflow to post. A cap that
  keyed on `comment` would leave that file oversized and move the 422 onto the one pull request
  whose author cannot see the companion's log.
- **The flag is probed for, not assumed.** `version` pins the CLI while this action is referenced
  by ref, so an older CLI under a newer action is the documented arrangement, and an option that
  CLI has never heard of would fail every such run at argv parsing. The script asks
  `aburi diff --help` first and, finding nothing, warns and renders uncapped — which is what that
  CLI did anyway. The warning names both upgrade routes, because `version` means nothing under
  `cli: workspace`.
- **A probe that could not run is not a missing flag.** A registry outage, a typo in `version`, an
  EACCES on the store and a CLI that crashes at startup all exit non-zero, and reporting them as
  "this CLI has no `--max-bytes`" would name a cause nothing established. They get their own
  warning, carrying the first line the probe wrote and naming every flag the run goes without. The output is captured rather than piped into
  `grep`: `grep -q` closes the pipe at its first match, and an older `@aburi/cli` exits 1 on the
  `EPIPE` of its next write, which under `pipefail` turns a successful match into a failed
  pipeline once the help text outgrows the pipe buffer.
- **`format: json` caps nothing.** That run writes no `diff.md`, so there is no document to fit
  and no reason to spend a probe: the script reads `format` and passes no flag. The CLI says the
  same thing from its end, with a warning rather than an error, so a caller that passes
  `--max-bytes` without consulting `format` is not failed for it.

### 5.3 Links to the source

Every `file:line` in the report, and each line of a move's route, is a link to that line on the
repository's GitHub, so a reviewer lands on it rather than searching the pull request's file list
for it. The lines inside a diff block, `base L<n>` included, are not: a code block holds no
Markdown. Nor are an entry's rule, effect and call lines, which sit under its linked **File**
line, nor any location of a report the comment's budget made drop its links (below). The action passes
`--source-url <server>/<owner>/<repo>/blob/{commit}/{path}#L{line}`
([`cli-spec.md`](./cli-spec.md) §6.9), the server and repository being the workflow's own
(`github.server_url`, `github.repository`). The CLI fills in each side's commit, which it resolved
from the two SHAs the action named (§2.1): a removed Symbol, and every location the report marks
as the base's, links into the base commit, and the rest into the head. The head of a plain
`actions/checkout` of a pull request is its merge commit, which GitHub serves under the
repository's own URL like any commit of `refs/pull/*`; a fork's head commit is served there too.
GitHub makes that commit again whenever the base branch moves, and keeps no promise to serve the
old one, so the head links of a comment the action has not rewritten since can stop resolving:
the next run rewrites the comment with the new merge commit's links.
`{path}` is the path the IR holds, from the workspace root, which is the checkout's top level
whatever `working-directory` says, so it is the path the repository serves the file under.

A link costs about 130 bytes, so a report near the comment's budget (§5.2) is rendered without
them before any section is shortened, and the note says so
([`markdown-projection.md`](./markdown-projection.md) §6.6). `diff.full.md` keeps the links.

`source-links: false` passes no flag, and the report keeps plain locations. The decision lives in
`scripts/resolve-diff-flags.mjs` beside `--max-bytes`'s (§5.2), and probes for the flag in the
same `diff --help`, with one difference: a CLI without `--source-url` passes no flag and says
nothing. Plain locations are what that CLI wrote anyway, and a warning on every run of a pinned
older CLI would be noise. A probe that could not run is not that CLI, and its warning names
`--source-url` among the flags the run goes without, so a report that comes out unlinked when
the run itself succeeds leaves a trace. `format: json` writes no `diff.md` and spends no probe.

Both ends of the upsert still measure before they write — `scripts/upsert-comment.mjs` with exit 2
and a one-line annotation, `upsertPullRequestComment` by throwing. Neither can re-render a finished
document, and cutting the string would post half a `<details>` block; what they can do is say which
file is how large, and which flag makes a smaller one, instead of relaying a 422 that never
mentions size.

## 6. Annotations

The comment is the overview, and on a large pull request it is the capped one (§5.2): a reviewer
reading the code in the Files tab sees nothing from Aburi at the line they are on. `annotations`
puts the report's entries there as well, the comment staying where it is. `check` writes them as
the annotations of a check run, which GitHub shows in the pull request's Checks tab and beside the
code in its Files tab; `review` as the line comments of a review, which a reviewer can answer.
`none`, the default, posts neither.

### 6.1 What is annotated

The entries are the CLI's, not the action's, for §1's reason: `aburi diff --annotations` writes
them as `annotations.json` ([`cli-spec.md`](./cli-spec.md) §6.10) — every API, logic and Type
change, an added Symbol a framework calls or that has effects, and a removal that duplicates
nothing, each with what changed in the words the report notes a changed callee with, the report's
diff lines and the commit each side was read from ([`markdown-projection.md`](./markdown-projection.md) §6.7). The action passes the flag
whenever `annotations` is not `none`, under any `format`, and probes for it in the same
`diff --help` as `--max-bytes` (§5.2): a CLI without it gets a warning naming both upgrade routes,
and nothing is posted. The one thing the action adds is how loud an entry is: an API change and a
removal, which can break a caller, are a `warning`, and the rest a `notice`.

### 6.2 The commit and the lines

A line number is a line of one file at one commit. The report's head, on a `pull_request` run, is
the merge commit the checkout holds (§2.1), and GitHub shows annotations and review comments on the
pull request's own head, `pull_request.head.sha`: the commit they are posted on, or the report's
head on an event that names none. In a file the base branch has also changed since, the two hold
different lines, and an entry placed by the merge's numbers would sit on other code.

So the entries are placed before they are posted, by
[`scripts/place-annotations.mjs`](https://github.com/aburi-dev/Aburi/blob/main/packages/github-action/scripts/place-annotations.mjs),
which compares blobs, not text: a head entry is placed at its lines when the commit it is posted
on holds the file the report read at its head, byte for byte. A removal is on the base side,
which a check run has no place for, so it is placed only in a review, whose left side is the
pull request's merge base with its base branch, and only when that commit holds the file the
report read at its base. Every other entry is placed nowhere, and stays in the run's summary
(§6.3) or is counted in the review's body (§6.4), the report listing it either way. The script
writes what it placed as `github-annotations.json` beside `annotations.json`, the
`annotations-path` output, and is git alone, so it runs where the commits are: the clone that
`fetch-depth: 0` (§2.1) already gives the diff. A commit the clone lacks is exit 2, naming it.

The steps run only after a report was written: under `annotations` other than `none`, with an
`annotations-path` from the diff step and its exit code 0 or 3, as the comment step's guard
(§4). A placement or a post that fails fails its step and so the job, as a failed comment does,
and `cli-exit-code` stays the diff's.

### 6.3 A check run

[`scripts/post-annotations.mjs`](https://github.com/aburi-dev/Aburi/blob/main/packages/github-action/scripts/post-annotations.mjs)
creates one check run per run on that commit, named `Aburi annotations`, or
`Aburi annotations (<working-directory>)` when the action runs elsewhere than `.`, so two
directories' runs are told apart. A push gets a run on its own commit, and a re-run of the same
commit another under the same name. `neutral` is the conclusion whatever the entries say, because
the gate is `fail-on`'s (§1): a red annotation run would be a second gate nobody set. Branch
protection counts `neutral` as passing, so the name must not be one a rule requires, nor the name
of the job that runs the action, whose check it could stand in for.

Each placed entry is an annotation at the Symbol's first line, its declaration, titled
`<heading>: <name> (<kind>)` and holding the summary, the callers and entry points, and the diff
lines. The API takes 50 annotations a request, so a run with more is created with the first 50,
`in_progress`, and the rest are added 50 at a time, the last request completing it. A request
that fails on the way completes the run with what it holds, its summary saying how many of the
annotations it has and why the rest are missing, so the pull request is not left with a check
that never finishes; the step fails, naming the run, and `annotations-id` is its id. A title over
255 characters and a message over 64 KiB are cut with `…`. The summary says how many entries were
annotated and lists the ones placed nowhere, as many as its 65535 characters hold, and how many
more the report has.

Writing a check run takes `checks: write` and an installation token — `github.token` or a GitHub
App's. GitHub refuses one to a personal access token, and the error says so.

### 6.4 A review

A review needs a pull request, which the event or `pr-number` names as for the comment (§5); a run
with neither posts nothing and says so in a `::notice::`. Runs end in any order, and one placed at a
head the pull request has been pushed past would comment that head's lines on the newer diff and
take the newer run's comments down, so the script reads the pull request first and, when its head is
not the commit the entries were placed at, posts and removes nothing, with a `::notice::`. Its
comments can sit only on lines the pull request's diff shows, so the script reads each file's patch
from the pull request's file list and comments on the first line inside the Symbol's lines that the
diff shows on its side: an added or unchanged line on the right for a head entry, a deleted one on
the left for a removal. A renamed file is found by the name its base had. An entry with no such line
— the Symbol changed through something outside its own lines, or a file past the 3000 the list
returns or with no patch — is counted in the review's body and not commented, apart from the entries
placed nowhere (§6.2), which the body counts on their own. A comment is held to GitHub's 65536
bytes, as the comment of §5.2 is: the diff lines that do not fit are counted in their place. The
name, the callers and the entry points are written as code, since GitHub reads a comment as
Markdown: an entry point `@Cron Jobs.sweep` written bare mentions the account `Cron`, and two routes
ending in `/*` set what is between them in italics. A check run's message is plain text and holds
them as they are.

Each comment opens with a marker, `<!-- aburi:annotation <directory> <side>:<Symbol id> -->` (the
`working-directory` and the key, each URI-encoded), and the next run matches its own comments by
directory, key, file, side and line, own by the author rule of §5. The directory keeps two
`working-directory` runs on one pull request apart: under an installation token every bot comment
passes that rule, and each would otherwise take the other's comments for its own stale ones. A
comment still standing where it was is kept, and rewritten in place when its text changed; a new
entry, or one now on another line, is a new comment; and a comment no entry matches any longer — a
change undone, a Symbol whose lines moved, or a comment GitHub marked outdated — is deleted after
the new review, if there is one, is posted, unless someone replied to it, since that conversation is
the reviewer's. A comment someone deleted meanwhile is no failure: a rewrite of it is posted as a
new comment, and its deletion is done already. A failure after the review is posted names the
review, and `annotations-id` is its id. The new comments go in one review, `COMMENT`, never an
approval or a request for changes, its body opening with `<!-- aburi:annotations -->`; a run with
nothing new posts no review, so an unchanged push notifies nobody. Writing a review takes
`pull-requests: write`.

Every request, `GET /user` included, waits out a rate limit that lifts within a minute, as a
burst of rewrites can draw: the seconds `retry-after` gives, the primary limit's reset when
`x-ratelimit-remaining` is `0`, or a minute for a 403 that says it is a secondary limit and names
no wait, as GitHub asks; up to three times. A limit that lifts later fails the step rather than
hold the job, a primary one being up to an hour from its reset.

### 6.5 A pull request that cannot post for itself

A fork's pull request has the read-only token of §5.1, and neither a check run nor a review can be
written with it. `post-annotations: false` keeps the placing and leaves the posting:
`github-annotations.json` is in the output directory the analysis run uploads, and the
`workflow_run` companion runs `scripts/post-annotations.mjs` on it with its writable token, the
pull request resolved from the event as for the comment. Placing has to happen in the analysis
run, which has the commits; the companion has none of the pull request's.

The file is the contributor's to write, as the report is (§5.1), and two things in it would reach
beyond their pull request if the companion took them from it: the commit the run is created on,
and the run's name. So the name is the companion's, derived from `WORKING_DIRECTORY` in the
environment and never read from the file, and `HEAD_SHA` is required: the companion passes the
pull request's head, `workflow_run.head_sha`, and a file placed at any other commit is refused,
exit 2, and nothing is posted. The action's own post step passes the commit its place step placed
at, so no caller can leave the check out. Every entry is checked before anything is posted — its
fields' types, and lines that start at 1 and do not run backwards — and one that fails is refused,
exit 2, naming its index; nothing in the file decides how long the script runs. The rest of the
file is text on the contributor's own pull request.

## 7. The extraction cache across runs

`aburi diff` keeps the extraction cache under its output directory
([`cli-spec.md`](./cli-spec.md) §14.3), which a fresh runner starts without. The action does not
restore or save it itself: where a run's cache is kept, and for how long, is the workflow's to
decide, and a step the action ran on the caller's behalf would spend their cache storage without
their say. The caller restores it before the action and saves it after, under a key per commit with
the restore key as its prefix, so a run takes the latest cache its branch, or the branch the pull
request targets, saved:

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

The path is `<working-directory>/<output-dir>/cache`. The save step runs whatever the gate
decided, since `actions/cache`'s own post step saves only from a job that succeeded, and is skipped
only where the restore found this commit's key itself, as a rerun does: that key is already saved,
and saving it again only warns that it exists. Nothing the action reports depends on it: a cache restored from
another branch, from older code, or not at all changes only how long the run takes
([`performance.md`](./performance.md) Rule PF-21). The recipe holds under `cli: dlx` too, whose CLI
is installed afresh on each run, since an entry names the code that wrote it by content rather than
by where it is installed (Rule PF-23).

