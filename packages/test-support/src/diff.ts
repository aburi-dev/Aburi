import {
  type ComponentDiff,
  DIFF_SCHEMA_URL,
  type DiffResult,
  type Symbol as IRSymbol,
  type MatchRationale,
  type PublicNameChange,
  type SliceRecord,
  type Summary,
  type SymbolAdded,
  type SymbolChange,
  type SymbolChanged,
  type SymbolDelta,
  type SymbolMoved,
  type SymbolMovedChanged,
  type SymbolRemoved,
} from "@aburi/types"
import { expect } from "vitest"
import { component, sliceId } from "./ir"

/** The Slice of `members` in the order given, under an id made from the first. */
export function sliceOf(...members: readonly IRSymbol[]): SliceRecord {
  return { id: sliceId(`slice:${members[0]?.id}`), members: members.map((member) => member.id) }
}

export function emptySummary(): Summary {
  return {
    added: 0,
    removed: 0,
    moved: 0,
    movedChanged: 0,
    changed: 0,
    droppedToggled: 0,
    unchanged: 0,
    droppedAdded: 0,
    droppedRemoved: 0,
    componentsAdded: 0,
    componentsRemoved: 0,
    componentsChanged: 0,
    depsAdded: 0,
    depsRemoved: 0,
  }
}

/** A diff of `main` against `HEAD` that reports nothing, with `overrides` laid over it. */
export function makeDiff(overrides: Partial<DiffResult> = {}): DiffResult {
  return {
    $schema: DIFF_SCHEMA_URL,
    generator: { name: "aburi", version: "0.0.0" },
    base: { ref: "main", irSchema: "aburi.ir.v1.json" },
    head: { ref: "HEAD", irSchema: "aburi.ir.v1.json" },
    summary: emptySummary(),
    symbols: [],
    components: { added: [], removed: [], changed: [] },
    dependencies: { added: [], removed: [] },
    slices: [],
    ...overrides,
  }
}

/** A Component whose entry points' exports changed as `changes` say, and nothing else of it. */
export function publicNamesChanged(
  id: string,
  ...changes: readonly PublicNameChange[]
): ComponentDiff["changed"][number] {
  const unmoved = component({ id, name: id })
  return {
    before: unmoved,
    after: unmoved,
    delta: {
      rootsChanged: false,
      publicApiChanged: false,
      frameworksChanged: false,
      publicNames: [...changes],
    },
  }
}

/** A delta with every axis unmoved except those `flags` set. */
export function delta(flags: Partial<SymbolDelta> = {}): SymbolDelta {
  return {
    apiChanged: false,
    logicChanged: false,
    syntaxChanged: false,
    componentChanged: false,
    visibilityChanged: false,
    ...flags,
  }
}

export function added(symbol: IRSymbol): SymbolAdded {
  return { status: "added", symbol }
}

export function removed(symbol: IRSymbol): SymbolRemoved {
  return { status: "removed", symbol }
}

/** `before` changed in place: `after` is `before` with `after`'s fields laid over it. */
export function changed(
  before: IRSymbol,
  flags: Partial<SymbolDelta> = {},
  after: Partial<IRSymbol> = {},
): SymbolChanged {
  return { status: "changed", before, after: { ...before, ...after }, delta: delta(flags) }
}

/** `symbol` changed in its logic alone. */
export function logicChange(symbol: IRSymbol): SymbolChanged {
  return changed(symbol, { logicChanged: true })
}

export function moved(
  before: IRSymbol,
  after: IRSymbol,
  rationale: MatchRationale = "git-rename",
): SymbolMoved {
  return { status: "moved", before, after, rationale }
}

export function movedChanged(
  before: IRSymbol,
  after: IRSymbol,
  flags: Partial<SymbolDelta> = {},
  rationale: MatchRationale = "git-rename",
): SymbolMovedChanged {
  return { status: "moved+changed", before, after, rationale, delta: delta(flags) }
}

/** Each change as `status base -> head`, or `status id` when only one side holds it. */
export function changeLines(changes: readonly SymbolChange[]): string[] {
  return changes.map((change) =>
    "before" in change
      ? `${change.status} ${change.before.id} -> ${change.after.id}`
      : `${change.status} ${change.symbol.id}`,
  )
}

/** Each Symbol `diff` reports, by name, with the axes a change moved on (`changed f: api logic`). */
export function reportedChanges(diff: DiffResult): string[] {
  return diff.symbols
    .map((change) => {
      if (change.status !== "changed")
        return `${change.status} ${"symbol" in change ? change.symbol.name : change.after.name}`
      const { delta } = change
      const axes = [
        delta.apiChanged && "api",
        delta.logicChanged && "logic",
        delta.syntaxChanged && "syntax",
        delta.visibilityChanged && "visibility",
        delta.shapeChanged && "shape",
      ].filter((axis): axis is string => typeof axis === "string")
      return `changed ${change.after.name}: ${axes.join(" ")}`
    })
    .sort()
}

/** The one Symbol `diff` changed in place, when it adds and removes none. */
export function onlyChange(diff: DiffResult): SymbolChanged {
  expect(diff.summary).toMatchObject({ added: 0, removed: 0, changed: 1 })
  return soleChange(diff.symbols, "changed")
}

export function soleChange<S extends SymbolChange["status"]>(
  changes: readonly SymbolChange[],
  status: S,
): Extract<SymbolChange, { status: S }> {
  const found = changes.filter(
    (change): change is Extract<SymbolChange, { status: S }> => change.status === status,
  )
  const [only] = found
  if (only === undefined || found.length > 1) {
    throw new Error(`expected one ${status} change; got ${changeLines(changes).join(", ")}`)
  }
  return only
}
