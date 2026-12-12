import { tmpdir } from "node:os"
import { resolve } from "node:path"
import { requireCount, requireValue } from "@aburi/benchmark-public-repos/args.mjs"

export const DEFAULT_WORK_DIR = resolve(tmpdir(), "aburi-perf-1k")

/**
 * The thresholds are set for `--concurrency 4` on a 4-core runner. `--fail-on-sla` holds a run to
 * them on any machine, though elsewhere its numbers are not the ones they were set against.
 */
export const SLA = { wallMs: 30_000, peakRssKb: 2 * 1024 * 1024, concurrency: 4, cpus: 4 }

const CONTROLLER = "framework:nestjs:controller"
const REACT_COMPONENT = "framework:react:component"
const FRAMEWORKS = ["nestjs", "react"]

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
  const classified = new Map()
  for (const { component, extKind } of ir.symbols ?? []) {
    if (extKind !== CONTROLLER && extKind !== REACT_COMPONENT) continue
    const counts = classified.get(component) ?? { controllers: 0, reactComponents: 0 }
    if (extKind === CONTROLLER) counts.controllers++
    else counts.reactComponents++
    classified.set(component, counts)
  }
  return {
    totalFiles: stats.totalFiles ?? null,
    parsedFiles: stats.parsedFiles ?? null,
    components: (ir.components ?? [])
      .map(({ id, frameworks }) => ({
        id,
        frameworks: [...(frameworks ?? [])].sort(),
        ...(classified.get(id) ?? { controllers: 0, reactComponents: 0 }),
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    symbols: ir.symbols?.length ?? null,
  }
}

/**
 * Why the runs do not count as a measurement of the corpus: a scan that failed, or that did less
 * than the whole corpus asks of it, is fast for the wrong reason.
 */
export function measurementFaults(scan, outcome, corpus) {
  if (scan.failed === "warmup") return [`The warmup failed: ${scan.fault}.`]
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
  if (scan.recoverableParseErrors > 0) {
    faults.push(
      `${scan.recoverableParseErrors} files had recoverable parse errors; the corpus parses clean.`,
    )
  }
  const found = outcome.components.map((component) => component.id)
  const expected = corpus.components.map((component) => component.id).sort()
  if (found.join(",") !== expected.join(",")) {
    faults.push(
      `The scan found the Components ${found.join(", ") || "(none)"}; the corpus has ` +
        `${expected.join(", ")}.`,
    )
  }
  for (const { id, features } of corpus.components) {
    const component = outcome.components.find((candidate) => candidate.id === id)
    if (component === undefined) continue
    const missing = FRAMEWORKS.filter((framework) => !component.frameworks.includes(framework))
    if (missing.length > 0) faults.push(`${id} was scanned without ${missing.join(" or ")}.`)
    if (component.controllers < features) {
      faults.push(
        `${id} has ${component.controllers} NestJS controllers classified; the corpus writes ` +
          `${features}.`,
      )
    }
    if (component.reactComponents < features) {
      faults.push(
        `${id} has ${component.reactComponents} React components classified; the corpus writes ` +
          `at least ${features}.`,
      )
    }
  }
  if (outcome.symbols < corpus.declarations) {
    faults.push(
      `The scan kept ${outcome.symbols} Symbols; the corpus exports ${corpus.declarations} ` +
        "declarations, each one of them.",
    )
  }
  if (scan.deterministic === false) faults.push(`The ${scan.runs} runs wrote different IRs.`)
  return faults
}

export function slaBreaches(scan) {
  if (scan.failed) return []
  const breaches = []
  // In the units measured, so a value just over its threshold does not round onto it.
  if (scan.wallMsMedian > SLA.wallMs) {
    breaches.push(
      `The median wall time, ${milliseconds(scan.wallMsMedian)}, is over ` +
        `${milliseconds(SLA.wallMs)}.`,
    )
  }
  if (scan.peakRssKb > SLA.peakRssKb) {
    breaches.push(
      `The peak RSS, ${kibibytes(scan.peakRssKb)}, is over ${kibibytes(SLA.peakRssKb)}.`,
    )
  }
  return breaches
}

/** The run's exit code: 1 when it measured nothing, or when it breached and is gated. */
export function exitCodeOf(report, { failOnSla }) {
  return report.faults.length > 0 || (failOnSla && report.breaches.length > 0) ? 1 : 0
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
        "so this run's numbers are not the ones they were set against. `--fail-on-sla` still " +
        "fails it on a breach.",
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
  const output = scan.failed
    ? [
        ["The error the run threw", scan.thrown],
        ["Its stderr", scan.stderr],
      ]
    : [["The scan's stderr", report.faults.length > 0 ? scan.warnings : null]]
  for (const [heading, text] of output) {
    if (text) lines.push(`${heading}:`, "", ...codeBlock(text), "")
  }
  return `${lines.join("\n").trimEnd()}\n`
}

// A fence longer than any run of backticks in the text, so the text cannot close it.
function codeBlock(text) {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const fence = "`".repeat(Math.max(3, longest + 1))
  return [fence, text.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd(), fence]
}

function seconds(ms) {
  return `${(ms / 1000).toFixed(2)} s`
}

function milliseconds(ms) {
  return `${ms.toLocaleString("en-US", { maximumFractionDigits: 2 })} ms`
}

function kibibytes(kb) {
  return `${count(kb)} KiB`
}

function mebibytes(kb) {
  return `${count(Math.round(kb / 1024))} MiB`
}

function count(value) {
  return value == null ? "—" : value.toLocaleString("en-US")
}
