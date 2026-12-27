import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { barFigure, niceTicks, sparkline } from "../benchmarks/figures"
import { benchmarksPage, type Standards } from "../benchmarks/page"
import { readSweeps, type Sweep, sweepDates, sweepFrom } from "../benchmarks/sweeps"

const LIMIT = 65_507
const STANDARDS: Standards = {
  commentLimitBytes: LIMIT,
  scan: { files: 1200, wallMs: 30_000, processors: 4, peakRssMiB: 2048 },
}

interface CallShape {
  resolved?: number
  localScope?: number
  external?: number
  dynamic?: number
  noMatch?: number
  ambiguous?: number
  /** Written in place of the buckets' sum. */
  total?: number
  /** Whether the sweep recorded `reachableCalls`, which the earliest sweeps did not. */
  reachableRecorded?: boolean
}

interface RepositoryShape {
  id: string
  head?: string
  files?: number
  scanMs?: number
  scanRssKb?: number
  /** Null leaves the diff out, as a sweep run with `--no-diff` does. */
  diff?: { rssKb?: number; reportBytes?: number; exitCode?: number | null } | null
  calls?: CallShape
  failed?: { stage: string; fault?: string }
}

/** A sweep's results file as `benchmarks/public-repos/run.mjs` writes it, holding what the page reads. */
function sweepFile(options: { repositories: RepositoryShape[]; failOverRss?: number }): unknown {
  return {
    startedAt: "2027-01-01T03:00:00.000Z",
    options: {
      runs: 3,
      warmup: 1,
      diff: true,
      ...(options.failOverRss === undefined ? {} : { failOverRss: options.failOverRss }),
    },
    generator: "0.11.0",
    commit: "0123456789abcdef0123456789abcdef01234567",
    environment: { node: "v24.22.3", cpus: 4, cpuModel: "Test CPU" },
    results: options.repositories.map(resultFile),
  }
}

function resultFile(repository: RepositoryShape): unknown {
  const head = repository.head ?? "f".repeat(40)
  if (repository.failed !== undefined) {
    return {
      id: repository.id,
      head,
      failed: repository.failed.stage,
      ...(repository.failed.fault === undefined ? {} : { fault: repository.failed.fault }),
    }
  }
  const calls = {
    resolved: 40,
    localScope: 30,
    external: 20,
    dynamic: 0,
    noMatch: 10,
    ambiguous: 0,
    ...repository.calls,
  }
  const { resolved, total, reachableRecorded, ...unresolved } = calls
  const sum = Object.values(unresolved).reduce((all, part) => all + part, resolved)
  const totalCalls = total ?? sum
  const diff = repository.diff === undefined ? {} : repository.diff
  return {
    id: repository.id,
    head,
    detected: { languages: ["lang-typescript"], frameworks: [], effects: [] },
    scan: { wallMsMedian: repository.scanMs ?? 1000, peakRssKb: repository.scanRssKb ?? 102_400 },
    metrics: {
      parsedFiles: repository.files ?? 100,
      totalCalls,
      resolvedCalls: resolved,
      ...(reachableRecorded === false ? {} : { reachableCalls: totalCalls - unresolved.external }),
      unresolved,
    },
    ...(diff === null
      ? {}
      : {
          diff: {
            wallMs: 2000,
            peakRssKb: diff.rssKb ?? 204_800,
            exitCode: diff.exitCode === undefined ? 0 : diff.exitCode,
            ...(diff.reportBytes === undefined ? {} : { reportBytes: diff.reportBytes }),
          },
        }),
  }
}

function sweep(date: string, options: Parameters<typeof sweepFile>[0]): Sweep {
  return sweepFrom(date, sweepFile(options))
}

function page(...sweeps: Sweep[]): string {
  return benchmarksPage(sweeps, STANDARDS)
}

/** The page as its Markdown copy keeps it: every figure taken out. */
function markdownCopy(text: string): string {
  return text.replace(/<llm-exclude>[\s\S]*?<\/llm-exclude>/g, "")
}

/** The page from `heading` to the next heading of its level or above. */
function section(text: string, heading: string): string {
  const start = text.indexOf(heading)
  expect(start).toBeGreaterThanOrEqual(0)
  const level = heading.indexOf(" ")
  const rest = text.slice(start + heading.length)
  const next = rest.search(new RegExp(`\\n#{1,${level}} `))
  return next === -1 ? text.slice(start) : text.slice(start, start + heading.length + next)
}

/** The point of "Where it falls short" that opens with `title`. */
function point(text: string, title: string): string {
  const line = section(text, "## Where it falls short")
    .split("\n")
    .find((candidate) => candidate.startsWith(`- **${title}.**`))
  expect(line).toBeDefined()
  return line ?? ""
}

describe("sweepFrom", () => {
  it("reads the runner, the budget and each repository's numbers, memory in MiB", () => {
    const read = sweep("2027-01-01", {
      failOverRss: 2048,
      repositories: [{ id: "zod", head: "abc", scanRssKb: 1_048_576 }],
    })
    expect(read).toMatchObject({
      date: "2027-01-01",
      version: "0.11.0",
      runner: "4× Test CPU",
      rssBudgetMiB: 2048,
    })
    expect(read.repositories[0]).toMatchObject({
      id: "zod",
      head: "abc",
      failure: null,
      languages: ["lang-typescript"],
      scanRssMiB: 1024,
      diff: { rssMiB: 200, reportBytes: null },
      calls: { total: 100, resolved: 40, reachable: 80, external: 20 },
    })
  })

  it("counts the reachable calls of a sweep that did not record them", () => {
    const read = sweep("2026-09-01", {
      repositories: [{ id: "zod", calls: { external: 35, reachableRecorded: false } }],
    })
    expect(read.repositories[0]).toMatchObject({ calls: { total: 115, reachable: 80 } })
  })

  it.each([
    ["the harness stopped", { failed: { stage: "init", fault: "exit 1" } }, "init", "exit 1"],
    ["the diff exited with an error", { diff: { exitCode: 1 } }, "diff", "exit 1"],
    ["a signal ended the diff", { diff: { exitCode: null } }, "diff", "ended by a signal"],
  ])("records a run as not measured where %s", (_, shape, stage, fault) => {
    const read = sweep("2027-01-01", { repositories: [{ id: "zod", ...shape }] })
    expect(read.repositories[0]).toEqual({
      id: "zod",
      head: "f".repeat(40),
      failure: { stage, fault },
    })
  })

  it("measures a diff whose gate fired", () => {
    const read = sweep("2027-01-01", { repositories: [{ id: "zod", diff: { exitCode: 3 } }] })
    expect(read.repositories[0]?.failure).toBeNull()
  })

  it.each([
    ["no results", { environment: { cpus: 4, cpuModel: "CPU" } }, /has no results/],
    ["no runner", { results: [] }, /records no runner/],
    [
      "a result with no id",
      { environment: { cpus: 4, cpuModel: "CPU" }, results: [null] },
      /has a result with no id/,
    ],
    [
      "a measured result with no numbers",
      { environment: { cpus: 4, cpuModel: "CPU" }, results: [{ id: "zod" }] },
      /zod result's metrics has no parsedFiles/,
    ],
    [
      "call buckets that do not sum to the total",
      sweepFile({ repositories: [{ id: "zod", calls: { total: 99 } }] }),
      /zod result: its call buckets do not sum to its 99 calls/,
    ],
    [
      "call buckets missing",
      {
        environment: { cpus: 4, cpuModel: "CPU" },
        results: [
          {
            id: "zod",
            scan: { wallMsMedian: 1, peakRssKb: 1 },
            metrics: { parsedFiles: 1, totalCalls: 1, resolvedCalls: 1 },
          },
        ],
      },
      /unresolved has no localScope/,
    ],
  ])("refuses a results file with %s", (_, file, message) => {
    expect(() => sweepFrom("2027-01-01", file)).toThrow(message)
  })
})

describe("readSweeps", () => {
  let directory: string | undefined
  afterEach(() => {
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
  })

  it("orders the dated results files oldest first, noting which have notes beside them", () => {
    expect(
      sweepDates([
        "2027-02-01.json",
        "2027-01-01-notes.md",
        "2026-12-01.json",
        "2027-01-01.md",
        "2027-01-01.json",
        "scratch.json",
      ]),
    ).toEqual([
      { date: "2026-12-01", notes: false },
      { date: "2027-01-01", notes: true },
      { date: "2027-02-01", notes: false },
    ])
  })

  it("reads each dated file and names one that is not JSON", () => {
    directory = mkdtempSync(join(tmpdir(), "aburi-sweeps-"))
    writeFileSync(
      join(directory, "2027-01-01.json"),
      JSON.stringify(sweepFile({ repositories: [{ id: "zod" }] })),
    )
    expect(readSweeps(directory).map((read) => read.date)).toEqual(["2027-01-01"])
    writeFileSync(join(directory, "2027-02-01.json"), "{")
    expect(() => readSweeps(directory)).toThrow(/2027-02-01\.json is not a readable results file/)
  })
})

describe("benchmarksPage", () => {
  it("details the latest sweep", () => {
    const text = page(
      sweep("2027-01-01", { repositories: [{ id: "zod", scanMs: 1000 }] }),
      sweep("2027-02-01", { repositories: [{ id: "zod", scanMs: 4000 }] }),
    )
    const latest = section(text, "## Latest sweep")
    expect(latest).toContain("2027-02-01 · aburi 0.11.0")
    expect(latest).toContain("| `zod` | 100 | 4.00 s | 25 ⚠ |")
  })

  it.each([
    ["slower than the standard", 50, 1500, "33 ⚠", "under the"],
    ["at the standard", 1200, 30_000, "40", "1.0× the"],
    ["faster than the standard", 100, 1000, "100", "2.5× the"],
  ])("holds each scan to the design's files a second, %s", (_, files, scanMs, cell, pace) => {
    const text = page(sweep("2027-01-01", { repositories: [{ id: "zod", files, scanMs }] }))
    expect(section(text, "### Scan time")).toContain(`| ${cell} |`)
    expect(point(text, "Scan time")).toContain(`${pace} 40 files a second`)
  })

  it.each<[string, number | undefined, Partial<RepositoryShape>, string, string]>([
    [
      "a diff over the budget the sweep recorded",
      1024,
      { diff: { rssKb: 1536 * 1024 } },
      "| `zod` | 100 MiB | 1,536 MiB ⚠ |",
      "diff at 1,536 MiB, over the 1,024 MiB the sweep held",
    ],
    [
      "a scan over the design's budget in a sweep with no diff",
      undefined,
      { scanRssKb: 3072 * 1024, diff: null },
      "| `zod` | 3,072 MiB ⚠ | — |",
      "scan at 3,072 MiB, over the 2,048 MiB [the design](/design/performance) holds",
    ],
    [
      "a peak exactly at the budget",
      undefined,
      { diff: { rssKb: 2048 * 1024 } },
      "| `zod` | 100 MiB | 2,048 MiB |",
      "diff at 2,048 MiB, 100% of the 2,048 MiB",
    ],
  ])("holds the memory peaks to the budget: %s", (_, failOverRss, repository, row, verdict) => {
    const text = page(
      sweep("2027-01-01", {
        ...(failOverRss === undefined ? {} : { failOverRss }),
        repositories: [{ id: "zod", ...repository }],
      }),
    )
    expect(section(text, "### Peak memory")).toContain(row)
    expect(point(text, "Memory")).toContain(verdict)
  })

  it("marks and lists the reports over the pull request comment limit", () => {
    const text = page(
      sweep("2027-01-01", {
        repositories: [
          { id: "zod", diff: { reportBytes: LIMIT + 1 } },
          { id: "hono", diff: { reportBytes: LIMIT } },
        ],
      }),
    )
    expect(section(text, "### Report size")).toContain("| `zod` | 64.0 KiB ⚠ |")
    expect(section(text, "### Report size")).toContain("| `hono` | 64.0 KiB |")
    expect(point(text, "Report size")).toContain("1 of 2 reports")
    expect(point(text, "Report size")).toContain("`zod`.")
  })

  it("names the lowest resolution and the unresolved bucket that leads most often", () => {
    const text = page(
      sweep("2027-01-01", {
        repositories: [
          { id: "zod", calls: { resolved: 60, localScope: 5, noMatch: 15 } },
          { id: "trpc", calls: { resolved: 20, localScope: 50, noMatch: 10 } },
          { id: "hono", calls: { resolved: 30, localScope: 10, noMatch: 40 } },
        ],
      }),
    )
    const resolution = point(text, "Call resolution")
    expect(resolution).toContain("2 of 3 repositories")
    expect(resolution).toContain("`trpc` the fewest at 25.0%")
    expect(resolution).toContain("`no-match` is the largest bucket on 2 of them")
  })

  it.each([
    ["dynamic", { dynamic: 30, localScope: 0 }, true],
    ["local-scope", {}, false],
  ])("points to a language server only where %s leads", (_, calls, pointed) => {
    const text = page(sweep("2027-01-01", { repositories: [{ id: "zod", calls }] }))
    expect(point(text, "Call resolution").includes("/design/lsp-enrichment")).toBe(pointed)
  })

  it("shows no share for a repository with no reachable call, in the figure and the table alike", () => {
    const text = page(
      sweep("2027-01-01", {
        repositories: [
          { id: "zod", calls: { resolved: 0, localScope: 0, noMatch: 0, external: 0 } },
          { id: "hono" },
        ],
      }),
    )
    const calls = section(text, "### Where calls go")
    expect(calls).not.toContain("NaN")
    expect(calls).toContain('<span class="bench-value">—</span>')
    expect(calls).toContain("| `zod` | 0 | 0 | 0 | 0 | 0 | 0 | 0 | — | — |")
    expect(point(text, "Call resolution")).toContain("of 1 repositories")
  })

  it("gives the share of all calls that resolved beside the share of the reachable ones", () => {
    const calls = { resolved: 40, external: 120 }
    const text = page(sweep("2027-01-01", { repositories: [{ id: "zod", calls }] }))
    expect(section(text, "### Where calls go")).toMatch(
      /^\| `zod` \| 200 \| 40 .* \| 20\.0% \| 50\.0% \|$/m,
    )
  })

  it("lists the repositories the harness could not measure and leaves them out of the figures", () => {
    const text = page(
      sweep("2027-01-01", {
        repositories: [
          { id: "zod" },
          {
            id: "cal-com",
            failed: { stage: "scan", fault: "JavaScript heap out of memory\nat <anonymous>" },
          },
          { id: "nest", diff: { exitCode: 1 } },
        ],
      }),
    )
    expect(section(text, "## Latest sweep")).not.toMatch(/cal-com|nest/)
    expect(text).toContain("could not measure 2 of them")
    const missing = point(text, "Not measured")
    expect(missing).toContain("`cal-com` stopped at scan (JavaScript heap out of memory)")
    expect(missing).toContain("`nest` stopped at diff (exit 1)")
  })

  it("reads a fault as text", () => {
    const text = page(
      sweep("2027-01-01", {
        repositories: [
          { id: "zod" },
          { id: "nest", failed: { stage: "init", fault: "<x> {{ y }}" } },
        ],
      }),
    )
    expect(point(text, "Not measured")).toContain("(&#60;x&#62; &#123;&#123; y &#125;&#125;)")
  })

  it("refuses a sweep that measured no repository", () => {
    expect(() =>
      page(sweep("2027-01-01", { repositories: [{ id: "zod", failed: { stage: "harness" } }] })),
    ).toThrow(/2027-01-01 sweep measured no repository/)
  })

  it.each([
    ["the pinned commit throughout", "b", "| `zod` | 10.0% | — | 30.0% |"],
    ["an earlier pin left out", "a", "| `zod` | — | — | 30.0% |"],
  ])("traces the resolved share and diff.md across sweeps at %s", (_, firstHead, row) => {
    const text = page(
      sweep("2027-01-01", {
        repositories: [{ id: "zod", head: firstHead, calls: { resolved: 8, localScope: 62 } }],
      }),
      sweep("2027-02-01", { repositories: [{ id: "zod", head: "b", failed: { stage: "scan" } }] }),
      sweep("2027-03-01", {
        repositories: [{ id: "zod", head: "b", calls: { resolved: 24, localScope: 46 } }],
      }),
    )
    const across = section(text, "## Across sweeps")
    expect([...across.matchAll(/^\*\*(.+?)\*\*/gm)].map((match) => match[1])).toEqual([
      "Resolved share",
      "diff.md",
    ])
    expect(across).toContain("| Repository | 2027-01-01 | 2027-02-01 | 2027-03-01 |")
    expect(across).toContain(row)
  })

  it("keeps every figure out of the Markdown copy and every number in it", () => {
    const copy = markdownCopy(
      page(sweep("2027-01-01", { repositories: [{ id: "zod", diff: { reportBytes: 1024 } }] })),
    )
    expect(copy).not.toMatch(/<(figure|div|svg)\b/)
    expect(copy).toContain("| `zod` | 100 MiB | 200 MiB |")
    expect(copy).toContain("| `zod` | 1.0 KiB |")
  })

  it("refuses to write the page without a sweep", () => {
    expect(() => page()).toThrow(/No public-repository sweep/)
  })

  it("refuses a standard that is not a positive number", () => {
    const sweeps = [sweep("2027-01-01", { repositories: [{ id: "zod" }] })]
    const scan = { ...STANDARDS.scan, wallMs: Number.NaN }
    expect(() => benchmarksPage(sweeps, { ...STANDARDS, scan })).toThrow(/positive number/)
  })
})

describe("figures", () => {
  it.each([
    [2101, [0, 500, 1000, 1500, 2000, 2500]],
    [26.57, [0, 10, 20, 30]],
    [0.4, [0, 0.1, 0.2, 0.3, 0.4]],
    [0, [0, 1]],
  ])("steps an axis reaching %s in round numbers", (max, ticks) => {
    expect(niceTicks(max)).toEqual(ticks)
  })

  it.each([
    [2101, true],
    [26.57, false],
  ])("tells whether the labels of an axis reaching %s crowd a narrow figure", (max, crowded) => {
    const figure = barFigure({
      label: "peaks",
      keys: [{ label: "scan", slot: 1 }],
      axis: { format: (value) => new Intl.NumberFormat("en-US").format(value), unit: "MiB" },
      rows: [{ label: "zod", value: `${max}`, bars: [{ value: max, title: "zod" }] }],
    })
    expect(figure.includes("bench-crowded")).toBe(crowded)
  })

  it.each([
    [false, 30, false],
    [false, 50, true],
    [true, 30, true],
    [true, 50, false],
  ])(
    "marks a bar on the worse side of the line, the line marking short bars: %s, bar %s",
    (worseBelow, value, marked) => {
      const figure = barFigure({
        label: "rates",
        keys: [{ label: "scan", slot: 1 }],
        axis: { format: (tick) => `${tick}`, unit: "" },
        reference: { value: 40, label: "standard", worseBelow },
        rows: [{ label: "zod", value: `${value}`, bars: [{ value, title: "zod" }] }],
      })
      expect(figure.includes("bench-over")).toBe(marked)
    },
  )

  it.each([
    ["a break where a sweep has no value", [1, 2, null, 3, 4], 2, 0],
    ["one value", [5], 0, 0],
    ["equal values", [5, 5, 5], 1, 0],
    ["a leading gap", [null, 1, 2], 1, 0],
    ["a value alone between gaps", [10, null, 30], 0, 1],
  ])("draws a sparkline with %s", (_, values, lines, points) => {
    const line = sparkline(values, "zod")
    expect(line.match(/<polyline /g) ?? []).toHaveLength(lines)
    expect(line.match(/bench-spark-point/g) ?? []).toHaveLength(points)
    expect(line.match(/<circle cx/g)).toHaveLength(1)
  })

  it("writes text a sweep holds as text, never as markup", () => {
    expect(sparkline([1, 2], 'a <b> & "c"')).toContain("a &#60;b&#62; &#38; &#34;c&#34;")
  })
})
