# Public-repository benchmark

Runs `aburi scan` and `aburi diff` against pinned commits of ten public
repositories and records both what it cost and what it produced.

The [reference corpus](../perf-1k/README.md) of
[`docs/design/performance.md`](../../docs/design/performance.md) measures one
shape deliberately: 1,200 similar small files, which is the shape the worker
pool exists for, held to absolute thresholds. Public repositories measure the shapes nobody
designs for — a generated file thousands of lines long, a workspace Aburi splits
into 113 components, a wall of `.tsx`, decorators on every class — and they are
the only way to find out whether Aburi extracts anything sensible from code it
has never seen. So the two benchmarks answer different questions and neither
replaces the other.

Every repo therefore yields two kinds of number:

- **Cost** — wall time, peak RSS, files per second.
- **Outcome** — files parsed, symbols kept and dropped, calls resolved, files
  lost and why. A scan that skips half the workspace is fast for the wrong
  reason, and the timing column alone cannot say so.

The call count is split by where the calls are made. A test file's `<module>`
Symbol holds the calls of its `describe` and `it` bodies, which are most of a
repository's calls (about nine in ten on `express` and `hono`) and so most of the
time a scan spends resolving them; **In test files** says how many.

## Running it

```bash
pnpm build                                  # the harness runs the built CLI
node benchmarks/public-repos/run.mjs        # every repo, 1 warmup + 3 measured runs
```

| Flag | Meaning |
|---|---|
| `--only <ids>` | Comma-separated repo ids from `repos.json` |
| `--runs <n>` | Measured scan runs per repo (default 3; the report quotes the median) |
| `--warmup <n>` | Discarded runs before measuring (default 1 — the first run pays the page-cache miss) |
| `--no-diff` | Skip the `aburi diff base..head` measurement |
| `--work-dir <path>` | Where clones live (default `$TMPDIR/aburi-bench-work`) |
| `--previous <results.json>` | A previous sweep's results file, whose medians the report compares with across runners |
| `--baseline <aburi checkout>` | Another built Aburi checkout, measured beside this one on this machine (see below) |
| `--baseline-failed <commit>` | The commit a `--baseline` checkout could not be built at; the report says the same-runner comparison was not measured |
| `--fail-on-growth <percent>` | Exit 1 when a scan's median wall time or median peak RSS is more than this much above the `--baseline` build's, or a repository could not be compared (needs `--baseline`) |
| `--fail-over-rss <MiB>` | Exit 1 when any measured scan run or the diff of this build peaks over this many MiB, whatever the baseline did, or could not be measured |

Every flag value is checked before the build and the clones are paid for, a
`--previous` file's shape included, and an `--only` id `repos.json` does not carry
is an error rather than a filter: a sweep that quietly measured one repository
where two were asked for is not the sweep in the report header.

Results land in `results/<date>.json` (every sample and every counter) and
`results/<date>.md` (the tables worth reading), rewritten after each repository
rather than once at the end.

The work directory must sit **outside** this repository. A clone below it
inherits Aburi's own `pnpm-workspace.yaml` as its workspace root, and the scan
then measures the wrong tree; the harness refuses rather than reporting that
number.

The first run fetches ~130 MB and leaves a ~800 MB work directory once the
ten trees are checked out. Clones are `--filter=blob:none`
rather than `--depth 1` because `aburi diff` refuses a shallow repository — it
needs the base ref's history — while a partial clone keeps every commit and
fetches only the blobs a checkout touches. Reruns reuse the clones.

## What the harness does per repo

1. Check the clone out at the pinned `base` and then at `head`, and `git clean -xfd`
   it — keeping `.aburi/` and `aburi.json`, which are the harness's own and have to
   outlive the checkout. Checking the base out first fetches its blobs into the
   partial clone, so the measured diff never waits on the network.
2. Run `aburi init` (measured) and keep what it detected.
3. Rewrite the detected plugin refs to `file://` URLs for this checkout's built
   plugins. A benchmark clone has no `node_modules`, and installing the workspace
   into ten unrelated repositories would cost more than the measurement and risk
   measuring a published version instead of the working tree.
4. Run `aburi scan --no-timestamp` `--warmup` + `--runs` times, emptying the
   output directory before each run, the extraction cache in it with it, so every
   run extracts every file, and hashing the IR each measured run wrote.
5. Read the IR for the outcome counters. Calls, Resolved and Resolved % count the
   code the repository's authors wrote: the calls of a file the scan marks generated
   ([`ir-schema.md`](../../docs/design/ir-schema.md) §5.9), such as a committed
   registry a build script writes, are counted under Generated calls instead, since
   one such file can hold more calls than the code around it. Reachable leaves out
   of those authored calls the ones the scan buckets `external`
   ([`call-resolution.md`](../../docs/design/call-resolution.md) §8.1): a package's,
   a global's, or a member no declaration the calling module can hold a value of
   names. Resolved % of reachable is Resolved over Reachable, the share of the calls
   that could reach workspace code that do. It is an estimate that errs both ways,
   since the bucket goes by names: a member the workspace assigns without declaring a
   Symbol for it is left out of Reachable too, and a member name an exported
   declaration shares with a built-in (`get`, `find`) keeps unrelated calls of that
   name in it, as does every name of a module that marks no export, which may
   publish it through `module.exports`.
6. Run `aburi diff <base>..<head>` once, with `--config` pointing at the
   rewritten config — the base ref is scanned inside a throwaway `git worktree`
   where the harness's untracked `aburi.json` does not exist, and without it the
   base scan aborts with `No language plugin is configured` (exit 2). The size of
   the `diff.md` it writes, which has no size cap, goes in the Diff table: a report
   over the 65,507 bytes the GitHub Action posts by default reaches a pull request
   shortened, and the timing columns cannot show a report that grew.

With `--baseline`, the baseline build runs `aburi init` first, into a config of
its own beside the clone (`<work-dir>/<repo>.baseline.json`) pointing at its own
plugins, and writes its IRs beside the clone too (`<work-dir>/<repo>.baseline-out/`),
so neither build's IR sits in the tree the other scans. Step 4 then runs each build
once per round after the same warmup, and flips which goes first every round —
baseline, this build, this build, baseline — so a page cache that warms or a
neighbour that wakes through the sweep does not favour the build that always ran
second. The baseline's IR hashes are checked against the ones `--previous` recorded
for the repository at the same head, which says whether that commit still writes
the IR its own run wrote; where that run recorded no single IR, the report says n/a.

Step 6 runs this build's diff and then, when every baseline scan counted, the
baseline's. Each is a single run, back to back, so the diff's same-runner change is
far noisier than the scan median's. A failed scan of this build ends the repository
there, the baseline's numbers with it, since there is nothing left to compare them
with. A fault on the baseline's side, in its own runs or in the harness around them,
is recorded against the baseline alone and leaves this build's numbers standing.

Each measurement runs in its own process (`bench-child.mjs`) so
`process.resourceUsage().maxRSS` reports the peak RSS of that run alone. The
timing brackets `runCli` only, which leaves Node's own ~40 ms startup out of every
number — no number here includes it.

One repository's crash cannot end the sweep, on either side of that boundary: the
child process contains a crash inside a measured invocation, and the sweep catches
everything around it — a clone that will not check out, an IR that will not parse
— as a fault against that repository alone.

A run counts as a measurement only if it produced a measurement line, its process
then exited 0 or 3 rather than crashing, hanging or being killed after the line,
and it wrote an IR of its own. Exit 3 is a *completed* run whose workspace was not
clean (`cli-spec.md`) and its numbers are real, so the report prints the exit
code rather than a verdict, and every run's (`0/3/0`) when the runs disagree. Anything else has no number to record, and reporting
it as one is the failure mode the removal of the IR before each run exists to
prevent.

`--no-timestamp` removes the only intentionally varying field in the IR, so the
hashes of two runs over an unchanged tree must match. That is the single-threaded
form of performance.md Rule PF-11; once the worker pool lands, the same
equality across `--concurrency` values is the check that matters. A single
measured run compares nothing, and the report says `n/a` rather than a tick.

`report.mjs` and `args.mjs` hold every decision this makes without touching the
disk — which flags and repositories a sweep accepts, what a run is allowed to
claim, and how a sweep renders — and `test/` checks them, including that every
committed sample in `results/` still renders to its committed report.

## The `no-match` census

`census.mjs` draws the sample in [`no-match/`](./no-match/README.md) for
classifying by hand, prints its tables (`shares`) and re-checks it against a
later scan (`check`). The sample says how much of the `no-match` bucket a rule
without types would settle and how much needs type information. `draw` and
`check` scan the clones `run.mjs` keeps at the pins in `repos.json`, while
`shares` reads `sample.json` alone and needs no build. The parts that touch no
disk live in `census-report.mjs`, which `test/` checks.

## The pinned commits

`repos.json` pins `head` for every repo and `base` at `head~50`, which gives
`aburi diff` a real change set to project rather than a handful of commits.
Numbers are only comparable within one pin — changing an entry is a documented
event, and the results file records the commit each run measured. It also
records the Aburi commit the sweep ran at (`commit`), and `dirty` when the working
tree differed from it, since the package version spans many commits. That is `HEAD`
when the sweep starts, not the commit `packages/cli/dist` was built from, so a local
sweep should build and run at the same checkout, as the workflow does.

## Running it on a schedule

The `Benchmark` workflow runs the whole sweep on the first of each month, and on
demand from the Actions tab (`--only` and `--runs` are inputs). It builds the CLI
from the commit it runs on, keeps its work directory in the runner's temporary
space, uploads `results/` as an artifact, and opens a pull request holding the new
`results/<date>.{json,md}` with the rendered tables as its body.

`ubuntu-latest` does not pin a CPU, and `node-version: 24` does not pin a minor
release, so a wall time compared across runs moves with the runner as well as the
code. The workflow therefore reads the newest `results/*.json`, checks the commit it
recorded out into a worktree, builds it, and passes both to the sweep (`--previous`,
`--baseline`). The report's **Against the previous run** section then gives two
changes per repository: the same-runner one, previous commit → this commit on this
runner, which is the code's; and the across-runners one, the previous run's numbers →
this run's, labelled as crossing runners and naming both CPUs and Node versions. A
previous results file that records no commit leaves the sweep comparing across
runners only. So does a baseline that fails to build, and then the run carries a
warning and the report says the same-runner comparison was not measured
(`--baseline-failed`) rather than dropping its columns unexplained.

When the sweep has a baseline it runs with `--fail-on-growth 20`: after the pull
request with its results is opened, the workflow fails if any repository's scan took
more than 20% more median wall time or median peak RSS than the previous commit's on
the same runner, and the report's **Growth limit** section names each one. The limit
reads the same-runner numbers alone, since the across-runner ones move with the CPU.
Peak RSS is compared on the median of the measured runs because a pooled scan's peak
moves with how its workers' heaps happen to overlap, by more than the limit from one
run to the next on the same code.

A relative limit cannot see a cost its baseline already carries, so every sweep, with
a baseline or without, also runs with `--fail-over-rss 2048`: any measured scan run
or diff of this build that peaks over the 2 GiB budget in
[`performance.md`](../../docs/design/performance.md) fails the workflow, and the
report's **Peak RSS budget** section names it. The budget reads the highest run, not
the median: it bounds what any one run may take, and one run over it is the breach.
A repository this build could not scan, and a diff that printed no measurement, fail
it too: a process V8 ends for want of memory prints none, so the worst breach arrives
as a failure rather than as a peak.

The report's run line and its across-runners comparison give each runner's physical
cores beside its processor count, where the platform says (the distinct
`thread_siblings_list` of the online processors on Linux, `sysctl hw.physicalcpu` on
macOS): four processors that are two cores' hyperthreads do not give a pool four
cores' worth of workers.

A pull request that touches `packages/`, this harness, the lockfile or the workflow
runs the same checks on `express` alone: it builds the pull request's base in a
worktree, scans `express` five times on each build after a warmup, interleaved, and
fails over 20% or over 2 GiB. `express` scans in under two seconds, so the check costs
a few minutes rather than the sweep's forty, and the rendered report is the job's
summary.

The pull request is where the reading happens. The counters are what carry across
runners, and the same-runner column is what separates the code from the hardware;
the workflow does not decide what a move means. The pins in `repos.json`, and
measuring both commits on one runner, are what keep the comparison honest; a pin
does not change without a reason written down.
