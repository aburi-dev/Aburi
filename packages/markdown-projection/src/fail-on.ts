import type { Summary } from "@aburi/types"

/** @deprecated Use `FailOnToken` of `@aburi/cli`. Removed in the next major version. */
export type FailOnStatus =
  | "added"
  | "removed"
  | "removed:duplicate"
  | "changed"
  | "moved"
  | "moved+changed"
  | "dropped-toggled"
  | "dropped-toggled:to-dropped"
  | "dropped-toggled:to-kept"
  | "unknown"

/** @deprecated Use `parseFailOn` of `@aburi/cli`, which refuses a status it does not know. Removed in the next major version. */
export const FAIL_ON_STATUSES = [
  "added",
  "removed",
  "removed:duplicate",
  "changed",
  "moved",
  "moved+changed",
  "dropped-toggled",
  "dropped-toggled:to-dropped",
  "dropped-toggled:to-kept",
  "unknown",
] as const

/** @deprecated `aburi diff --fail-on` compares with `>` alone. Removed in the next major version. */
export type FailOnComparator = ">" | ">=" | "==" | "<="

/** @deprecated Use `FailOnClause` of `@aburi/cli`. Removed in the next major version. */
export type FailOnClause =
  | { kind: "bare"; status: FailOnStatus }
  | {
      kind: "threshold"
      status: FailOnStatus
      comparator: FailOnComparator
      count: number
    }

/** @deprecated `evaluateFailOn` of `@aburi/cli` counts these itself. Removed in the next major version. */
export interface DroppedToggledBreakdown {
  toDropped: number
  toKept: number
}

/** @deprecated Use `formatFailOnMessage` of `@aburi/cli`. Removed in the next major version. */
export function formatFailOnClause(clause: FailOnClause): string {
  if (clause.kind === "bare") return clause.status
  return `${clause.status}:${clause.comparator}${clause.count}`
}

/** @deprecated Use `formatFailOnMessage` of `@aburi/cli`. Removed in the next major version. */
export function formatFailOnTriggered(clause: FailOnClause, observed: number): string {
  return `--fail-on ${formatFailOnClause(clause)} tripped (observed: ${observed} ${clause.status} symbols)`
}

/**
 * @deprecated Use `evaluateFailOn` of `@aburi/cli`, the gate `aburi diff --fail-on` runs: this one
 * takes another grammar and counts, so the two can disagree. Removed in the next major version.
 */
export function evaluateFailOn(
  clause: FailOnClause,
  summary: Summary,
  droppedToggledBreakdown?: DroppedToggledBreakdown,
): { triggered: boolean; observed: number } {
  const observed = observedCount(clause.status, summary, droppedToggledBreakdown)
  if (clause.kind === "bare") return { triggered: observed > 0, observed }
  const { comparator, count } = clause
  return { triggered: compare(observed, comparator, count), observed }
}

function compare(observed: number, comparator: FailOnComparator, threshold: number): boolean {
  switch (comparator) {
    case ">":
      return observed > threshold
    case ">=":
      return observed >= threshold
    case "==":
      return observed === threshold
    case "<=":
      return observed <= threshold
    default:
      return assertNeverComparator(comparator)
  }
}

function observedCount(
  status: FailOnStatus,
  summary: Summary,
  droppedToggledBreakdown: DroppedToggledBreakdown | undefined,
): number {
  switch (status) {
    case "added":
      return summary.added
    case "removed":
      return summary.removed - removedDuplicates(summary)
    case "removed:duplicate":
      return removedDuplicates(summary)
    case "changed":
      return summary.changed
    case "moved":
      return summary.moved
    case "moved+changed":
      return summary.movedChanged
    case "dropped-toggled":
      return summary.droppedToggled
    case "unknown":
      return summary.unknown ?? 0
    case "dropped-toggled:to-dropped":
      return requireBreakdown(droppedToggledBreakdown, status).toDropped
    case "dropped-toggled:to-kept":
      return requireBreakdown(droppedToggledBreakdown, status).toKept
    default:
      return assertNeverStatus(status)
  }
}

function requireBreakdown(
  breakdown: DroppedToggledBreakdown | undefined,
  status: FailOnStatus,
): DroppedToggledBreakdown {
  if (breakdown === undefined) {
    throw new Error(
      `evaluateFailOn: clause status "${status}" requires droppedToggledBreakdown; supply toDropped/toKept counts to prevent silent zero-observation gates.`,
    )
  }
  return breakdown
}

function removedDuplicates(summary: Summary): number {
  const duplicates = summary.removedDuplicates ?? 0
  if (duplicates > summary.removed) {
    throw new Error(
      `evaluateFailOn: summary.removedDuplicates (${duplicates}) exceeds summary.removed (${summary.removed}), which counts them; a gate on either would read a negative or overstated count.`,
    )
  }
  return duplicates
}

function assertNeverComparator(value: never): never {
  throw new Error(`Unhandled FailOnComparator: ${JSON.stringify(value)}`)
}

function assertNeverStatus(value: never): never {
  throw new Error(`Unhandled FailOnStatus: ${JSON.stringify(value)}`)
}
