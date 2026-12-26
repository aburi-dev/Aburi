import {
  type ChangedSourceOf,
  type Symbol as IRSymbol,
  logicChangedOnlyByRenames,
  type SymbolChange,
  type SymbolChanged,
  type SymbolDelta,
  type SymbolMovedChanged,
} from "@aburi/types"
import { joinWithAnd } from "../format"
import { editsBeyondRenames } from "./delta"

/** What a diff did to one Symbol, in a few words a diff block's comment can hold. */
export function changeSummary(change: SymbolChange, sourceOf: ChangedSourceOf): string {
  switch (change.status) {
    case "added":
      return `new ${surface(change.symbol)}`
    case "removed":
      return `removed ${surface(change.symbol)}`
    case "moved":
      return change.componentChanged === true ? "moved; component changed" : "moved"
    case "moved+changed":
      return `moved; ${deltaAxisSummary(change, sourceOf)}`
    case "changed":
      return deltaAxisSummary(change, sourceOf)
    case "dropped-toggled":
      return change.direction === "to-dropped" ? "now dropped" : "no longer dropped"
    case "unknown":
      return `unknown: the ${change.absentFrom} scan skipped its file`
  }
}

/** The kind, and the effects that make an added or removed Symbol worth a look. */
export function surface(symbol: IRSymbol): string {
  const effects = [...new Set(symbol.effects.map((effect) => effect.id))]
  return effects.length === 0 ? symbol.kind : `${symbol.kind} with ${effects.join(", ")}`
}

const AXES: ReadonlyArray<readonly [keyof SymbolDelta, string]> = [
  ["apiChanged", "API"],
  ["routesChanged", "route"],
  ["logicChanged", "logic"],
  ["syntaxChanged", "syntax"],
  ["shapeChanged", "members"],
  ["componentChanged", "component"],
  ["visibilityChanged", "visibility"],
  ["confidenceChanged", "confidence"],
]

export function deltaAxisSummary(
  entry: SymbolChanged | SymbolMovedChanged,
  sourceOf: ChangedSourceOf,
): string {
  const { delta } = entry
  const renamed = logicChangedOnlyByRenames(delta)
  const axes = AXES.filter(
    ([flag]) => delta[flag] === true && !(renamed && flag === "logicChanged"),
  ).map(([, label]) => label)
  const syntaxAtMost = axes.every((axis) => axis === "syntax")
  if (renamed) {
    if (syntaxAtMost && !editsBeyondRenames(entry, sourceOf)) return "renames only"
    return `${syntaxAtMost ? "other code" : joinWithAnd(axes)} changed; logic only by renames`
  }
  if (axes.length === 0) return "nothing flagged"
  if (syntaxAtMost) return "other code changed"
  return `${joinWithAnd(axes)} changed`
}
