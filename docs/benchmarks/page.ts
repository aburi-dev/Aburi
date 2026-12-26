import { REPOSITORY } from "../.vitepress/head.ts"
import { barFigure, escapeHtml, sparkline, stackFigure } from "./figures.ts"
import type { CallCounts, FailedRun, MeasuredRun, Sweep } from "./sweeps.ts"

const RESULTS = `${REPOSITORY}/blob/main/benchmarks/public-repos/results`
const HARNESS = `${REPOSITORY}/tree/main/benchmarks/public-repos`
const DESIGN = "[the design](/design/performance)"

const count = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 })
const tenths = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 })
const seconds = (ms: number): string => (ms / 1000).toFixed(2)
const mebibytes = (mib: number): string => count.format(mib)
const kibibytes = (bytes: number): string => (bytes / 1024).toFixed(1)
const percentage = (share: number): string => `${(100 * share).toFixed(1)}%`
const short = (commit: string): string => commit.slice(0, 8)
const code = (text: string): string => `\`${text}\``

/** The fixed lines the page holds each measure to, whatever machine ran the sweep. */
export interface Standards {
  /** The bytes of `diff.md` the GitHub Action posts in a pull request comment. */
  readonly commentLimitBytes: number
  /** The design's scan: `files` files within `wallMs` on `processors` processors, under `peakRssMiB`. */
  readonly scan: {
    readonly files: number
    readonly wallMs: number
    readonly processors: number
    readonly peakRssMiB: number
  }
}

function rssBudget(
  sweep: Sweep,
  standards: Standards,
): { readonly mib: number; readonly source: string } {
  return sweep.rssBudgetMiB === null
    ? { mib: standards.scan.peakRssMiB, source: `${DESIGN} holds` }
    : { mib: sweep.rssBudgetMiB, source: "the sweep held" }
}

const filesPerSecond = (files: number, ms: number): number => files / (ms / 1000)
const standardRate = (standards: Standards): number =>
  filesPerSecond(standards.scan.files, standards.scan.wallMs)

/** Null when no call could reach workspace code, where a share would divide by zero. */
function reachableShare(calls: CallCounts): number | null {
  return calls.reachable === 0 ? null : calls.resolved / calls.reachable
}

/** Null when the repository's code makes no call. */
function resolvedShare(calls: CallCounts): number | null {
  return calls.total === 0 ? null : calls.resolved / calls.total
}

const shareText = (share: number | null): string => (share === null ? "—" : percentage(share))

interface Bucket {
  readonly label: string
  readonly slot: number
  readonly of: (calls: CallCounts) => number
  readonly meaning: string
}

const BUCKETS: readonly Bucket[] = [
  {
    label: "resolved",
    slot: 1,
    of: (c) => c.resolved,
    meaning: "reaches a declaration in the workspace",
  },
  {
    label: "local-scope",
    slot: 2,
    of: (c) => c.localScope,
    meaning: "goes through a parameter or a local of the caller",
  },
  {
    label: "external",
    slot: 0,
    of: (c) => c.external,
    meaning:
      "no declaration the scan read can be its callee: a package's, a global's or a built-in's",
  },
  {
    label: "dynamic",
    slot: 3,
    of: (c) => c.dynamic,
    meaning: "its receiver is an expression, or a `this` no declared type resolves",
  },
  {
    label: "no-match",
    slot: 4,
    of: (c) => c.noMatch,
    meaning: "no candidate, though a declaration bears the name",
  },
  {
    label: "ambiguous",
    slot: 5,
    of: (c) => c.ambiguous,
    meaning: "several candidates, none chosen",
  },
]

const UNRESOLVED_REACHABLE = BUCKETS.filter(
  (bucket) => bucket.label !== "resolved" && bucket.label !== "external",
)

/**
 * The benchmarks page, written from every recorded sweep: the latest in detail, what a runner
 * cannot move as a trend across sweeps, and what the latest says is still short.
 */
export function benchmarksPage(sweeps: readonly Sweep[], standards: Standards): string {
  const latest = sweeps.at(-1)
  if (latest === undefined) throw new Error("No public-repository sweep is recorded.")
  const figures = [standards.commentLimitBytes, ...Object.values(standards.scan)]
  if (!figures.every((value) => Number.isFinite(value) && value > 0)) {
    throw new Error("Every benchmark standard must be a positive number.")
  }
  const measured = latest.repositories.filter((run): run is MeasuredRun => run.failure === null)
  if (measured.length === 0) throw new Error(`The ${latest.date} sweep measured no repository.`)
  return [
    "# Benchmarks",
    introduction(latest, measured),
    "## Latest sweep",
    sweepLine(latest),
    scanTime(measured, standards),
    peakMemory(latest, measured, standards),
    reportSize(measured, standards.commentLimitBytes),
    callBuckets(measured),
    "## Across sweeps",
    acrossSweeps(sweeps),
    "## Where it falls short",
    shortfalls(latest, measured, standards),
  ].join("\n\n")
}

function introduction(latest: Sweep, measured: readonly MeasuredRun[]): string {
  const bySize = measured.toSorted((a, b) => a.files - b.files)
  const smallest = bySize[0]
  const largest = bySize.at(-1)
  const range =
    smallest === undefined || largest === undefined
      ? ""
      : `, from ${code(smallest.id)}'s ${count.format(smallest.files)} files to ${code(largest.id)}'s ${count.format(largest.files)},`
  const unmeasured = latest.repositories.length - measured.length
  const missing =
    unmeasured === 0
      ? ""
      : ` The latest sweep could not measure ${unmeasured} of them, which [Where it falls short](#where-it-falls-short) names, so its figures leave ${unmeasured === 1 ? "it" : "them"} out.`
  return `Once a month the \`Benchmark\` workflow runs \`aburi scan\` and \`aburi diff\` on ${latest.repositories.length} public repositories pinned at fixed commits${range} and records what each run cost and what it produced in [\`benchmarks/public-repos\`](${HARNESS}). This page is drawn from those records when the site is built.${missing} What each language and plugin reads is in [Supported stacks](/guide/supported-stacks#at-a-glance).`
}

function sweepLine(sweep: Sweep): string {
  const build = [
    sweep.version === null ? "aburi" : `aburi ${sweep.version}`,
    sweep.commit === null ? "" : ` at ${code(short(sweep.commit))}`,
  ].join("")
  const links = [`[report](${RESULTS}/${sweep.date}.md)`]
  if (sweep.notes) links.push(`[notes](${RESULTS}/${sweep.date}-notes.md)`)
  const node = sweep.node === null ? "" : ` · Node ${sweep.node}`
  return `${sweep.date} · ${build} · ${sweep.runner}${node} · ${links.join(" · ")}`
}

function scanTime(measured: readonly MeasuredRun[], standards: Standards): string {
  const { files, wallMs, processors } = standards.scan
  const standard = standardRate(standards)
  const slower = (rate: number) => (rate < standard ? " ⚠" : "")
  const rows = measured.map((run) => ({ run, rate: filesPerSecond(run.files, run.scanMs) }))
  return [
    "### Scan time",
    `The files each scan parsed over its median wall time. [The design](/design/performance) holds a scan to ${count.format(files)} files in ${tenths.format(wallMs / 1000)} s on ${processors} processors, ${tenths.format(standard)} files a second: the dashed line, and a scan slower than it is marked ⚠. A small repository's rate carries the fixed cost of loading the grammars, so it reads lower than a large one's. The line stays put from one sweep to the next, while the machine GitHub hands a sweep does not, so no sweep is compared with another here.`,
    excluded(
      barFigure({
        label: `Files a scan parsed per second, per repository, against the design's ${tenths.format(standard)}`,
        keys: [{ label: "scan", slot: 1 }],
        axis: { format: (value) => count.format(value), unit: "files/s" },
        reference: {
          value: standard,
          label: `${tenths.format(standard)} files/s standard`,
          worseBelow: true,
        },
        rows: rows.map(({ run, rate }) => ({
          label: run.id,
          value: `${count.format(rate)}/s${slower(rate)}`,
          bars: [
            {
              value: rate,
              title: `${run.id}: ${count.format(run.files)} files in ${seconds(run.scanMs)} s, ${count.format(rate)} a second`,
            },
          ],
        })),
      }),
    ),
    details(
      table(
        ["Repository", "Files", "Scan", "Files a second"],
        rows.map(({ run, rate }) => [
          code(run.id),
          count.format(run.files),
          `${seconds(run.scanMs)} s`,
          `${count.format(rate)}${slower(rate)}`,
        ]),
        [false, true, true, true],
      ),
    ),
  ].join("\n\n")
}

function peakMemory(sweep: Sweep, measured: readonly MeasuredRun[], standards: Standards): string {
  const budget = rssBudget(sweep, standards)
  const over = (mib: number | null) => mib !== null && mib > budget.mib
  const cell = (mib: number | null) =>
    mib === null ? "—" : `${mebibytes(mib)} MiB${over(mib) ? " ⚠" : ""}`
  const lead = `The highest resident memory a scan run and the diff reached. A diff scans the base and the head at once, so it peaks above a scan of either. The dashed line is the ${mebibytes(budget.mib)} MiB ${budget.source} both to, and a peak over it is marked ⚠.`
  const figureOf = barFigure({
    label: "Peak RSS of the scan and of the diff per repository",
    keys: [
      { label: "scan", slot: 1 },
      { label: "diff", slot: 2 },
    ],
    axis: { format: (value) => count.format(value), unit: "MiB" },
    reference: { value: budget.mib, label: `${mebibytes(budget.mib)} MiB budget` },
    rows: measured.map((run) => {
      const diffMiB = run.diff?.rssMiB ?? null
      return {
        label: run.id,
        value: `${mebibytes(run.scanRssMiB)} / ${diffMiB === null ? "—" : mebibytes(diffMiB)}${over(run.scanRssMiB) || over(diffMiB) ? " ⚠" : ""}`,
        bars: [
          { value: run.scanRssMiB, title: `${run.id} scan: ${mebibytes(run.scanRssMiB)} MiB` },
          diffMiB === null
            ? null
            : { value: diffMiB, title: `${run.id} diff: ${mebibytes(diffMiB)} MiB` },
        ],
      }
    }),
  })
  const rows = measured.map((run) => [
    code(run.id),
    cell(run.scanRssMiB),
    cell(run.diff?.rssMiB ?? null),
  ])
  return [
    "### Peak memory",
    lead,
    excluded(figureOf),
    details(table(["Repository", "Scan", "Diff"], rows, [false, true, true])),
  ].join("\n\n")
}

function reportSize(measured: readonly MeasuredRun[], limitBytes: number): string {
  const reported = measured.flatMap((run) => {
    const bytes = run.diff?.reportBytes ?? null
    return bytes === null ? [] : [{ run, bytes }]
  })
  if (reported.length === 0) return ""
  const over = (bytes: number) => (bytes > limitBytes ? " ⚠" : "")
  return [
    "### Report size",
    `The \`diff.md\` each diff wrote, over the 50 commits between its repository's two pinned commits. The GitHub Action posts at most ${count.format(limitBytes)} bytes of it in a pull request comment, the dashed line, so a report marked ⚠ reaches the pull request with sections listing names only or left out.`,
    excluded(
      barFigure({
        label: "Size of diff.md per repository against the pull request comment limit",
        keys: [{ label: "diff.md", slot: 1 }],
        axis: { format: (value) => count.format(value), unit: "KiB" },
        reference: { value: limitBytes / 1024, label: "comment limit" },
        rows: reported.map(({ run, bytes }) => ({
          label: run.id,
          value: `${kibibytes(bytes)} KiB${over(bytes)}`,
          bars: [{ value: bytes / 1024, title: `${run.id}: ${kibibytes(bytes)} KiB` }],
        })),
      }),
    ),
    details(
      table(
        ["Repository", "diff.md"],
        reported.map(({ run, bytes }) => [code(run.id), `${kibibytes(bytes)} KiB${over(bytes)}`]),
        [false, true],
      ),
    ),
  ].join("\n\n")
}

function callBuckets(measured: readonly MeasuredRun[]): string {
  const meanings = BUCKETS.map((bucket) => `- **${bucket.label}**: ${bucket.meaning}.`).join("\n")
  return [
    "### Where calls go",
    "Every call in the code a repository's authors wrote, by where call resolution took it. The figure at the end of each row is the share of the reachable calls, all but `external`, that resolved. The share of all calls, which is what `aburi scan` prints the numbers of, is in the table under the figure.",
    excluded(
      stackFigure({
        label: "Calls per repository by resolution bucket",
        keys: BUCKETS.map(({ label, slot }) => ({ label, slot })),
        rows: measured.map(({ id, calls }) => ({
          label: id,
          value: shareText(reachableShare(calls)),
          parts: BUCKETS.map((bucket) => bucket.of(calls)),
          title: `${id}: ${BUCKETS.map((bucket) => `${bucket.label} ${count.format(bucket.of(calls))}`).join(", ")}`,
        })),
      }),
    ),
    meanings,
    details(
      table(
        [
          "Repository",
          "Calls",
          ...BUCKETS.map((bucket) => bucket.label),
          "Resolved % of calls",
          "Resolved % of reachable",
        ],
        measured.map(({ id, calls }) => [
          code(id),
          count.format(calls.total),
          ...BUCKETS.map((bucket) => count.format(bucket.of(calls))),
          shareText(resolvedShare(calls)),
          shareText(reachableShare(calls)),
        ]),
        [false, ...BUCKETS.map(() => true), true, true, true],
      ),
    ),
  ].join("\n\n")
}

interface Trend {
  readonly label: string
  readonly unit: string
  readonly of: (run: MeasuredRun) => number | null
  readonly format: (value: number) => string
}

// Measures the runner cannot move, and a share rather than a count, so that a scan counting more
// calls does not read as one resolving more.
const TRENDS: readonly Trend[] = [
  {
    label: "Resolved share",
    unit: "",
    of: (run) => reachableShare(run.calls),
    format: percentage,
  },
  {
    label: "diff.md",
    unit: "KiB",
    of: (run) => run.diff?.reportBytes ?? null,
    format: kibibytes,
  },
]

function acrossSweeps(sweeps: readonly Sweep[]): string {
  const pins = new Map<string, string | null>()
  for (const sweep of sweeps) for (const run of sweep.repositories) pins.set(run.id, run.head)
  const ids = [
    ...new Set(sweeps.toReversed().flatMap((sweep) => sweep.repositories.map((run) => run.id))),
  ]
  const series = (id: string, trend: Trend) =>
    sweeps.map((sweep) => {
      const run = sweep.repositories.find(
        (candidate): candidate is MeasuredRun =>
          candidate.id === id && candidate.failure === null && candidate.head === pins.get(id),
      )
      return run === undefined ? null : trend.of(run)
    })
  const span = (values: readonly (number | null)[], trend: Trend) => {
    const known = values.filter((value): value is number => value !== null)
    const first = known[0]
    const last = known.at(-1)
    if (first === undefined || last === undefined) return "—"
    const unit = trend.unit === "" ? "" : ` ${trend.unit}`
    return known.length === 1
      ? `${trend.format(last)}${unit}`
      : `${trend.format(first)} → ${trend.format(last)}${unit}`
  }
  const head = `<div class="bench-trend-row bench-trend-head"><span>Repository</span>${TRENDS.map((trend) => `<span>${escapeHtml(trend.label)}</span>`).join("")}</div>`
  const rows = ids.map((id) => {
    const cells = TRENDS.map((trend) => {
      const values = series(id, trend)
      const title = `${id}, ${trend.label}: ${sweeps
        .map((sweep, index) => {
          const value = values[index]
          return `${sweep.date} ${value === null || value === undefined ? "—" : trend.format(value)}`
        })
        .join(", ")}`
      return `<span class="bench-trend-cell"><span class="bench-trend-name">${escapeHtml(trend.label)}</span>${sparkline(values, title)}<span>${escapeHtml(span(values, trend))}</span></span>`
    })
    return `<div class="bench-trend-row"><span class="bench-label bench-trend-label">${escapeHtml(id)}</span>${cells.join("")}</div>`
  })
  const numbers = TRENDS.map((trend) =>
    [
      `**${trend.label}**${trend.unit === "" ? "" : ` (${trend.unit})`}`,
      table(
        ["Repository", ...sweeps.map((sweep) => sweep.date)],
        ids.map((id) => [
          code(id),
          ...series(id, trend).map((value) => (value === null ? "—" : trend.format(value))),
        ]),
        [false, ...sweeps.map(() => true)],
      ),
    ].join("\n\n"),
  )
  return [
    "Two measures depend on the code alone, so they are traced from one sweep to the next: the share of reachable calls that resolve, and the size of `diff.md`. A release can also change what counts as a call or which bucket a call falls in, which moves the share with no repository changing; a sweep's notes say when one did. A line runs from the first sweep that measured the repository at the commit it is pinned at now to the latest, since a number compares only with the same commit's. Times and peaks move with whichever machine GitHub hands a sweep, so they are held to the fixed standards above instead.",
    excluded(
      `<div class="bench-trends" v-pre><div class="bench-trend-grid" style="--bench-trends:${TRENDS.length}">${head}${rows.join("")}</div></div>`,
    ),
    details(numbers.join("\n\n")),
  ].join("\n\n")
}

function shortfalls(latest: Sweep, measured: readonly MeasuredRun[], standards: Standards): string {
  const points: string[] = []

  const failed = latest.repositories.filter((run): run is FailedRun => run.failure !== null)
  if (failed.length > 0) {
    const which = failed.map(
      ({ id, failure }) =>
        `${code(id)} stopped at ${escapeHtml(failure.stage)}${failure.fault === null ? "" : ` (${faultLine(failure.fault)})`}`,
    )
    points.push(
      `**Not measured.** ${which.join("; ")}. Every figure above and every point below leaves ${failed.length === 1 ? "it" : "them"} out.`,
    )
  }

  const shares = measured.flatMap((run) => {
    const share = reachableShare(run.calls)
    return share === null ? [] : [{ run, share }]
  })
  const lowest = shares.reduce<(typeof shares)[number] | undefined>(
    (worst, entry) => (worst === undefined || entry.share < worst.share ? entry : worst),
    undefined,
  )
  if (lowest !== undefined) {
    const underHalf = shares.filter((entry) => entry.share < 0.5).length
    const leaders = new Map<Bucket, number>()
    for (const { run } of shares) {
      const leader = UNRESOLVED_REACHABLE.reduce((top, bucket) =>
        bucket.of(run.calls) > top.of(run.calls) ? bucket : top,
      )
      if (leader.of(run.calls) > 0) leaders.set(leader, (leaders.get(leader) ?? 0) + 1)
    }
    const leading = [...leaders].reduce<[Bucket, number] | undefined>(
      (top, entry) => (top === undefined || entry[1] > top[1] ? entry : top),
      undefined,
    )
    const bucketSentence =
      leading === undefined
        ? ""
        : ` Of the reachable calls left unresolved, \`${leading[0].label}\` is the largest bucket on ${leading[1] === shares.length ? "every one of them" : `${leading[1]} of them`}.`
    // A language server resolves `this` and `super` receivers, which is the dynamic bucket alone.
    const lsp =
      leading?.[0].label === "dynamic"
        ? " A configured language server resolves the `this` and `super` calls among them: see [LSP enrichment](/design/lsp-enrichment)."
        : ""
    points.push(
      `**Call resolution.** ${underHalf} of ${shares.length} repositories resolve fewer than half of their reachable calls, ${code(lowest.run.id)} the fewest at ${percentage(lowest.share)}.${bucketSentence}${lsp}`,
    )
  }

  const standard = standardRate(standards)
  const slowest = measured
    .map((run) => ({ run, rate: filesPerSecond(run.files, run.scanMs) }))
    .reduce((low, entry) => (entry.rate < low.rate ? entry : low))
  const pace = slowest.rate < standard ? "under" : `${(slowest.rate / standard).toFixed(1)}×`
  points.push(
    `**Scan time.** The slowest rate was ${code(slowest.run.id)}'s, ${count.format(slowest.run.files)} files in ${seconds(slowest.run.scanMs)} s or ${count.format(slowest.rate)} a second, ${pace} the ${tenths.format(standard)} files a second ${DESIGN} asks for.`,
  )

  const budget = rssBudget(latest, standards)
  const highest = measured
    .flatMap((run) => [
      { run, measure: "scan", mib: run.scanRssMiB },
      ...(run.diff === null ? [] : [{ run, measure: "diff", mib: run.diff.rssMiB }]),
    ])
    .reduce((top, entry) => (entry.mib > top.mib ? entry : top))
  const verdict =
    highest.mib > budget.mib ? "over" : `${Math.round((100 * highest.mib) / budget.mib)}% of`
  points.push(
    `**Memory.** The highest peak was ${code(highest.run.id)}'s ${highest.measure} at ${mebibytes(highest.mib)} MiB, ${verdict} the ${mebibytes(budget.mib)} MiB ${budget.source} it to.`,
  )

  const reports = measured.flatMap((run) => {
    const bytes = run.diff?.reportBytes ?? null
    return bytes === null ? [] : [{ run, bytes }]
  })
  const tooLong = reports.filter(({ bytes }) => bytes > standards.commentLimitBytes)
  if (reports.length > 0) {
    points.push(
      tooLong.length === 0
        ? "**Report size.** Every report fit in a pull request comment."
        : `**Report size.** ${tooLong.length} of ${reports.length} reports were over the pull request comment limit: ${tooLong.map(({ run }) => code(run.id)).join(", ")}.`,
    )
  }

  const languages = [...new Set(measured.flatMap((run) => run.languages))].sort()
  if (languages.length > 0) {
    points.push(
      `**Languages.** The sweep's repositories are read by ${languages.map((plugin) => code(`@aburi/${plugin}`)).join(" and ")} alone, so no other language plugin is measured here. [Supported stacks](/guide/supported-stacks#at-a-glance) says what each one reads, and [Not yet](/roadmap#not-yet) what they leave out.`,
    )
  }
  return points.map((point) => `- ${point}`).join("\n")
}

// A fault is the harness's capture of a process's output: Markdown and the page's templates must
// read it as text, and its first line says what stopped the run.
function faultLine(fault: string): string {
  const line = fault.trim().split("\n")[0] ?? ""
  return escapeHtml(line.length > FAULT_CHARACTERS ? `${line.slice(0, FAULT_CHARACTERS)}…` : line)
}

const FAULT_CHARACTERS = 160

/** Kept on the page and out of its Markdown copy, which carries the same numbers as tables. */
function excluded(html: string): string {
  return `<llm-exclude>\n\n${html}\n\n</llm-exclude>`
}

function details(body: string): string {
  return `::: details Numbers\n\n${body}\n\n:::`
}

function table(
  header: readonly string[],
  rows: readonly (readonly string[])[],
  numeric: readonly boolean[],
): string {
  const align = header.map((_, index) => (numeric[index] === true ? "---:" : "---"))
  return [header, align, ...rows].map((cells) => `| ${cells.join(" | ")} |`).join("\n")
}
