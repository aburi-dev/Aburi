import type { SymbolChange } from "@aburi/types"
import { counted } from "../format"
import { dependencyRows } from "./dependency-changes"
import type { FoldedDependencies } from "./folded-dependencies"
import {
  indexChanged,
  indexConfidence,
  indexDroppedToggled,
  indexMoved,
  indexRemoved,
  indexSymbols,
  indexUnknown,
} from "./names-only"
import { type ChangedEntry, partition } from "./partition"

export function renderTestFiles(
  changes: readonly SymbolChange[],
  dependencies: FoldedDependencies,
): string[] {
  const buckets = partition(changes)
  // Moved + Changed lists a moved pair whole, so the delta groups take only what stayed put.
  const stayed = (items: readonly ChangedEntry[]) =>
    items.filter((item) => item.status === "changed")
  const groups: ReadonlyArray<readonly [readonly [string, string], readonly string[], number?]> = [
    [["API change", "API changes"], indexChanged(stayed(buckets.apiChanged))],
    [["logic change", "logic changes"], indexChanged(stayed(buckets.logicOnly))],
    [["added", "added"], indexSymbols(buckets.added)],
    [["removed", "removed"], indexRemoved(buckets.removed)],
    [["unknown", "unknown"], indexUnknown(buckets.unknown)],
    [["moved + changed", "moved + changed"], indexMoved(buckets.movedChanged)],
    [["moved", "moved"], indexMoved(buckets.moved)],
    // A row holds every edge between one pair of files, and the count is of edges.
    [
      ["dependency added", "dependencies added"],
      dependencyRows(dependencies.added),
      dependencies.added.length,
    ],
    [
      ["dependency removed", "dependencies removed"],
      dependencyRows(dependencies.removed),
      dependencies.removed.length,
    ],
    [["dropped change", "dropped changes"], indexDroppedToggled(buckets.droppedToggled)],
    [["confidence change", "confidence changes"], indexConfidence(stayed(buckets.confidenceOnly))],
    [["syntax-only change", "syntax-only changes"], indexChanged(stayed(buckets.syntaxOnly))],
  ]
  return groups
    .filter(([, rows]) => rows.length > 0)
    .flatMap(([[one, many], rows, count = rows.length], index) => [
      ...(index === 0 ? [] : [""]),
      `**${counted(count, one, many)}**`,
      ...rows,
    ])
}
