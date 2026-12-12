import { spawnSync } from "node:child_process"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  DEFAULT_WORK_DIR,
  exitCodeOf,
  measurementFaults,
  parseArgs,
  readOutcome,
  renderReport,
  SLA,
  slaBreaches,
} from "../report.mjs"

const HERE = dirname(fileURLToPath(import.meta.url))

const CORPUS = {
  files: 1200,
  components: [
    { id: "perf-a", features: 3 },
    { id: "perf-b", features: 3 },
  ],
  declarations: 6000,
}

function scan(overrides = {}) {
  return {
    runs: 3,
    exitCodes: [0, 0, 0],
    wallMsMedian: 6200,
    wallMsMin: 6100,
    wallMsMax: 6500,
    peakRssKb: 830_000,
    deterministic: true,
    recoverableParseErrors: 0,
    warnings: "",
    ...overrides,
  }
}

function component(id, overrides = {}) {
  return { id, frameworks: ["nestjs", "react"], controllers: 3, reactComponents: 6, ...overrides }
}

function outcome(overrides = {}) {
  return {
    totalFiles: 1200,
    parsedFiles: 1200,
    components: [component("perf-a"), component("perf-b")],
    symbols: 11_776,
    ...overrides,
  }
}

function report(overrides = {}) {
  return {
    commit: "0123456789abcdef",
    dirty: false,
    options: { runs: 3, warmup: 1, concurrency: 4 },
    environment: { node: "v24.0.0", cpus: 4, cpuModel: "CPU-A", totalMemGiB: 16 },
    corpus: CORPUS,
    scan: scan(),
    outcome: outcome(),
    faults: [],
    breaches: [],
    ...overrides,
  }
}

describe("parseArgs", () => {
  it("measures three runs after one warmup at --concurrency 4 by default, and gates nothing", () => {
    expect(parseArgs([])).toEqual({
      runs: 3,
      warmup: 1,
      concurrency: 4,
      workDir: DEFAULT_WORK_DIR,
      failOnSla: false,
    })
  })

  it("reads every flag", () => {
    expect(parseArgs(["--runs", "5", "--warmup", "0", "--work-dir", "w", "--fail-on-sla"])).toEqual(
      { runs: 5, warmup: 0, concurrency: 4, workDir: resolve("w"), failOnSla: true },
    )
  })

  it.each([
    [["--bogus"], /Unknown flag: --bogus/],
    [["--runs", "0"], /--runs needs a whole number of at least 1/],
    [["--concurrency", "2", "--fail-on-sla"], /set for --concurrency 4, not 2/],
  ])("refuses %j", (argv, message) => {
    expect(() => parseArgs(argv)).toThrow(message)
  })
})

describe("readOutcome", () => {
  it("reads the file counts, each Component's frameworks and classified Symbols, and the Symbols", () => {
    const ir = {
      stats: { totalFiles: 3, parsedFiles: 2 },
      components: [
        { id: "perf-b", frameworks: ["react", "nestjs"] },
        { id: "perf-a", frameworks: [] },
      ],
      symbols: [
        { component: "perf-b", extKind: "framework:nestjs:controller" },
        { component: "perf-b", extKind: "framework:react:component" },
        { component: "perf-b", extKind: "framework:react:component" },
        { component: "perf-b", extKind: "framework:nestjs:route" },
        { component: "perf-a" },
      ],
    }
    expect(readOutcome(ir)).toEqual({
      totalFiles: 3,
      parsedFiles: 2,
      components: [
        { id: "perf-a", frameworks: [], controllers: 0, reactComponents: 0 },
        { id: "perf-b", frameworks: ["nestjs", "react"], controllers: 1, reactComponents: 2 },
      ],
      symbols: 5,
    })
  })
})

describe("measurementFaults", () => {
  it.each([
    ["three runs", {}],
    [
      "one run, which has no other to compare its IR with",
      { runs: 1, exitCodes: [0], deterministic: null },
    ],
  ])("finds none in clean %s over the whole corpus", (_, overrides) => {
    expect(measurementFaults(scan(overrides), outcome(), CORPUS)).toEqual([])
  })

  it.each([
    [
      "a failed scan",
      { failed: "scan", fault: "run 1 of 3: exit 2" },
      {},
      /^The scan failed: run 1 of 3/,
    ],
    [
      "a failed warmup",
      { failed: "warmup", fault: "run 1 of 1: exit 2" },
      {},
      /^The warmup failed: run 1 of 1/,
    ],
    ["an exit other than 0", { exitCodes: [0, 3, 0] }, {}, /Run 2 of 3 exited 3/],
    ["files left unparsed", {}, { parsedFiles: 1100 }, /parsed 1100 of 1200 files/],
    ["a file found beyond the corpus", {}, { totalFiles: 1201 }, /parsed 1200 of 1201 files/],
    [
      "recoverable parse errors",
      { recoverableParseErrors: 2 },
      {},
      /^2 files had recoverable parse errors/,
    ],
    [
      "a Component missing",
      {},
      { components: [component("perf-a")] },
      /Components perf-a; the corpus/,
    ],
    [
      "a Component beyond the corpus",
      {},
      { components: [component("perf-a"), component("perf-b"), component("perf-c")] },
      /Components perf-a, perf-b, perf-c; the corpus has perf-a, perf-b/,
    ],
    [
      "a Component scanned without a framework",
      {},
      { components: [component("perf-a", { frameworks: ["react"] }), component("perf-b")] },
      /^perf-a was scanned without nestjs\.$/,
    ],
    [
      "controllers left unclassified",
      {},
      { components: [component("perf-a"), component("perf-b", { controllers: 2 })] },
      /^perf-b has 2 NestJS controllers classified; the corpus writes 3/,
    ],
    [
      "React components left unclassified",
      {},
      { components: [component("perf-a", { reactComponents: 2 }), component("perf-b")] },
      /^perf-a has 2 React components classified; the corpus writes at least 3/,
    ],
    [
      "fewer Symbols than declarations",
      {},
      { symbols: 5999 },
      /kept 5999 Symbols; the corpus exports 6000/,
    ],
    ["runs that wrote different IRs", { deterministic: false }, {}, /wrote different IRs/],
  ])("names %s", (_, scanOverrides, outcomeOverrides, message) => {
    const faults = measurementFaults(scan(scanOverrides), outcome(outcomeOverrides), CORPUS)
    expect(faults).toHaveLength(1)
    expect(faults[0]).toMatch(message)
  })
})

describe("slaBreaches", () => {
  it("finds none at the thresholds", () => {
    expect(slaBreaches(scan({ wallMsMedian: SLA.wallMs, peakRssKb: SLA.peakRssKb }))).toEqual([])
  })

  it("names the median wall time and the peak RSS above them, in the units measured", () => {
    expect(
      slaBreaches(scan({ wallMsMedian: SLA.wallMs + 0.25, peakRssKb: SLA.peakRssKb + 1 })),
    ).toEqual([
      "The median wall time, 30,000.25 ms, is over 30,000 ms.",
      "The peak RSS, 2,097,153 KiB, is over 2,097,152 KiB.",
    ])
  })
})

describe("exitCodeOf", () => {
  it.each([
    ["a fault, ungated", ["The scan failed: run 1 of 3: exit 2."], [], false, 1],
    ["a breach, ungated", [], ["The peak RSS is over."], false, 0],
    ["a breach, gated", [], ["The peak RSS is over."], true, 1],
    ["neither, gated", [], [], true, 0],
  ])("is the run's for %s", (_, faults, breaches, failOnSla, code) => {
    expect(exitCodeOf(report({ faults, breaches }), { failOnSla })).toBe(code)
  })
})

describe("renderReport", () => {
  it("sets each measurement beside its threshold and says what the scan covered", () => {
    const text = renderReport(report())
    expect(text).toContain("| Median wall time | 6.20 s (6.10–6.50 s) | ≤ 30.00 s | ✓ |")
    expect(text).toContain("| Peak RSS | 811 MiB | ≤ 2,048 MiB | ✓ |")
    expect(text).toContain(
      "Parsed 1,200 of 1,200 files into 2 Components and 11,776 Symbols; the 3 runs wrote the same IR.",
    )
    expect(text).not.toContain("for reference only")
  })

  it("marks a threshold missed and lists why", () => {
    const missed = scan({ peakRssKb: SLA.peakRssKb * 2 })
    const text = renderReport(report({ scan: missed, breaches: slaBreaches(missed) }))
    expect(text).toContain("| Peak RSS | 4,096 MiB | ≤ 2,048 MiB | ✗ |")
    expect(text).toContain("- ✗ The peak RSS, 4,194,304 KiB, is over 2,097,152 KiB.")
  })

  it("says a machine the thresholds are not set for is still failed on a breach", () => {
    const environment = { node: "v24.0.0", cpus: 8, cpuModel: "CPU-B", totalMemGiB: 32 }
    expect(renderReport(report({ environment }))).toContain(
      "not the ones they were set against. `--fail-on-sla` still fails it on a breach.",
    )
  })

  it("reports a failed scan without a table, with the error it threw and its stderr", () => {
    const failed = {
      failed: "scan",
      fault: "run 1 of 3: exit 1",
      thrown: "Error: boom\n    at scan",
      stderr: "error: the scan stopped at ``src/a.ts``\n",
    }
    const text = renderReport(
      report({ scan: failed, outcome: null, faults: measurementFaults(failed, null, CORPUS) }),
    )
    expect(text).not.toContain("| Median wall time")
    expect(text).toContain("- ✗ The scan failed: run 1 of 3: exit 1.")
    expect(text).toContain("The error the run threw:\n\n```\nError: boom\n    at scan\n```")
    expect(text).toContain("Its stderr:\n\n```\nerror: the scan stopped at ``src/a.ts``\n```")
  })

  it("fences stderr past the longest run of backticks it holds, from its first line written", () => {
    const failed = { failed: "scan", fault: "run 1 of 3: exit 1", stderr: "\n\na ```` b" }
    const text = renderReport(report({ scan: failed, outcome: null, faults: ["x"] }))
    expect(text).toContain("`````\na ```` b\n`````")
  })

  it.each([
    ["shows the scan's stderr beside a fault", ["The scan parsed 1 of 2 files."], true],
    ["leaves it out of a clean report", [], false],
  ])("%s", (_, faults, shown) => {
    const text = renderReport(
      report({ scan: scan({ warnings: "1 file(s) had recoverable parse errors" }), faults }),
    )
    expect(text.includes("The scan's stderr:")).toBe(shown)
  })
})

// Nothing else imports the entry script, so an export it lost would surface only when run.
describe("run.mjs", () => {
  it("loads every module it imports and answers", () => {
    const result = spawnSync(process.execPath, [resolve(HERE, "../run.mjs"), "--bogus"], {
      encoding: "utf8",
      timeout: 30_000,
    })
    expect(result.stderr).not.toMatch(/SyntaxError/)
    expect(result.stderr).toMatch(/Unknown flag: --bogus/)
    expect(result.status).toBe(1)
  })
})
