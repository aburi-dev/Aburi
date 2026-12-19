import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { barFigure, niceTicks, sparkline } from "../benchmarks/figures"
import { benchmarksPage } from "../benchmarks/page"
import { readSweeps, type Sweep, sweepFrom } from "../benchmarks/sweeps"

const LIMIT = 65_507

interface RepositoryShape {
  id: string
  files?: number
  scanMs?: number
  scanRssKb?: number
  diffRssKb?: number
  reportBytes?: number
  previousScanMs?: number
  calls?: {
    total: number
    resolved: number
    reachable?: number
    localScope?: number
    noMatch?: number
  }
  failed?: string
}

/** A sweep's results file as `benchmarks/public-repos/run.mjs` writes it, holding what the page reads. */
function sweepFile(options: {
  repositories: RepositoryShape[]
  failOverRss?: number
  baseline?: { commit: string; failed?: string }
}): unknown {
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
    ...(options.baseline === undefined ? {} : { baseline: options.baseline }),
    results: options.repositories.map((repository) =>
      repository.failed !== undefined
        ? { id: repository.id, failed: repository.failed }
        : {
            id: repository.id,
            head: "f".repeat(40),
            detected: { languages: ["lang-typescript"], frameworks: [], effects: [] },
            scan: {
              wallMsMedian: repository.scanMs ?? 1000,
              peakRssKb: repository.scanRssKb ?? 102_400,
            },
            metrics: {
              parsedFiles: repository.files ?? 10,
              totalCalls: repository.calls?.total ?? 100,
              resolvedCalls: repository.calls?.resolved ?? 40,
              reachableCalls: repository.calls?.reachable ?? 80,
              unresolved: {
                localScope: repository.calls?.localScope ?? 30,
                external: 20,
                dynamic: 0,
                noMatch: repository.calls?.noMatch ?? 10,
                ambiguous: 0,
              },
            },
            diff: {
              wallMs: 2000,
              peakRssKb: repository.diffRssKb ?? 204_800,
              ...(repository.reportBytes === undefined
                ? {}
                : { reportBytes: repository.reportBytes }),
            },
            ...(repository.previousScanMs === undefined
              ? {}
              : {
                  baseline: {
                    scan: { wallMsMedian: repository.previousScanMs, peakRssKb: 102_400 },
                  },
                }),
          },
    ),
  }
}

function sweep(date: string, options: Parameters<typeof sweepFile>[0]): Sweep {
  return sweepFrom(date, sweepFile(options))
}

/** The page as its Markdown copy keeps it: every figure taken out. */
function markdownCopy(page: string): string {
  return page.replace(/<llm-exclude>[\s\S]*?<\/llm-exclude>/g, "")
}

/** The page from `heading` to the next heading of its level or above. */
function section(page: string, heading: string): string {
  const start = page.indexOf(heading)
  expect(start).toBeGreaterThanOrEqual(0)
  const level = heading.indexOf(" ")
  const rest = page.slice(start + heading.length)
  const next = rest.search(new RegExp(`\\n#{1,${level}} `))
  return next === -1 ? page.slice(start) : page.slice(start, start + heading.length + next)
}

describe("sweepFrom", () => {
  it("reads the runner, the budget and each repository's numbers, memory in MiB", () => {
    const read = sweep("2027-01-01", {
      failOverRss: 2048,
      baseline: { commit: "aaaaaaaabbbb" },
      repositories: [{ id: "zod", scanRssKb: 1_048_576, previousScanMs: 900 }],
    })
    expect(read).toMatchObject({
      date: "2027-01-01",
      version: "0.11.0",
      runner: "4× Test CPU",
      rssBudgetMiB: 2048,
      sameRunnerCommit: "aaaaaaaabbbb",
    })
    expect(read.repositories[0]).toMatchObject({
      id: "zod",
      failure: null,
      languages: ["lang-typescript"],
      scanRssMiB: 1024,
      sameRunner: { scanMs: 900, scanRssMiB: 100 },
      calls: { total: 100, resolved: 40, reachable: 80, external: 20 },
    })
  })

  it("names no same-runner commit when the previous sweep's commit could not be built", () => {
    const read = sweep("2027-01-01", {
      baseline: { commit: "aaaaaaaabbbb", failed: "build" },
      repositories: [{ id: "zod" }],
    })
    expect(read.sameRunnerCommit).toBeNull()
  })

  it("keeps a repository the harness could not measure, with its reason and no numbers", () => {
    const read = sweep("2027-01-01", { repositories: [{ id: "zod", failed: "init" }] })
    expect(read.repositories[0]).toMatchObject({
      id: "zod",
      failure: "init",
      scanMs: null,
      calls: null,
    })
  })

  it("refuses a file with no results", () => {
    expect(() => sweepFrom("2027-01-01", { environment: {} })).toThrow(
      /2027-01-01 sweep has no results/,
    )
  })
})

describe("readSweeps", () => {
  let directory: string | undefined
  afterEach(() => {
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
  })

  it("reads every dated results file oldest first, noting which have notes beside them", () => {
    directory = mkdtempSync(join(tmpdir(), "aburi-sweeps-"))
    for (const date of ["2027-02-01", "2027-01-01"]) {
      writeFileSync(
        join(directory, `${date}.json`),
        JSON.stringify(sweepFile({ repositories: [{ id: "zod" }] })),
      )
    }
    writeFileSync(join(directory, "2027-01-01-notes.md"), "# Notes")
    writeFileSync(join(directory, "2027-01-01.md"), "# Report")
    writeFileSync(join(directory, "scratch.json"), "{}")
    expect(readSweeps(directory).map(({ date, notes }) => ({ date, notes }))).toEqual([
      { date: "2027-01-01", notes: true },
      { date: "2027-02-01", notes: false },
    ])
  })
})

describe("benchmarksPage", () => {
  it("compares each scan with the previous sweep's commit on the same runner when the sweep measured it", () => {
    const page = benchmarksPage(
      [
        sweep("2027-01-01", {
          baseline: { commit: "aaaaaaaabbbb" },
          repositories: [{ id: "zod", scanMs: 3000, previousScanMs: 2000 }],
        }),
      ],
      LIMIT,
    )
    const scan = section(page, "### Scan time")
    expect(scan).toContain('class="bench-dot')
    expect(scan).toContain("| `zod` | 10 | 3.00 s | 2.00 s | +50% |")
    expect(section(page, "## Where it falls short")).toContain(
      "Every scan was slower than `aaaaaaaa`'s on the same runner, `zod` the most at +50%.",
    )
  })

  it("draws plain scan times when the sweep did not measure the previous commit", () => {
    const page = benchmarksPage(
      [sweep("2027-01-01", { repositories: [{ id: "zod", scanMs: 3000 }] })],
      LIMIT,
    )
    const scan = section(page, "### Scan time")
    expect(scan).not.toContain('class="bench-dot')
    expect(scan).toContain("| `zod` | 10 | 3.00 s |")
    expect(page).not.toContain("**Scan time.**")
  })

  it.each([
    [
      "the budget the sweep recorded",
      1024,
      "over the 1,024 MiB the sweep held it to",
      "| `cal-com` | 100 MiB | 1,536 MiB ⚠ |",
    ],
    [
      "the design's budget when the sweep recorded none",
      undefined,
      "75% of the 2,048 MiB [the design](/design/performance) holds it to",
      "| `cal-com` | 100 MiB | 1,536 MiB |",
    ],
  ])("holds the memory peaks to %s", (_, failOverRss, verdict, row) => {
    const page = benchmarksPage(
      [
        sweep("2027-01-01", {
          ...(failOverRss === undefined ? {} : { failOverRss }),
          repositories: [{ id: "cal-com", diffRssKb: 1536 * 1024 }],
        }),
      ],
      LIMIT,
    )
    expect(section(page, "### Peak memory")).toContain(row)
    expect(page).toContain(`\`cal-com\`'s diff at 1,536 MiB, ${verdict}.`)
  })

  it("marks and lists the reports over the pull request comment limit", () => {
    const page = benchmarksPage(
      [
        sweep("2027-01-01", {
          repositories: [
            { id: "zod", reportBytes: LIMIT + 1 },
            { id: "hono", reportBytes: LIMIT },
          ],
        }),
      ],
      LIMIT,
    )
    expect(section(page, "### Report size")).toContain("| `zod` | 64.0 KiB ⚠ |")
    expect(section(page, "### Report size")).toContain("| `hono` | 64.0 KiB |")
    expect(page).toContain("1 of 2 reports were over the pull request comment limit: `zod`.")
  })

  it("names the lowest resolution and the unresolved bucket that leads most often", () => {
    const page = benchmarksPage(
      [
        sweep("2027-01-01", {
          repositories: [
            {
              id: "zod",
              calls: { total: 100, resolved: 60, reachable: 80, localScope: 5, noMatch: 15 },
            },
            {
              id: "trpc",
              calls: { total: 100, resolved: 20, reachable: 80, localScope: 50, noMatch: 10 },
            },
            {
              id: "hono",
              calls: { total: 100, resolved: 30, reachable: 80, localScope: 10, noMatch: 40 },
            },
          ],
        }),
      ],
      LIMIT,
    )
    expect(page).toContain(
      "2 of 3 repositories resolve fewer than half of their reachable calls, `trpc` the fewest at 25.0%.",
    )
    expect(page).toContain("`no-match` is the largest bucket on 2 of them.")
  })

  it("leaves a repository the harness could not measure out of the latest sweep's figures", () => {
    const page = benchmarksPage(
      [sweep("2027-01-01", { repositories: [{ id: "zod" }, { id: "nest", failed: "scan" }] })],
      LIMIT,
    )
    expect(section(page, "## Latest sweep")).not.toContain("nest")
  })

  it("follows each repository across sweeps, with a gap where a sweep has no number", () => {
    const page = benchmarksPage(
      [
        sweep("2027-01-01", { repositories: [{ id: "zod", scanMs: 1000 }] }),
        sweep("2027-02-01", { repositories: [{ id: "zod", failed: "scan" }] }),
        sweep("2027-03-01", { repositories: [{ id: "zod", scanMs: 3000 }] }),
      ],
      LIMIT,
    )
    const across = section(page, "## Across sweeps")
    expect(across).toContain("| Repository | 2027-01-01 | 2027-02-01 | 2027-03-01 |")
    expect(across).toContain("| `zod` | 1.00 | — | 3.00 |")
    expect(across).toContain("1.00 → 3.00 s")
  })

  it("keeps every figure out of the Markdown copy and every number in it", () => {
    const page = benchmarksPage(
      [sweep("2027-01-01", { repositories: [{ id: "zod", reportBytes: 1024 }] })],
      LIMIT,
    )
    const copy = markdownCopy(page)
    expect(copy).not.toMatch(/<(figure|div|svg)\b/)
    expect(copy).toContain("| `zod` | 100 MiB | 200 MiB |")
    expect(copy).toContain("| `zod` | 1.0 KiB |")
  })

  it("refuses to write the page without a sweep", () => {
    expect(() => benchmarksPage([], LIMIT)).toThrow(/No public-repository sweep/)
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

  it("breaks a sparkline where a sweep has no value", () => {
    const line = sparkline([1, 2, null, 3, 4], "zod")
    expect(line.match(/<polyline /g)).toHaveLength(2)
  })

  it("writes text a sweep holds as text, never as markup", () => {
    expect(sparkline([1, 2], 'a <b> & "c"')).toContain("a &#60;b&#62; &#38; &#34;c&#34;")
  })
})
