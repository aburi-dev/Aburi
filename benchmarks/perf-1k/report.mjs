import { tmpdir } from "node:os"
import { resolve } from "node:path"
import { requireCount, requireValue } from "@aburi/benchmark-public-repos/args.mjs"

export const DEFAULT_WORK_DIR = resolve(tmpdir(), "aburi-perf-1k")

/** The thresholds hold for `--concurrency 4` on a 4-core runner. */
export const SLA = { wallMs: 30_000, peakRssKb: 2 * 1024 * 1024, concurrency: 4, cpus: 4 }

export function parseArgs(argv) {
  const options = {
    runs: 3,
    warmup: 1,
    concurrency: SLA.concurrency,
    workDir: DEFAULT_WORK_DIR,
    failOnSla: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--runs") options.runs = requireCount(argv, ++i, "--runs", 1)
    else if (arg === "--warmup") options.warmup = requireCount(argv, ++i, "--warmup", 0)
    else if (arg === "--concurrency") {
      options.concurrency = requireCount(argv, ++i, "--concurrency", 1)
    } else if (arg === "--work-dir")
      options.workDir = resolve(requireValue(argv, ++i, "--work-dir"))
    else if (arg === "--fail-on-sla") options.failOnSla = true
    else throw new Error(`Unknown flag: ${arg}`)
  }
  if (options.failOnSla && options.concurrency !== SLA.concurrency) {
    throw new Error(
      `--fail-on-sla holds the scan to thresholds set for --concurrency ${SLA.concurrency}, ` +
        `not ${options.concurrency}.`,
    )
  }
  return options
}

export function readOutcome(ir) {
  const stats = ir.stats ?? {}
  return {
    totalFiles: stats.totalFiles ?? null,
    parsedFiles: stats.parsedFiles ?? null,
    components: (ir.components ?? []).map((component) => component.id).sort(),
    symbols: ir.symbols?.length ?? null,
  }
}

/**
 * Why the runs do not count as a measurement of the corpus: a scan that failed, or that covered
 * less than the corpus, is fast for the wrong reason.
 */
export function measurementFaults(scan, outcome, corpus) {
  if (scan.failed) return [`The scan failed: ${scan.fault}.`]
  const faults = []
  const unclean = scan.exitCodes.findIndex((code) => code !== 0)
  if (unclean !== -1) {
    faults.push(`Run ${unclean + 1} of ${scan.runs} exited ${scan.exitCodes[unclean]}, not 0.`)
  }
  if (outcome.totalFiles !== corpus.files || outcome.parsedFiles !== corpus.files) {
    faults.push(
      `The scan parsed ${outcome.parsedFiles} of ${outcome.totalFiles} files; the corpus holds ` +
        `${corpus.files}.`,
    )
  }
  const expected = corpus.components.map((component) => component.id).sort()
  if (outcome.components.join(",") !== expected.join(",")) {
    faults.push(
      `The scan found the Components ${outcome.components.join(", ") || "(none)"}; the corpus ` +
        `has ${expected.join(", ")}.`,
    )
  }
  if (scan.deterministic === false) faults.push(`The ${scan.runs} runs wrote different IRs.`)
  return faults
}

export function slaBreaches(scan) {
  if (scan.failed) return []
  const breaches = []
  if (scan.wallMsMedian > SLA.wallMs) {
    breaches.push(
      `The median wall time, ${seconds(scan.wallMsMedian)}, is over ${seconds(SLA.wallMs)}.`,
    )
  }
  if (scan.peakRssKb > SLA.peakRssKb) {
    breaches.push(
      `The peak RSS, ${mebibytes(scan.peakRssKb)}, is over ${mebibytes(SLA.peakRssKb)}.`,
    )
  }
  return breaches
}

export function renderReport(report) {
  const { scan, outcome, corpus, environment, options } = report
  const lines = [
    "## Reference corpus scan",
    "",
    `${count(corpus.files)} files in ${corpus.components.length} Components, ` +
      `\`aburi scan --concurrency ${options.concurrency}\`, ${options.runs} measured ` +
      `${options.runs === 1 ? "run" : "runs"} after ${options.warmup} warmup, at ` +
      `\`${report.commit?.slice(0, 7) ?? "unknown"}\`${report.dirty ? " (uncommitted changes)" : ""} ` +
      `on ${environment.cpus} × ${environment.cpuModel}, ${environment.totalMemGiB} GiB, ` +
      `Node ${environment.node}.`,
    "",
  ]
  if (environment.cpus !== SLA.cpus || options.concurrency !== SLA.concurrency) {
    lines.push(
      `> The thresholds are set for \`--concurrency ${SLA.concurrency}\` on ${SLA.cpus} cores, ` +
        "so this run is measured against them for reference only.",
      "",
    )
  }
  if (!scan.failed) {
    const wallMark = scan.wallMsMedian <= SLA.wallMs ? "✓" : "✗"
    const rssMark = scan.peakRssKb <= SLA.peakRssKb ? "✓" : "✗"
    lines.push(
      "|  | Measured | Threshold |  |",
      "|---|---|---|---|",
      `| Median wall time | ${seconds(scan.wallMsMedian)} (${(scan.wallMsMin / 1000).toFixed(2)}–` +
        `${seconds(scan.wallMsMax)}) | ≤ ${seconds(SLA.wallMs)} | ${wallMark} |`,
      `| Peak RSS | ${mebibytes(scan.peakRssKb)} | ≤ ${mebibytes(SLA.peakRssKb)} | ${rssMark} |`,
      "",
    )
  }
  if (outcome !== null) {
    lines.push(
      `Parsed ${count(outcome.parsedFiles)} of ${count(outcome.totalFiles)} files into ` +
        `${outcome.components.length} Components and ${count(outcome.symbols)} Symbols` +
        (scan.deterministic === true ? `; the ${scan.runs} runs wrote the same IR.` : "."),
      "",
    )
  }
  for (const fault of [...report.faults, ...report.breaches]) lines.push(`- ✗ ${fault}`)
  if (report.faults.length + report.breaches.length > 0) lines.push("")
  return `${lines.join("\n").trimEnd()}\n`
}

function seconds(ms) {
  return `${(ms / 1000).toFixed(2)} s`
}

function mebibytes(kb) {
  return `${count(Math.round(kb / 1024))} MiB`
}

function count(value) {
  return value == null ? "—" : value.toLocaleString("en-US")
}
