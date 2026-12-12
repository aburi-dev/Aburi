import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import {
  authoredCalls,
  comparedFields,
  countRecoverableParseErrors,
  growthOverBaseline,
  overRssBudget,
  parseArgs,
  previousResultFor,
  readSweep,
  renderReport,
  reproducesPrevious,
  scanRunFault,
  scanSchedule,
  scrubPaths,
  summariseScans,
  testFileCalls,
} from "../report.mjs"

function measurement(overrides = {}) {
  return { wallMs: 1000, maxRssKb: 120_000, exitCode: 0, failure: null, ...overrides }
}

function run(overrides = {}) {
  return {
    irWritten: true,
    hash: "a",
    ...overrides,
    measurement: measurement(overrides.measurement),
  }
}

const REPO = { id: "zod", head: "h1", base: "b1" }

const PREVIOUS_RUN = {
  startedAt: "2000-01-01T00:00:00.000Z",
  commit: "aaaaaaaa0000",
  dirty: false,
  environment: { node: "v24.0.0", cpus: 4, cpuModel: "CPU-A", totalMemGiB: 16 },
}

const BASELINE = { commit: "aaaaaaaa0000", dirty: false }
const UNBUILT_BASELINE = { commit: "aaaaaaaa0000", failed: "build" }

function measured(id, overrides = {}) {
  return {
    id,
    head: "h1",
    base: "b1",
    scan: {
      wallMsMedian: 2390,
      peakRssKb: 120_000,
      peakRssKbMedian: 120_000,
      exitCode: 0,
      irHashes: ["x", "x"],
      warnings: "",
    },
    metrics: { totalCalls: 0, skippedByReason: {} },
    diff: {
      wallMs: 5400,
      peakRssKb: 150_000,
      exitCode: 0,
      summary: { added: 1, removed: 0, changed: 2, moved: 0 },
    },
    ...overrides,
  }
}

function sweep(extra, ...results) {
  return {
    startedAt: "2000-02-01T00:00:00.000Z",
    generator: "0.6.0",
    commit: "bbbbbbbb0000",
    dirty: false,
    options: { runs: 3, warmup: 1, diff: true },
    environment: { node: "v24.1.0", cpus: 4, cpuModel: "CPU-B", totalMemGiB: 16 },
    ...extra,
    results,
  }
}

/** The report's lines from the section `heading` names to its end, given the gate in `options`. */
function gateSection(heading, options, report) {
  const text = renderReport({ ...report, options: { ...report.options, ...options } })
  return text
    .slice(text.indexOf(`## ${heading}`))
    .trimEnd()
    .split("\n")
}

describe("summariseScans", () => {
  it("condemns the whole repository when any measured run failed, keeping what it printed", () => {
    const summary = summariseScans(
      [run(), run({ measurement: { exitCode: 1 }, irWritten: false }), run()],
      { warnings: "⚠ out of heap" },
    )
    expect(summary).toEqual({
      failed: "scan",
      fault: "run 2 of 3: exit 1",
      warnings: "⚠ out of heap",
    })
  })

  it("keeps a gate exit, which is a completed run, as a measurement", () => {
    const summary = summariseScans([run({ measurement: { exitCode: 3 } })])
    expect(summary.failed).toBeUndefined()
    expect(summary.exitCode).toBe(3)
  })

  it("keeps every run's exit code and hash, not only one", () => {
    const summary = summariseScans([
      run({ measurement: { exitCode: 0 } }),
      run({ measurement: { exitCode: 3 }, hash: "b" }),
      run({ measurement: { exitCode: 0 } }),
    ])
    expect(summary.exitCodes).toEqual([0, 3, 0])
    expect(summary.irHashes).toEqual(["a", "b", "a"])
    expect(summary.deterministic).toBe(false)
  })

  it("keeps the highest peak RSS beside the median one", () => {
    const summary = summariseScans(
      [700_000, 900_000, 760_000].map((maxRssKb) => run({ measurement: { maxRssKb } })),
    )
    expect(summary).toMatchObject({
      peakRssKb: 900_000,
      peakRssKbMedian: 760_000,
      peakRssKbSamples: [700_000, 900_000, 760_000],
    })
  })

  it("leaves determinism unmeasured when a single run compared nothing", () => {
    expect(summariseScans([run()]).deterministic).toBeNull()
    expect(summariseScans([run(), run()]).deterministic).toBe(true)
    expect(summariseScans([run(), run({ hash: "b" })]).deterministic).toBe(false)
  })
})

describe("scanRunFault", () => {
  it("accepts a clean run, and a gate exit that still wrote an IR", () => {
    expect(scanRunFault(measurement(), true)).toBeNull()
    expect(scanRunFault(measurement({ exitCode: 3 }), true)).toBeNull()
  })

  it("rejects a run with no measurement, one killed after it, a runtime or input failure, and a missing IR", () => {
    expect(scanRunFault(measurement({ wallMs: null, failure: "killed" }), true)).toBe("killed")
    const killed = "timed out after 5 ms, after its measurement line"
    expect(scanRunFault(measurement({ exitCode: null, failure: killed }), true)).toBe(killed)
    expect(scanRunFault(measurement({ exitCode: 1 }), true)).toBe("exit 1")
    expect(scanRunFault(measurement({ exitCode: 2 }), true)).toBe("exit 2")
    expect(scanRunFault(measurement(), false)).toBe("no IR was written")
  })
})

describe("scrubPaths", () => {
  it("removes the work directory and the base worktree from captured output", () => {
    const text =
      "⚠ Config /tmp/bench/zod/aburi.json sits below the workspace root /tmp/aburi-worktree-QBe6m9/base."
    expect(scrubPaths(text, "/tmp/bench")).toBe(
      "⚠ Config <work-dir>/zod/aburi.json sits below the workspace root <base-worktree>/base.",
    )
  })

  it("leaves output that names no absolute path alone", () => {
    expect(scrubPaths("⚠ 115 file(s) had recoverable parse errors.", "/tmp/bench")).toBe(
      "⚠ 115 file(s) had recoverable parse errors.",
    )
  })
})

describe("countRecoverableParseErrors", () => {
  it("reads the count the scan reported", () => {
    expect(countRecoverableParseErrors("⚠ 115 file(s) had recoverable parse errors.\n")).toBe(115)
  })

  it("is zero when the scan reported none", () => {
    expect(countRecoverableParseErrors("")).toBe(0)
    expect(countRecoverableParseErrors("⚠ 1 file(s) contributed no Symbols.\n")).toBe(0)
  })
})

describe("parseArgs", () => {
  it("rejects a run count that is not a positive whole number", () => {
    expect(() => parseArgs(["--runs", "abc"])).toThrow(/--runs/)
    expect(() => parseArgs(["--runs", "0"])).toThrow(/--runs/)
    expect(() => parseArgs(["--runs", "2.5"])).toThrow(/--runs/)
    expect(() => parseArgs(["--warmup", "-1"])).toThrow(/--warmup/)
  })

  it.each(["--only", "--work-dir", "--baseline", "--previous", "--baseline-failed"])(
    "rejects %s without a value, naming it",
    (flag) => {
      expect(() => parseArgs([flag])).toThrow(new RegExp(`^${flag} needs a value`))
    },
  )

  it("accepts the defaults and the flags the README documents", () => {
    expect(parseArgs([])).toMatchObject({
      runs: 3,
      diff: true,
      only: null,
      baseline: null,
      baselineFailed: null,
      previous: null,
    })
    expect(parseArgs(["--no-diff"]).diff).toBe(false)
    expect(parseArgs(["--only", "zod,nest"]).only).toEqual(["zod", "nest"])
    expect(parseArgs(["--baseline-failed", "aaaaaaaa0000"]).baselineFailed).toBe("aaaaaaaa0000")
  })

  it("resolves the baseline checkout and the previous results file it is given", () => {
    expect(parseArgs(["--baseline", "prev", "--previous", "results/prev.json"])).toMatchObject({
      baseline: resolve("prev"),
      previous: resolve("results/prev.json"),
    })
  })

  it("takes a peak RSS budget with or without a baseline", () => {
    expect(parseArgs(["--fail-over-rss", "2048"]).failOverRss).toBe(2048)
    expect(parseArgs([]).failOverRss).toBeNull()
    expect(() => parseArgs(["--fail-over-rss", "2GiB"])).toThrow(
      /--fail-over-rss needs a whole number of at least 1/,
    )
  })

  it("takes a growth limit only beside a baseline to grow from", () => {
    expect(parseArgs(["--baseline", "prev", "--fail-on-growth", "20"]).failOnGrowth).toBe(20)
    expect(parseArgs([]).failOnGrowth).toBeNull()
    expect(() => parseArgs(["--baseline", "prev", "--fail-on-growth", "0"])).toThrow(
      /--fail-on-growth needs a whole number of at least 1/,
    )
    expect(() => parseArgs(["--fail-on-growth", "20"])).toThrow(
      "--fail-on-growth compares against --baseline, which this sweep was not given.",
    )
  })

  it("refuses a baseline that is both given and said to have failed to build", () => {
    expect(() => parseArgs(["--baseline", "prev", "--baseline-failed", "aaaaaaaa0000"])).toThrow(
      /--baseline and --baseline-failed/,
    )
  })
})

describe("readSweep", () => {
  it("reads a sweep's results file, failed repositories included", () => {
    const previous = sweep({}, measured("zod"), { id: "nest", failed: "init", fault: "exit 2" })
    expect(readSweep(JSON.stringify(previous), "prev.json")).toEqual(previous)
  })

  it.each([
    ["text that is not JSON", "{", /^--previous prev\.json is not JSON: /],
    [
      "a file with no results",
      JSON.stringify({ ...sweep({}), results: undefined }),
      /^--previous prev\.json is not a sweep's results file: it has no results\.$/,
    ],
    [
      "a file with no start or environment",
      JSON.stringify({ results: [] }),
      /: it has no startedAt, environment\.$/,
    ],
    [
      "a measured result with no scan",
      JSON.stringify(sweep({}, { id: "zod", head: "h1" })),
      /: results\[0\] needs an id, and a head and a scan unless it failed\.$/,
    ],
    [
      "a result with no id",
      JSON.stringify(sweep({}, measured("zod"), { failed: "init" })),
      /: results\[1\] needs an id/,
    ],
  ])("refuses %s", (_, text, message) => {
    expect(() => readSweep(text, "prev.json")).toThrow(message)
  })
})

describe("previousResultFor", () => {
  it("takes the previous sweep's numbers and hashes for the repository at the same pins", () => {
    expect(previousResultFor(sweep({}, measured("zod")), REPO)).toEqual({
      scanWallMsMedian: 2390,
      diff: { wallMs: 5400, exitCode: 0 },
      irHashes: ["x", "x"],
    })
  })

  it.each([
    ["a sweep recorded before every hash was kept by its one hash", { irHash: "x" }, ["x"]],
    ["a sweep that kept no hash as none", {}, []],
  ])("reads %s", (_, hashes, irHashes) => {
    const earlier = measured("zod", { scan: { wallMsMedian: 2390, ...hashes } })
    expect(previousResultFor(sweep({}, earlier), REPO)?.irHashes).toEqual(irHashes)
  })

  it.each([
    ["no previous sweep", null],
    ["a sweep that left the repository out", sweep({}, measured("nest"))],
    ["a sweep where it failed", sweep({}, measured("zod", { failed: "scan" }))],
    ["a sweep at another head", sweep({}, measured("zod", { head: "h0" }))],
  ])("has nothing to compare with %s", (_, previous) => {
    expect(previousResultFor(previous, REPO)).toBeNull()
  })

  it("compares the scan but not the diff across another base", () => {
    expect(previousResultFor(sweep({}, measured("zod", { base: "b0" })), REPO)).toMatchObject({
      scanWallMsMedian: 2390,
      diff: null,
    })
  })
})

describe("reproducesPrevious", () => {
  const previous = { irHashes: ["x", "x", "x"] }

  it("holds when every run wrote the IR the previous sweep recorded", () => {
    expect(reproducesPrevious({ irHashes: ["x", "x"] }, previous)).toBe(true)
  })

  it.each([
    ["one run", ["x", "y"]],
    ["every run", ["y", "y"]],
  ])("fails when %s wrote another", (_, irHashes) => {
    expect(reproducesPrevious({ irHashes }, previous)).toBe(false)
  })

  it.each([
    ["no previous sweep at this head", { irHashes: ["x"] }, null],
    ["no baseline scan", { failed: "scan" }, previous],
    ["a previous sweep that wrote two IRs", { irHashes: ["x"] }, { irHashes: ["x", "y"] }],
    ["a previous sweep that kept no hash", { irHashes: ["x"] }, { irHashes: [] }],
  ])("says nothing with %s", (_, baselineScan, previousResult) => {
    expect(reproducesPrevious(baselineScan, previousResult)).toBeNull()
  })
})

describe("scanSchedule", () => {
  const label = ({ build, warm }) => `${build}${warm ? " (warmup)" : ""}`

  it.each([
    [
      "flips which of two builds goes first every round",
      ["baseline", "head"],
      1,
      3,
      [
        "baseline (warmup)",
        "head (warmup)",
        "head",
        "baseline",
        "baseline",
        "head",
        "head",
        "baseline",
      ],
    ],
    ["runs a lone build every round", ["head"], 2, 1, ["head (warmup)", "head (warmup)", "head"]],
  ])("%s, warmup included", (_, builds, warmup, runs, order) => {
    expect(scanSchedule(builds, warmup, runs).map(label)).toEqual(order)
  })
})

describe("comparedFields", () => {
  const previous = sweep({}, measured("zod"))
  const before = { scanWallMsMedian: 2390, diff: { wallMs: 5400, exitCode: 0 } }
  const scanned = (hash, exitCode = 0) => ({
    runs: [run({ hash, measurement: { exitCode } })],
    warnings: "⚠ baseline",
  })
  const scan = expect.objectContaining({ wallMsMedian: 1000, irHashes: ["x"] })

  it.each([
    ["no previous run or baseline", null, null, {}],
    ["a previous run that left the repository out", sweep({}), null, { previous: null }],
    ["a previous run at the same pins", previous, null, { previous: before }],
    [
      "a baseline that did not initialise",
      null,
      { failed: "init", fault: "exit 2", warnings: "⚠ init" },
      { baseline: { failed: "init", fault: "exit 2", warnings: "⚠ init" } },
    ],
    [
      "a baseline whose scan failed",
      null,
      scanned("x", 2),
      { baseline: { failed: "scan", fault: "run 1 of 1: exit 2", warnings: "⚠ baseline" } },
    ],
    [
      "a baseline that wrote the previous run's IR",
      previous,
      scanned("x"),
      { previous: before, baseline: { scan, reproduced: true } },
    ],
    [
      "a baseline and no previous run to check it against",
      null,
      scanned("x"),
      { baseline: { scan, reproduced: null } },
    ],
  ])("records %s", (_, previousSweep, baseline, fields) => {
    expect(comparedFields(previousSweep, REPO, baseline)).toEqual(fields)
  })
})

describe("renderReport — the Diff table", () => {
  const sized = (id, reportBytes) => measured(id, { diff: { ...measured(id).diff, reportBytes } })

  function diffTable(report) {
    const lines = renderReport(report).split("\n")
    return lines.slice(lines.indexOf("## Diff (`base..head`, 50 commits apart)") + 2)
  }

  it("gives each report's size, marking one over the comment budget", () => {
    const table = diffTable(
      sweep({}, sized("hono", 31_270), sized("zod", 106_371), sized("nest", null)),
    )
    expect(table.slice(0, 2)).toEqual([
      "| Repo | Wall | Peak RSS | Exit | Added | Removed | Changed | Moved | diff.md |",
      "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ])
    expect(table.slice(2, 5)).toEqual([
      "| `hono` | 5.40 s | 146 MiB | 0 | 1 | 0 | 2 | 0 | 30.5 KiB |",
      "| `zod` | 5.40 s | 146 MiB | 0 | 1 | 0 | 2 | 0 | 103.9 KiB ⚠ |",
      "| `nest` | 5.40 s | 146 MiB | 0 | 1 | 0 | 2 | 0 | — |",
    ])
    expect(table[6]).toMatch(/^`diff\.md` is the report without a size cap\./)
  })

  it("leaves the column out of a sweep recorded before the report was measured", () => {
    const table = diffTable(sweep({}, measured("hono")))
    expect(table.slice(0, 2)).toEqual([
      "| Repo | Wall | Peak RSS | Exit | Added | Removed | Changed | Moved |",
      "|---|---:|---:|---:|---:|---:|---:|---:|",
    ])
    expect(table.join("\n")).not.toContain("size cap")
  })
})

describe("authoredCalls", () => {
  const buckets = (noMatch, external) => ({
    localScope: 0,
    external,
    dynamic: 0,
    ambiguous: 0,
    noMatch,
  })

  it("leaves out the calls of generated files, bucket by bucket", () => {
    const census = {
      totalCalls: 20,
      resolvedCalls: 5,
      unresolved: buckets(10, 5),
      generated: { totalCalls: 12, resolvedCalls: 1, unresolved: buckets(8, 3) },
    }
    expect(authoredCalls(census)).toEqual({
      totalCalls: 8,
      resolvedCalls: 4,
      unresolved: buckets(2, 2),
      reachableCalls: 6,
      generatedCalls: 12,
    })
  })

  it("counts no generated call for a census without the block, and nothing for no census", () => {
    const census = { totalCalls: 3, resolvedCalls: 2, unresolved: buckets(1, 0) }
    expect(authoredCalls(census)).toEqual({ ...census, reachableCalls: 3, generatedCalls: 0 })
    expect(authoredCalls(null)).toBeNull()
  })
})

describe("testFileCalls", () => {
  it("counts the calls of authored test files' Symbols alone", () => {
    const calls = (count) => Array.from({ length: count }, () => ({ target: "f" }))
    expect(
      testFileCalls([
        { calls: calls(2) },
        { inTestFile: true, calls: calls(3) },
        { inTestFile: true },
        { inTestFile: true, inGeneratedFile: true, calls: calls(5) },
        { inTestFile: true, calls: calls(1) },
      ]),
    ).toBe(4)
    expect(testFileCalls(undefined)).toBeNull()
  })
})

describe("growthOverBaseline", () => {
  const grown = (scan, baseline) =>
    measured("zod", {
      scan: { wallMsMedian: 1200, peakRssKbMedian: 120_000, ...scan },
      baseline: {
        scan: { wallMsMedian: 1000, peakRssKbMedian: 120_000, ...baseline },
        reproduced: null,
      },
    })

  it.each([
    ["a scan within the limit", grown({ wallMsMedian: 1100 }, {}), []],
    ["a scan exactly at the limit", grown({ wallMsMedian: 1200 }, {}), []],
    [
      "a scan slower by more than the limit",
      grown({ wallMsMedian: 1201 }, {}),
      ["`zod`: scan wall time 1.00 s → 1.20 s (+20%, over 20%)"],
    ],
    [
      "a scan whose median peak RSS grew by more than the limit",
      grown({ peakRssKbMedian: 307_200 }, { peakRssKbMedian: 204_800 }),
      ["`zod`: scan median peak RSS 200 MiB → 300 MiB (+50%, over 20%)"],
    ],
    [
      "nothing for one run's peak RSS over the limit, the median within it",
      grown(
        { peakRssKb: 307_200, peakRssKbMedian: 215_040 },
        { peakRssKb: 204_800, peakRssKbMedian: 204_800 },
      ),
      [],
    ],
    [
      "a repository this build could not scan",
      { id: "zod", failed: "scan", fault: "run 1 of 3: exit 1" },
      ["`zod`: not compared, this build ✗ scan (run 1 of 3: exit 1)"],
    ],
    [
      "a repository the baseline could not scan",
      measured("zod", { baseline: { failed: "init", fault: "exit 2" } }),
      ["`zod`: not compared, the baseline ✗ init (exit 2)"],
    ],
    ["a repository with no baseline", measured("zod"), ["`zod`: not compared, no baseline"]],
  ])("fails %s", (_, result, faults) => {
    expect(growthOverBaseline([result], 20)).toEqual(faults)
  })
})

describe("overRssBudget", () => {
  const peaking = (scanKb, diffKb) =>
    measured("cal-com", {
      scan: { wallMsMedian: 1000, peakRssKb: scanKb },
      diff: { wallMs: 2000, peakRssKb: diffKb, exitCode: 0 },
    })

  it.each([
    ["a scan and a diff within the budget", peaking(1_048_576, 2_097_152), []],
    [
      "a scan over the budget, whatever its baseline did",
      { ...peaking(2_150_400, 1_048_576), baseline: { scan: { peakRssKbMedian: 2_150_400 } } },
      ["`cal-com`: scan peak RSS 2100 MiB, over 2048 MiB"],
    ],
    [
      "a diff over the budget, even one that failed",
      measured("cal-com", { diff: { wallMs: 2000, peakRssKb: 2_150_400, exitCode: 1 } }),
      ["`cal-com`: diff peak RSS 2100 MiB, over 2048 MiB"],
    ],
    [
      "a diff with no measurement",
      measured("cal-com", { diff: { wallMs: null, peakRssKb: null, exitCode: 134 } }),
      ["`cal-com`: diff not held to the budget, no measurement (exit 134)"],
    ],
    [
      "a diff a signal ended",
      measured("cal-com", { diff: { wallMs: null, peakRssKb: null, exitCode: null } }),
      ["`cal-com`: diff not held to the budget, no measurement (ended by a signal)"],
    ],
    [
      "a repository this build could not scan",
      { id: "cal-com", failed: "scan", fault: "run 2 of 3: no measurement line" },
      ["`cal-com`: not held to the budget, this build ✗ scan (run 2 of 3: no measurement line)"],
    ],
    ["nothing for a sweep that ran no diff", measured("zod", { diff: undefined }), []],
  ])("fails %s", (_, result, faults) => {
    expect(overRssBudget([result], 2048)).toEqual(faults)
  })
})

describe("renderReport — the peak RSS budget", () => {
  const budget = (...results) =>
    gateSection("Peak RSS budget", { failOverRss: 2048 }, sweep({}, ...results))

  it("says nothing peaked over the budget", () => {
    expect(budget(measured("zod"))).toEqual([
      "## Peak RSS budget (2048 MiB)",
      "",
      "No scan or diff peaked over 2048 MiB.",
    ])
  })

  it("lists each scan and diff that did", () => {
    const heavy = measured("cal-com", {
      diff: { wallMs: 2000, peakRssKb: 2_150_400, exitCode: 0 },
    })
    expect(budget(measured("zod"), heavy)).toEqual([
      "## Peak RSS budget (2048 MiB)",
      "",
      "The sweep fails `--fail-over-rss`:",
      "",
      "- `cal-com`: diff peak RSS 2100 MiB, over 2048 MiB",
    ])
  })

  it("leaves the section out of a sweep given no budget", () => {
    expect(renderReport(sweep({}, measured("zod")))).not.toContain("Peak RSS budget")
  })
})

describe("renderReport — the runner", () => {
  it.each([
    [{}, "4× CPU-B ·"],
    [{ cores: 2 }, "4× CPU-B (2 cores) ·"],
    [{ cores: 1 }, "4× CPU-B (1 core) ·"],
  ])(
    "names its processors, and the cores they sit on where those were read (%o)",
    (topology, says) => {
      const report = sweep({}, measured("zod"))
      const text = renderReport({ ...report, environment: { ...report.environment, ...topology } })
      expect(text.split("\n")[2]).toContain(says)
    },
  )
})

describe("renderReport — the Call resolution table", () => {
  function sweep(...metrics) {
    return {
      startedAt: "2026-11-01T00:00:00.000Z",
      generator: "0.6.0",
      options: { runs: 1, warmup: 0, diff: false },
      environment: { node: "v24.0.0", cpus: 4, cpuModel: "CPU", totalMemGiB: 16 },
      results: metrics.map(([id, generatedCalls, reachableCalls, testFileCalls]) => ({
        id,
        scan: { wallMsMedian: 1000, peakRssKb: 120_000, exitCode: 0, warnings: "" },
        metrics: {
          components: 1,
          totalCalls: 200,
          resolvedCalls: 50,
          dependencies: 40,
          skippedFiles: 0,
          skippedByReason: {},
          ...(generatedCalls === undefined ? {} : { generatedCalls }),
          ...(reachableCalls === undefined ? {} : { reachableCalls }),
          ...(testFileCalls === undefined ? {} : { testFileCalls }),
        },
      })),
    }
  }

  function resolutionTable(report) {
    const lines = renderReport(report).split("\n")
    return lines.slice(lines.indexOf("## Call resolution and losses") + 2)
  }

  it("counts the generated files' calls beside the authored code's rate", () => {
    expect(resolutionTable(sweep(["shadcn-ui", 15_485], ["hono", 0])).slice(0, 4)).toEqual([
      "| Repo | Components | Calls | Resolved | Resolved % | Generated calls | Deps | Parse errors | Files lost | Reasons |",
      "|---|---:|---:|---:|---:|---:|---:|---:|---:|---|",
      "| `shadcn-ui` | 1 | 200 | 50 | 25.0% | 15485 | 40 | 0 | 0 | — |",
      "| `hono` | 1 | 200 | 50 | 25.0% | 0 | 40 | 0 | 0 | — |",
    ])
  })

  it("rates the resolved calls against the ones no `external` call leaves out", () => {
    expect(resolutionTable(sweep(["hono", 0, 80], ["zod", 0, 0])).slice(0, 4)).toEqual([
      "| Repo | Components | Calls | Resolved | Resolved % | Reachable | Resolved % of reachable | Generated calls | Deps | Parse errors | Files lost | Reasons |",
      "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|",
      "| `hono` | 1 | 200 | 50 | 25.0% | 80 | 62.5% | 0 | 40 | 0 | 0 | — |",
      "| `zod` | 1 | 200 | 50 | 25.0% | 0 | — | 0 | 40 | 0 | 0 | — |",
    ])
  })

  it("counts the calls test files make beside every call", () => {
    expect(resolutionTable(sweep(["express", 0, 80, 180])).slice(0, 3)).toEqual([
      "| Repo | Components | Calls | In test files | Resolved | Resolved % | Reachable | Resolved % of reachable | Generated calls | Deps | Parse errors | Files lost | Reasons |",
      "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|",
      "| `express` | 1 | 200 | 180 (90.0%) | 50 | 25.0% | 80 | 62.5% | 0 | 40 | 0 | 0 | — |",
    ])
  })

  it("leaves the column out of a sweep recorded before generated files were counted apart", () => {
    expect(resolutionTable(sweep(["hono"])).slice(0, 2)).toEqual([
      "| Repo | Components | Calls | Resolved | Resolved % | Deps | Parse errors | Files lost | Reasons |",
      "|---|---:|---:|---:|---:|---:|---:|---:|---|",
    ])
  })
})

describe("renderReport — against the previous run", () => {
  function comparison(report) {
    const text = renderReport(report)
    const at = text.indexOf("## Against the previous run")
    return at === -1 ? null : text.slice(at).trimEnd().split("\n")
  }

  function table(lines) {
    const at = lines.findIndex((line) => line.startsWith("| Repo |"))
    return at === -1 ? [] : lines.slice(at)
  }

  it("puts the same-runner change beside the change across runners, naming both runners", () => {
    const lines = comparison(
      sweep(
        { previous: PREVIOUS_RUN, baseline: BASELINE },
        measured("zod", {
          previous: { scanWallMsMedian: 2650, diff: { wallMs: 4080, exitCode: 0 } },
          baseline: {
            scan: { wallMsMedian: 1990 },
            diff: { wallMs: 4080, exitCode: 0 },
            reproduced: true,
          },
        }),
        measured("nest", {
          previous: null,
          baseline: { scan: { wallMsMedian: 2390 }, reproduced: null },
        }),
        measured("hono", { previous: null, baseline: { failed: "init", fault: "exit 2" } }),
        measured("trpc", {
          previous: null,
          baseline: { failed: "harness", fault: "git checkout failed:\nfatal: a | b" },
        }),
        { id: "cal-com", failed: "scan" },
      ),
    )

    expect(lines[2]).toMatch(/^\*\*Same runner\*\*: `aaaaaaaa` was rebuilt on this runner/)
    expect(lines[4]).toBe(
      "**Across runners**: the 2000-01-01 run measured `aaaaaaaa` on 4× CPU-A · Node v24.0.0; " +
        "this run is on 4× CPU-B · Node v24.1.0. A wall time that moved here may have moved with the runner.",
    )
    expect(table(lines)).toEqual([
      "| Repo | Scan, same runner | Diff, same runner | Previous IRs | Scan, across runners | Diff, across runners |",
      "|---|---:|---:|:--:|---:|---:|",
      "| `zod` | 1.99 → 2.39 s (+20%) | 4.08 → 5.40 s (+32%) | ✓ | 2.65 → 2.39 s (−10%) | 4.08 → 5.40 s (+32%) |",
      "| `nest` | 2.39 → 2.39 s (+0%) | — | n/a | — | — |",
      "| `hono` | ✗ init (exit 2) | — | — | — | — |",
      "| `trpc` | ✗ harness (git checkout failed: fatal: a \\| b) | — | — | — | — |",
      "| `cal-com` | — | — | — | — | — |",
    ])
  })

  it.each([
    ["the baseline's", 1, "✗ exit 1 → 5.40 s", "4.08 → 5.40 s (+32%)"],
    ["this build's", 1, "4.08 s → ✗ exit 1", "4.08 s → ✗ exit 1"],
    ["the previous run's", 1, "4.08 → 5.40 s (+32%)", "✗ exit 1 → 5.40 s"],
    ["the baseline's", 3, "4.08 → 5.40 s (+32%)", "4.08 → 5.40 s (+32%)"],
    ["this build's", 3, "4.08 → 5.40 s (+32%)", "4.08 → 5.40 s (+32%)"],
  ])(
    "compares diff times only between completed runs: %s exit %i",
    (side, exitCode, sameRunner, acrossRunners) => {
      const exits = {
        "the baseline's": 0,
        "this build's": 0,
        "the previous run's": 0,
        [side]: exitCode,
      }
      const result = measured("zod", {
        diff: { ...measured("zod").diff, exitCode: exits["this build's"] },
        previous: {
          scanWallMsMedian: 2390,
          diff: { wallMs: 4080, exitCode: exits["the previous run's"] },
        },
        baseline: {
          scan: { wallMsMedian: 2390 },
          diff: { wallMs: 4080, exitCode: exits["the baseline's"] },
          reproduced: true,
        },
      })
      const row = comparison(sweep({ previous: PREVIOUS_RUN, baseline: BASELINE }, result)).at(-1)
      const cells = row.slice(2, -2).split(" | ")
      expect([cells[2], cells[5]]).toEqual([sameRunner, acrossRunners])
    },
  )

  it("says the same runner was not measured where the baseline did not build", () => {
    const lines = comparison(sweep({ baseline: UNBUILT_BASELINE }, measured("zod")))
    expect(lines.slice(2)).toEqual([
      "**Same runner**: not measured — building `aaaaaaaa` on this runner failed, see the baseline step's log.",
    ])
  })

  it.each([
    [
      "across runners alone",
      { previous: PREVIOUS_RUN },
      { previous: { scanWallMsMedian: 2650, diff: null } },
      [
        "| Repo | Scan, across runners | Diff, across runners |",
        "|---|---:|---:|",
        "| `zod` | 2.65 → 2.39 s (−10%) | — |",
      ],
    ],
    [
      "on the same runner alone",
      { baseline: BASELINE },
      { baseline: { scan: { wallMsMedian: 2390 }, reproduced: false } },
      [
        "| Repo | Scan, same runner | Diff, same runner | Previous IRs |",
        "|---|---:|---:|:--:|",
        "| `zod` | 2.39 → 2.39 s (+0%) | — | ✗ |",
      ],
    ],
    [
      "across runners beside a baseline that did not build",
      { previous: PREVIOUS_RUN, baseline: UNBUILT_BASELINE },
      { previous: null },
      [
        "| Repo | Scan, across runners | Diff, across runners |",
        "|---|---:|---:|",
        "| `zod` | — | — |",
      ],
    ],
  ])("gives only the columns it measured, %s", (_, extra, overrides, columns) => {
    expect(table(comparison(sweep(extra, measured("zod", overrides))))).toEqual(columns)
  })

  it.each([
    ["with uncommitted changes", { dirty: true }, "measured `aaaaaaaa` + uncommitted changes on"],
    ["with no commit recorded", { commit: null }, "measured an unrecorded commit on"],
  ])("names a previous run %s", (_, change, says) => {
    const lines = comparison(sweep({ previous: { ...PREVIOUS_RUN, ...change } }, measured("zod")))
    expect(lines[2]).toContain(says)
  })

  it("leaves the section out of a sweep that compared against nothing", () => {
    expect(comparison(sweep({}, measured("zod")))).toBeNull()
  })
})

describe("renderReport — the growth limit", () => {
  const growth = (...results) =>
    gateSection("Growth limit", { failOnGrowth: 20 }, sweep({ baseline: BASELINE }, ...results))

  const baseline = (wallMsMedian) => ({
    scan: { wallMsMedian, peakRssKbMedian: 120_000 },
    reproduced: null,
  })

  it("says no scan grew past the limit", () => {
    expect(growth(measured("zod", { baseline: baseline(2390) }))).toEqual([
      "## Growth limit (20%)",
      "",
      "No scan's median wall time or median peak RSS was more than 20% over the baseline's on this runner.",
    ])
  })

  it("lists each scan that grew past it", () => {
    expect(
      growth(
        measured("zod", { baseline: baseline(1000) }),
        measured("nest", { baseline: baseline(2390) }),
      ),
    ).toEqual([
      "## Growth limit (20%)",
      "",
      "The sweep fails `--fail-on-growth`:",
      "",
      "- `zod`: scan wall time 1.00 s → 2.39 s (+139%, over 20%)",
    ])
  })

  it("leaves the section out of a sweep given no limit", () => {
    expect(renderReport(sweep({ baseline: BASELINE }, measured("zod")))).not.toContain(
      "Growth limit",
    )
  })
})
