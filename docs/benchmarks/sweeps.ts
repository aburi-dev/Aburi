import { readdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"

/** One monthly sweep of the public-repository benchmark, reduced to what the page draws. */
export interface Sweep {
  /** The day the sweep ran, which names its results file. */
  readonly date: string
  /** Whether the sweep's results sit beside hand-written notes on what it found. */
  readonly notes: boolean
  readonly version: string | null
  readonly commit: string | null
  readonly runner: string
  readonly node: string | null
  /** The peak RSS a scan or a diff was held to, when the sweep recorded one. */
  readonly rssBudgetMiB: number | null
  /** The commit the previous sweep measured, rebuilt and measured again on this sweep's runner. */
  readonly sameRunnerCommit: string | null
  readonly repositories: readonly RepositoryRun[]
}

export interface RepositoryRun {
  readonly id: string
  /** Why the harness could not measure the repository, or null when it could. */
  readonly failure: string | null
  /** The language plugins `aburi init` detected for it. */
  readonly languages: readonly string[]
  readonly files: number | null
  readonly scanMs: number | null
  readonly scanRssMiB: number | null
  readonly diffMs: number | null
  readonly diffRssMiB: number | null
  readonly reportBytes: number | null
  readonly calls: CallCounts | null
  readonly sameRunner: SameRunnerScan | null
}

/** The scan of `Sweep.sameRunnerCommit`, interleaved with this sweep's own on one runner. */
export interface SameRunnerScan {
  readonly scanMs: number
  readonly scanRssMiB: number | null
}

/** Where the calls of the code a repository's authors wrote went; the buckets sum to `total`. */
export interface CallCounts {
  readonly total: number
  readonly resolved: number
  /** The calls that could reach workspace code: all but `external`. Older sweeps did not record it. */
  readonly reachable: number | null
  readonly localScope: number
  readonly external: number
  readonly dynamic: number
  readonly noMatch: number
  readonly ambiguous: number
}

const KIB = 1024
const SWEEP_FILE = /^(\d{4}-\d{2}-\d{2})\.json$/

/** Every sweep recorded in `@aburi/benchmark-public-repos`, oldest first. */
export function readSweeps(directory: string = resultsDirectory()): Sweep[] {
  const names = readdirSync(directory)
  return names
    .map((name) => SWEEP_FILE.exec(name)?.[1])
    .filter((date): date is string => date !== undefined)
    .sort()
    .map((date) =>
      sweepFrom(
        date,
        JSON.parse(readFileSync(join(directory, `${date}.json`), "utf8")),
        names.includes(`${date}-notes.md`),
      ),
    )
}

function resultsDirectory(): string {
  const require = createRequire(import.meta.url)
  return join(dirname(require.resolve("@aburi/benchmark-public-repos/package.json")), "results")
}

export function sweepFrom(date: string, file: unknown, notes = false): Sweep {
  const sweep = record(file)
  const environment = record(sweep.environment)
  const options = record(sweep.options)
  const baseline = record(sweep.baseline)
  if (!Array.isArray(sweep.results)) {
    throw new Error(`The ${date} sweep has no results.`)
  }
  return {
    date,
    notes,
    version: text(sweep.generator),
    commit: text(sweep.commit),
    runner: `${count(environment.cpus) ?? "?"}× ${text(environment.cpuModel) ?? "unknown CPU"}`,
    node: text(environment.node),
    rssBudgetMiB: count(options.failOverRss),
    sameRunnerCommit: baseline.failed === undefined ? text(baseline.commit) : null,
    repositories: sweep.results.map(repositoryFrom),
  }
}

function repositoryFrom(entry: unknown): RepositoryRun {
  const result = record(entry)
  const scan = record(result.scan)
  const diff = record(result.diff)
  const metrics = record(result.metrics)
  const sameRunnerScan = record(record(result.baseline).scan)
  const sameRunnerMs = count(sameRunnerScan.wallMsMedian)
  return {
    id: text(result.id) ?? "?",
    failure: text(result.failed),
    languages: names(record(result.detected).languages),
    files: count(metrics.parsedFiles),
    scanMs: count(scan.wallMsMedian),
    scanRssMiB: mebibytes(scan.peakRssKb),
    diffMs: count(diff.wallMs),
    diffRssMiB: mebibytes(diff.peakRssKb),
    reportBytes: count(diff.reportBytes),
    calls: callsFrom(metrics),
    sameRunner:
      sameRunnerMs === null
        ? null
        : { scanMs: sameRunnerMs, scanRssMiB: mebibytes(sameRunnerScan.peakRssKb) },
  }
}

function callsFrom(metrics: Record<string, unknown>): CallCounts | null {
  const total = count(metrics.totalCalls)
  const resolved = count(metrics.resolvedCalls)
  const unresolved = record(metrics.unresolved)
  if (total === null || resolved === null) return null
  return {
    total,
    resolved,
    reachable: count(metrics.reachableCalls),
    localScope: count(unresolved.localScope) ?? 0,
    external: count(unresolved.external) ?? 0,
    dynamic: count(unresolved.dynamic) ?? 0,
    noMatch: count(unresolved.noMatch) ?? 0,
    ambiguous: count(unresolved.ambiguous) ?? 0,
  }
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null
}

function names(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((name): name is string => typeof name === "string")
    : []
}

function mebibytes(kibibytes: unknown): number | null {
  const value = count(kibibytes)
  return value === null ? null : value / KIB
}
