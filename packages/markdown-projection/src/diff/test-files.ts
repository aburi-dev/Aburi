import type { SymbolChange } from "@aburi/types"
import { counted } from "../format"
import { dependencyRows } from "./dependency-changes"
import type { FoldedDependencies } from "./folded-dependencies"
import type { Locator } from "./locations"
import {
  indexChanged,
  indexConfidence,
  indexDroppedToggled,
  indexMoved,
  indexRemoved,
  indexSymbols,
  indexUnknown,
} from "./names-only"
import { type ChangedEntry, NO_INTERNAL_ENTRIES, partition } from "./partition"

export function renderTestFiles(
  changes: readonly SymbolChange[],
  dependencies: FoldedDependencies,
  locate: Locator,
): string[] {
  const buckets = partition(changes, NO_INTERNAL_ENTRIES)
  // Moved + Changed lists a moved pair whole, so the delta groups take only what stayed put.
  const stayed = (items: readonly ChangedEntry[]) =>
    items.filter((item) => item.status === "changed")
  const groups: ReadonlyArray<readonly [readonly [string, string], readonly string[], number?]> = [
    [["API change", "API changes"], indexChanged(stayed(buckets.apiChanged), locate)],
    [["logic change", "logic changes"], indexChanged(stayed(buckets.logicOnly), locate)],
    [["type change", "type changes"], indexChanged(stayed(buckets.shapeOnly), locate)],
    [["added", "added"], indexSymbols(buckets.added, locate)],
    [["removed", "removed"], indexRemoved(buckets.removed, locate)],
    [["unknown", "unknown"], indexUnknown(buckets.unknown, locate)],
    [["moved + changed", "moved + changed"], indexMoved(buckets.movedChanged, locate)],
    [["moved", "moved"], indexMoved(buckets.moved, locate)],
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
    [["dropped change", "dropped changes"], indexDroppedToggled(buckets.droppedToggled, locate)],
    [
      ["confidence change", "confidence changes"],
      indexConfidence(stayed(buckets.confidenceOnly), locate),
    ],
    [
      ["rename-only change", "rename-only changes"],
      indexChanged(stayed(buckets.renamedOnly), locate),
    ],
    [
      ["syntax-only change", "syntax-only changes"],
      indexChanged(stayed(buckets.syntaxOnly), locate),
    ],
  ]
  return groups
    .filter(([, rows]) => rows.length > 0)
    .flatMap(([[one, many], rows, count = rows.length], index) => [
      ...(index === 0 ? [] : [""]),
      `**${counted(count, one, many)}**`,
      ...rows,
    ])
}
