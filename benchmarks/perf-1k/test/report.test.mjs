import { spawnSync } from "node:child_process"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  DEFAULT_WORK_DIR,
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
  components: [{ id: "perf-a" }, { id: "perf-b" }],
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
    ...overrides,
  }
}

function outcome(overrides = {}) {
  return {
    totalFiles: 1200,
    parsedFiles: 1200,
    components: ["perf-a", "perf-b"],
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
  it("reads the file counts, the Component ids in order and the Symbol count", () => {
    const ir = {
      stats: { totalFiles: 3, parsedFiles: 2 },
      components: [{ id: "perf-b" }, { id: "perf-a" }],
      symbols: [{}, {}],
    }
    expect(readOutcome(ir)).toEqual({
      totalFiles: 3,
      parsedFiles: 2,
      components: ["perf-a", "perf-b"],
      symbols: 2,
    })
  })
})

describe("measurementFaults", () => {
  it("finds none in clean runs over the whole corpus", () => {
    expect(measurementFaults(scan(), outcome(), CORPUS)).toEqual([])
  })

  it.each([
    ["a failed scan", { failed: "scan", fault: "run 1 of 3: exit 2" }, {}, /scan failed: run 1/],
    ["an exit other than 0", { exitCodes: [0, 3, 0] }, {}, /Run 2 of 3 exited 3/],
    ["files left unparsed", {}, { parsedFiles: 1100 }, /parsed 1100 of 1200 files/],
    ["a Component missing", {}, { components: ["perf-a"] }, /Components perf-a; the corpus/],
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

  it("names the median wall time and the peak RSS above them", () => {
    expect(
      slaBreaches(scan({ wallMsMedian: SLA.wallMs + 1, peakRssKb: SLA.peakRssKb + 1024 })),
    ).toEqual([
      "The median wall time, 30.00 s, is over 30.00 s.",
      "The peak RSS, 2,049 MiB, is over 2,048 MiB.",
    ])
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
    expect(text).toContain("- ✗ The peak RSS, 4,096 MiB, is over 2,048 MiB.")
  })

  it("says the thresholds are a reference on a machine they are not set for", () => {
    const environment = { node: "v24.0.0", cpus: 8, cpuModel: "CPU-B", totalMemGiB: 32 }
    expect(renderReport(report({ environment }))).toContain("for reference only")
  })

  it("reports a failed scan without a table", () => {
    const failed = { failed: "scan", fault: "run 1 of 3: exit 2" }
    const text = renderReport(
      report({ scan: failed, outcome: null, faults: measurementFaults(failed, null, CORPUS) }),
    )
    expect(text).not.toContain("| Median wall time")
    expect(text).toContain("- ✗ The scan failed: run 1 of 3: exit 2.")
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
