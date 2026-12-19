import { REPOSITORY } from "../.vitepress/head.ts"
import { barFigure, escapeHtml, type Key, spanFigure, sparkline, stackFigure } from "./figures.ts"
import type { CallCounts, RepositoryRun, Sweep } from "./sweeps.ts"

const RESULTS = `${REPOSITORY}/blob/main/benchmarks/public-repos/results`
const HARNESS = `${REPOSITORY}/tree/main/benchmarks/public-repos`

const count = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 })
const seconds = (ms: number): string => (ms / 1000).toFixed(2)
const mebibytes = (mib: number): string => count.format(mib)
const kibibytes = (bytes: number): string => (bytes / 1024).toFixed(1)
const percentage = (share: number): string => `${(100 * share).toFixed(1)}%`

function change(from: number, to: number): string {
  const percent = Math.round((100 * (to - from)) / from)
  return percent === 0 ? "±0%" : `${percent > 0 ? "+" : "−"}${Math.abs(percent)}%`
}

const short = (commit: string): string => commit.slice(0, 8)

// The peak RSS the design holds a scan and a diff to, for a sweep that recorded no budget of its own.
const DESIGN_RSS_BUDGET_MIB = 2048

function rssBudget(sweep: Sweep): { readonly mib: number; readonly source: string } {
  return sweep.rssBudgetMiB === null
    ? { mib: DESIGN_RSS_BUDGET_MIB, source: "[the design](/design/performance) holds" }
    : { mib: sweep.rssBudgetMiB, source: "the sweep held" }
}
const code = (text: string): string => `\`${text}\``

/** The share of the calls that could reach workspace code that do, when the sweep counted them. */
function reachableShare(calls: CallCounts): number | null {
  return calls.reachable === null || calls.reachable === 0 ? null : calls.resolved / calls.reachable
}

const BUCKETS: readonly {
  readonly label: string
  readonly slot: number
  readonly of: (calls: CallCounts) => number
  readonly meaning: string
}[] = [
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

/**
 * The benchmarks page, written from every recorded sweep: the latest in detail, every sweep as a
 * trend, and what the latest says is still short.
 */
export function benchmarksPage(sweeps: readonly Sweep[], commentLimitBytes: number): string {
  const latest = sweeps.at(-1)
  if (latest === undefined) throw new Error("No public-repository sweep is recorded.")
  const measured = latest.repositories.filter((run) => run.failure === null)
  return [
    "# Benchmarks",
    introduction(latest, measured),
    "## Latest sweep",
    sweepLine(latest),
    scanTime(latest, measured),
    peakMemory(latest, measured),
    reportSize(measured, commentLimitBytes),
    callBuckets(measured),
    "## Across sweeps",
    acrossSweeps(sweeps),
    "## Where it falls short",
    shortfalls(latest, measured, commentLimitBytes),
  ].join("\n\n")
}

function introduction(latest: Sweep, measured: readonly RepositoryRun[]): string {
  const sizes = measured.filter((run) => run.files !== null)
  const smallest = sizes.reduce<RepositoryRun | undefined>(
    (best, run) => (best === undefined || (run.files ?? 0) < (best.files ?? 0) ? run : best),
    undefined,
  )
  const largest = sizes.reduce<RepositoryRun | undefined>(
    (best, run) => (best === undefined || (run.files ?? 0) > (best.files ?? 0) ? run : best),
    undefined,
  )
  const range =
    smallest === undefined || largest === undefined
      ? ""
      : `, from ${code(smallest.id)}'s ${count.format(smallest.files ?? 0)} files to ${code(largest.id)}'s ${count.format(largest.files ?? 0)},`
  return `Once a month the \`Benchmark\` workflow runs \`aburi scan\` and \`aburi diff\` on ${latest.repositories.length} public repositories pinned at fixed commits${range} and records what each run cost and what it produced in [\`benchmarks/public-repos\`](${HARNESS}). This page is drawn from those records when the site is built. What each language and plugin reads is in [Supported stacks](/guide/supported-stacks#at-a-glance).`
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

function scanTime(sweep: Sweep, measured: readonly RepositoryRun[]): string {
  const rows = measured.flatMap((run) =>
    run.scanMs === null
      ? []
      : [{ run, scanMs: run.scanMs, before: run.sameRunner?.scanMs ?? null }],
  )
  const paired = rows.flatMap(({ run, scanMs, before }) =>
    before === null ? [] : [{ run, scanMs, before }],
  )
  const previous = sweep.sameRunnerCommit
  const axis = { format: (value: number) => `${value}`, unit: "s" }
  const sections = ["### Scan time"]
  if (previous !== null && paired.length > 0) {
    sections.push(
      `The median of the measured scans. Each sweep rebuilds ${code(short(previous))}, the commit the sweep before it measured, and scans every repository with both builds in turn on the same runner, so this comparison moves with the code alone.`,
    )
    const keys: [Key, Key] = [
      { label: `${short(previous)}, same runner`, slot: 7 },
      { label: `${sweep.commit === null ? "this sweep" : short(sweep.commit)}`, slot: 1 },
    ]
    sections.push(
      excluded(
        spanFigure({
          label: `Median scan time per repository, ${short(previous)} against this sweep's build on the same runner`,
          keys,
          axis,
          rows: paired.map(({ run, scanMs, before }) => ({
            label: run.id,
            from: before / 1000,
            to: scanMs / 1000,
            value: `${seconds(before)} → ${seconds(scanMs)} s`,
            title: `${run.id}: ${seconds(before)} s → ${seconds(scanMs)} s (${change(before, scanMs)})`,
          })),
        }),
      ),
    )
  } else {
    sections.push(
      "The median of the measured scans. This sweep did not measure the previous sweep's commit beside its own build.",
    )
    sections.push(
      excluded(
        barFigure({
          label: "Median scan time per repository",
          keys: [{ label: "scan", slot: 1 }],
          axis,
          rows: rows.map(({ run, scanMs }) => ({
            label: run.id,
            value: `${seconds(scanMs)} s`,
            bars: [{ value: scanMs / 1000, title: `${run.id}: ${seconds(scanMs)} s` }],
          })),
        }),
      ),
    )
  }
  const header =
    previous === null
      ? ["Repository", "Files", "Scan"]
      : ["Repository", "Files", "Scan", `${code(short(previous))}, same runner`, "Change"]
  sections.push(
    details(
      table(
        header,
        rows.map(({ run, scanMs, before }) => [
          code(run.id),
          run.files === null ? "—" : count.format(run.files),
          `${seconds(scanMs)} s`,
          ...(previous === null
            ? []
            : before === null
              ? ["—", "—"]
              : [`${seconds(before)} s`, change(before, scanMs)]),
        ]),
        [false, true, true, true, true],
      ),
    ),
  )
  return sections.join("\n\n")
}

function peakMemory(sweep: Sweep, measured: readonly RepositoryRun[]): string {
  const budget = rssBudget(sweep)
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
    rows: measured.map((run) => ({
      label: run.id,
      value: `${[run.scanRssMiB, run.diffRssMiB]
        .map((mib) => (mib === null ? "—" : mebibytes(mib)))
        .join(" / ")}${over(run.scanRssMiB) || over(run.diffRssMiB) ? " ⚠" : ""}`,
      bars: [
        run.scanRssMiB === null
          ? null
          : { value: run.scanRssMiB, title: `${run.id} scan: ${mebibytes(run.scanRssMiB)} MiB` },
        run.diffRssMiB === null
          ? null
          : { value: run.diffRssMiB, title: `${run.id} diff: ${mebibytes(run.diffRssMiB)} MiB` },
      ],
    })),
  })
  const rows = measured.map((run) => [code(run.id), cell(run.scanRssMiB), cell(run.diffRssMiB)])
  return [
    "### Peak memory",
    lead,
    excluded(figureOf),
    details(table(["Repository", "Scan", "Diff"], rows, [false, true, true])),
  ].join("\n\n")
}

function reportSize(measured: readonly RepositoryRun[], limitBytes: number): string {
  const reported = measured.flatMap((run) =>
    run.reportBytes === null ? [] : [{ run, bytes: run.reportBytes }],
  )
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

function callBuckets(measured: readonly RepositoryRun[]): string {
  const counted = measured.flatMap((run) => (run.calls === null ? [] : [{ run, calls: run.calls }]))
  if (counted.length === 0) return ""
  const shareText = (calls: CallCounts) => {
    const share = reachableShare(calls)
    return share === null ? percentage(calls.resolved / calls.total) : percentage(share)
  }
  const reachableCounted = counted.some(({ calls }) => calls.reachable !== null)
  const meanings = BUCKETS.map((bucket) => `- **${bucket.label}**: ${bucket.meaning}.`).join("\n")
  return [
    "### Where calls go",
    `Every call in the code a repository's authors wrote, by where call resolution took it. The figure at the end of each row is the share of the ${reachableCounted ? "reachable calls, all but `external`," : "calls"} that resolved.`,
    excluded(
      stackFigure({
        label: "Calls per repository by resolution bucket",
        keys: BUCKETS.map(({ label, slot }) => ({ label, slot })),
        rows: counted.map(({ run, calls }) => ({
          label: run.id,
          value: shareText(calls),
          parts: BUCKETS.map((bucket) => bucket.of(calls)),
          title: `${run.id}: ${BUCKETS.map((bucket) => `${bucket.label} ${count.format(bucket.of(calls))}`).join(", ")}`,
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
          "Resolved % of reachable",
        ],
        counted.map(({ run, calls }) => [
          code(run.id),
          count.format(calls.total),
          ...BUCKETS.map((bucket) => count.format(bucket.of(calls))),
          (() => {
            const share = reachableShare(calls)
            return share === null ? "—" : percentage(share)
          })(),
        ]),
        [false, true, true, true, true, true, true, true, true],
      ),
    ),
  ].join("\n\n")
}

const TRENDS: readonly {
  readonly label: string
  readonly unit: string
  readonly of: (run: RepositoryRun) => number | null
  readonly format: (value: number) => string
}[] = [
  {
    label: "Resolved calls",
    unit: "",
    of: (run) => run.calls?.resolved ?? null,
    format: (v) => count.format(v),
  },
  { label: "Scan", unit: "s", of: (run) => run.scanMs, format: seconds },
  { label: "Diff peak RSS", unit: "MiB", of: (run) => run.diffRssMiB, format: mebibytes },
  { label: "diff.md", unit: "KiB", of: (run) => run.reportBytes, format: kibibytes },
]

function acrossSweeps(sweeps: readonly Sweep[]): string {
  const ids = [
    ...new Set(sweeps.toReversed().flatMap((sweep) => sweep.repositories.map((run) => run.id))),
  ]
  const series = (id: string, trend: (typeof TRENDS)[number]) =>
    sweeps.map((sweep) => {
      const run = sweep.repositories.find(
        (candidate) => candidate.id === id && candidate.failure === null,
      )
      return run === undefined ? null : trend.of(run)
    })
  const span = (values: readonly (number | null)[], trend: (typeof TRENDS)[number]) => {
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
  const runners = table(
    ["Sweep", "aburi", "Runner", "Node"],
    sweeps.map((sweep) => [
      `[${sweep.date}](${RESULTS}/${sweep.date}.md)`,
      sweep.version ?? "—",
      sweep.runner,
      sweep.node ?? "—",
    ]),
    [false, false, false, false],
  )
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
    `Each sweep runs on whatever machine GitHub hands it, so a time or a peak that moved from one sweep to the next may have moved with the runner as much as with the code; the counts do not depend on it. The line in each cell runs from the first sweep to the latest.`,
    excluded(
      `<div class="bench-trends" v-pre><div class="bench-trend-grid">${head}${rows.join("")}</div></div>`,
    ),
    runners,
    details(numbers.join("\n\n")),
  ].join("\n\n")
}

function shortfalls(latest: Sweep, measured: readonly RepositoryRun[], limitBytes: number): string {
  const points: string[] = []
  const shares = measured.flatMap((run) => {
    const share = run.calls === null ? null : reachableShare(run.calls)
    return share === null || run.calls === null ? [] : [{ run, calls: run.calls, share }]
  })
  if (shares.length > 0) {
    const lowest = shares.reduce((worst, entry) => (entry.share < worst.share ? entry : worst))
    const underHalf = shares.filter((entry) => entry.share < 0.5).length
    const largestBucket = (calls: CallCounts) =>
      BUCKETS.filter((bucket) => bucket.label !== "resolved" && bucket.label !== "external").reduce(
        (top, bucket) => (bucket.of(calls) > top.of(calls) ? bucket : top),
      )
    const tally = new Map<string, number>()
    for (const { calls } of shares) {
      const { label } = largestBucket(calls)
      tally.set(label, (tally.get(label) ?? 0) + 1)
    }
    const [commonest, often] = [...tally].reduce((top, entry) => (entry[1] > top[1] ? entry : top))
    points.push(
      `**Call resolution.** ${underHalf} of ${shares.length} repositories resolve fewer than half of their reachable calls, ${code(lowest.run.id)} the fewest at ${percentage(lowest.share)}. Of the reachable calls left unresolved, \`${commonest}\` is the largest bucket on ${often === shares.length ? "every one of them" : `${often} of them`}. Resolution reads syntax unless a language server is configured: see [LSP enrichment](/design/lsp-enrichment).`,
    )
  }
  const paired = measured.flatMap((run) =>
    run.scanMs === null || run.sameRunner === null
      ? []
      : [{ run, before: run.sameRunner.scanMs, after: run.scanMs }],
  )
  if (latest.sameRunnerCommit !== null && paired.length > 0) {
    const slower = paired.filter(({ before, after }) => after > before)
    const worst = paired.reduce((top, entry) =>
      entry.after / entry.before > top.after / top.before ? entry : top,
    )
    const against = `${code(short(latest.sameRunnerCommit))}'s on the same runner`
    const which =
      slower.length === paired.length
        ? "Every scan was"
        : `${slower.length} of ${paired.length} scans were`
    points.push(
      slower.length === 0
        ? `**Scan time.** No scan was slower than ${against}.`
        : `**Scan time.** ${which} slower than ${against}, ${code(worst.run.id)} the most at ${change(worst.before, worst.after)}.`,
    )
  }
  const peaks = measured.flatMap((run) =>
    run.diffRssMiB === null ? [] : [{ run, mib: run.diffRssMiB }],
  )
  if (peaks.length > 0) {
    const highest = peaks.reduce((top, entry) => (entry.mib > top.mib ? entry : top))
    const budget = rssBudget(latest)
    const verdict =
      highest.mib > budget.mib ? "over" : `${Math.round((100 * highest.mib) / budget.mib)}% of`
    points.push(
      `**Memory.** The highest peak was ${code(highest.run.id)}'s diff at ${mebibytes(highest.mib)} MiB, ${verdict} the ${mebibytes(budget.mib)} MiB ${budget.source} it to.`,
    )
  }
  const reports = measured.filter((run) => run.reportBytes !== null)
  const tooLong = reports.filter((run) => (run.reportBytes ?? 0) > limitBytes)
  if (reports.length > 0) {
    points.push(
      tooLong.length === 0
        ? `**Report size.** Every report fit in a pull request comment.`
        : `**Report size.** ${tooLong.length} of ${reports.length} reports were over the pull request comment limit: ${tooLong.map((run) => code(run.id)).join(", ")}.`,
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
