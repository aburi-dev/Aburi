# Reference corpus benchmark

Generates the reference corpus of
[`docs/design/performance.md`](../../docs/design/performance.md) §2 and holds
`aburi scan` on it to the absolute thresholds of PT1: a median wall time of at
most 30 s and a peak RSS of at most 2 GiB, at `--concurrency 4` on a 4-core
runner.

The [public-repository benchmark](../public-repos/README.md) answers a
different question. It measures code nobody designed for Aburi, and it holds
the wall time only to growth against the base build on the same runner, so a
slow regression that never grows 20% in one pull request, or a scan whose wall
time was over the threshold to begin with, passes it; peak RSS it holds to the
2 GiB itself as well. This one holds both to the thresholds themselves, on a
workload whose shape is fixed.

## The corpus

`corpus.mjs` writes it from templates, so the same seed gives the same bytes on
every platform and nothing is vendored:

| | |
|---|---|
| Files | 1,200 `.ts` and `.tsx` files, plus a `package.json` for the workspace and one for each Component |
| Components | 8 npm workspaces of 400, 190, 150, 140, 120, 90, 60 and 50 files: the largest is 3.1× the median |
| Mix | 30% NestJS controllers, 30% React components, 40% plain modules (a store per feature, a shared utility per ten files) |
| Tokens | 815 a file on average, counted as the leaves of the tree-sitter tree |
| Frameworks | Every Component's `package.json` depends on `@nestjs/core` and `react`, so detection finds both in each |

Each feature is a store module, the NestJS controller that serves it and the
React panel that lists it. The controller and the panel each import the store,
and the store a shared utility, so the scan resolves calls across files and
both framework plugins classify what they own. The tests pin the shape: the
file count, the Component sizes, the 3:3:4 mix in every Component and a clean
parse of every file at 815 tokens on average. A scan of a smaller corpus of the
same shape (80 files) passes every check below that the run makes of the full
one.

## Running it

```bash
pnpm build                                  # the harness runs the built CLI
node benchmarks/perf-1k/run.mjs             # 1 warmup + 3 measured runs, report only
```

| Flag | Meaning |
|---|---|
| `--runs <n>` | Measured scan runs (default 3; the report quotes the median wall time and the highest peak RSS) |
| `--warmup <n>` | Discarded runs before measuring (default 1) |
| `--concurrency <n>` | The scan's `--concurrency` (default 4, the one the thresholds are set for) |
| `--work-dir <path>` | Where the corpus and the scan's output go (default `$TMPDIR/aburi-perf-1k`); it must sit outside this repository |
| `--fail-on-sla` | Exit 1 when the median wall time or the peak RSS is over its threshold (needs `--concurrency 4`), on any machine: the report says when it has other than 4 cores, the number the thresholds are set for |

Every run writes to an output directory emptied before it starts, so no run
reads anything an earlier one left; the files the generator has just written
are still in the operating system's page cache, which no unprivileged harness
can drop. Each run is its own process, timed and measured by
`../public-repos/bench-child.mjs`.

The run exits 1 whatever the flags when the scan did not measure the corpus:

- a run, the warmup included, that exited other than 0, was killed, ran past
  120 s (four times the threshold) or wrote no IR, which ends the measurement
  there and puts the run's stderr, and any error it threw, in the report;
- a file left unparsed, or parsed with recoverable errors;
- a Component missing or extra, or one scanned without NestJS or React, or
  with fewer controllers or React components classified than the corpus writes;
- fewer Symbols than the declarations the corpus exports;
- runs that wrote different IRs.

A scan that does less than the corpus asks is fast for the wrong reason, and
the thresholds say nothing about it.

`report.md` and `report.json` land in the work directory, and `report.md` is
printed. In CI, the `Benchmark` workflow runs it with `--fail-on-sla` on every
pull request that touches the packages or this directory, on the monthly
schedule and by hand, and adds the report to the job summary.

Changing the corpus changes what the thresholds mean, so a change to the
templates, the sizes or the mix updates the table above and §2 of the design
doc in the same pull request.
