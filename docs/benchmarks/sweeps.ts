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
  readonly repositories: readonly RepositoryRun[]
}

export type RepositoryRun = MeasuredRun | FailedRun

interface PinnedRepository {
  readonly id: string
  /** The commit the repository is pinned at: its numbers compare only with the same commit's. */
  readonly head: string | null
}

export interface FailedRun extends PinnedRepository {
  readonly failure: Failure
}

/** The stage the harness could not get past, and what it said there. */
export interface Failure {
  readonly stage: string
  readonly fault: string | null
}

export interface MeasuredRun extends PinnedRepository {
  readonly failure: null
  /** The language plugins `aburi init` detected for it. */
  readonly languages: readonly string[]
  readonly files: number
  readonly scanMs: number
  readonly scanRssMiB: number
  /** Null when the sweep ran no diff. */
  readonly diff: DiffRun | null
  readonly calls: CallCounts
}

export interface DiffRun {
  readonly rssMiB: number
  /** The size of the `diff.md` it wrote; sweeps before the field was recorded leave it null. */
  readonly reportBytes: number | null
}

/** Where the calls of the code a repository's authors wrote went; the buckets sum to `total`. */
export interface CallCounts {
  readonly total: number
  readonly resolved: number
  /** The calls that could reach workspace code: all but `external`. */
  readonly reachable: number
  readonly localScope: number
  readonly external: number
  readonly dynamic: number
  readonly noMatch: number
  readonly ambiguous: number
}

const KIB = 1024
const SWEEP_FILE = /^(\d{4}-\d{2}-\d{2})\.json$/
// 3 is a diff that completed and whose gate fired.
const COMPLETED_DIFF_EXIT_CODES: readonly unknown[] = [0, 3]

/** Every sweep recorded in `@aburi/benchmark-public-repos`, oldest first. */
export function readSweeps(directory: string = resultsDirectory()): Sweep[] {
  return sweepDates(readdirSync(directory)).map(({ date, notes }) => {
    const path = join(directory, `${date}.json`)
    let file: unknown
    try {
      file = JSON.parse(readFileSync(path, "utf8"))
    } catch (error) {
      throw new Error(`${path} is not a readable results file.`, { cause: error })
    }
    return sweepFrom(date, file, notes)
  })
}

/** The dated results files among a directory's names, oldest first, and whether notes sit beside each. */
export function sweepDates(names: readonly string[]): { date: string; notes: boolean }[] {
  return names
    .map((name) => SWEEP_FILE.exec(name)?.[1])
    .filter((date): date is string => date !== undefined)
    .sort()
    .map((date) => ({ date, notes: names.includes(`${date}-notes.md`) }))
}

function resultsDirectory(): string {
  const require = createRequire(import.meta.url)
  return join(dirname(require.resolve("@aburi/benchmark-public-repos/package.json")), "results")
}

export function sweepFrom(date: string, file: unknown, notes = false): Sweep {
  const where = `The ${date} sweep`
  const sweep = record(file)
  if (!Array.isArray(sweep.results)) throw new Error(`${where} has no results.`)
  const environment = record(sweep.environment)
  const cpus = count(environment.cpus)
  const cpuModel = text(environment.cpuModel)
  if (cpus === null || cpuModel === null) throw new Error(`${where} records no runner.`)
  return {
    date,
    notes,
    version: text(sweep.generator),
    commit: text(sweep.commit),
    runner: `${cpus}× ${cpuModel}`,
    node: text(environment.node),
    rssBudgetMiB: count(record(sweep.options).failOverRss),
    repositories: sweep.results.map((entry: unknown) => repositoryFrom(entry, where)),
  }
}

function repositoryFrom(entry: unknown, where: string): RepositoryRun {
  const result = record(entry)
  const id = text(result.id)
  if (id === null) throw new Error(`${where} has a result with no id.`)
  const head = text(result.head)
  const stage = text(result.failed)
  if (stage !== null) return { id, head, failure: { stage, fault: text(result.fault) } }

  const of = `${where}'s ${id} result`
  const diffFailure = failedDiff(result.diff, of)
  if (diffFailure !== null) return { id, head, failure: diffFailure }
  const scan = record(result.scan)
  const metrics = record(result.metrics)
  return {
    id,
    head,
    failure: null,
    languages: names(record(result.detected).languages),
    files: required(metrics, "parsedFiles", `${of}'s metrics`),
    scanMs: required(scan, "wallMsMedian", `${of}'s scan`),
    scanRssMiB: required(scan, "peakRssKb", `${of}'s scan`) / KIB,
    diff: diffFrom(result.diff, of),
    calls: callsFrom(metrics, of),
  }
}

function failedDiff(value: unknown, of: string): Failure | null {
  if (value === undefined) return null
  const diff = record(value)
  if (!("exitCode" in diff)) throw new Error(`${of}'s diff has no exitCode.`)
  if (COMPLETED_DIFF_EXIT_CODES.includes(diff.exitCode)) return null
  const exit = count(diff.exitCode)
  return { stage: "diff", fault: exit === null ? "ended by a signal" : `exit ${exit}` }
}

function diffFrom(value: unknown, of: string): DiffRun | null {
  if (value === undefined) return null
  const diff = record(value)
  return {
    rssMiB: required(diff, "peakRssKb", `${of}'s diff`) / KIB,
    reportBytes: count(diff.reportBytes),
  }
}

function callsFrom(metrics: Record<string, unknown>, of: string): CallCounts {
  const where = `${of}'s metrics`
  const unresolved = record(metrics.unresolved)
  const buckets = {
    resolved: required(metrics, "resolvedCalls", where),
    localScope: required(unresolved, "localScope", `${where}.unresolved`),
    external: required(unresolved, "external", `${where}.unresolved`),
    dynamic: required(unresolved, "dynamic", `${where}.unresolved`),
    noMatch: required(unresolved, "noMatch", `${where}.unresolved`),
    ambiguous: required(unresolved, "ambiguous", `${where}.unresolved`),
  }
  const total = required(metrics, "totalCalls", where)
  if (Object.values(buckets).reduce((sum, calls) => sum + calls, 0) !== total) {
    throw new Error(`${of}: its call buckets do not sum to its ${total} calls.`)
  }
  return { total, reachable: total - buckets.external, ...buckets }
}

function required(object: Record<string, unknown>, key: string, where: string): number {
  const value = count(object[key])
  if (value === null) throw new Error(`${where} has no ${key}.`)
  return value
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
