import {
  type Symbol as IRSymbol,
  logicChangedOnlyByRenames,
  type SymbolChange,
  type SymbolDelta,
} from "@aburi/types"

/** What a diff did to one Symbol, in a few words a diff block's comment can hold. */
export function changeSummary(change: SymbolChange): string {
  switch (change.status) {
    case "added":
      return `new ${surface(change.symbol)}`
    case "removed":
      return `removed ${surface(change.symbol)}`
    case "moved":
      return "moved"
    case "moved+changed":
      return `moved; ${deltaAxisSummary(change.delta)}`
    case "changed":
      return deltaAxisSummary(change.delta)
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
  ["logicChanged", "logic"],
  ["syntaxChanged", "syntax"],
  ["shapeChanged", "members"],
  ["componentChanged", "component"],
  ["visibilityChanged", "visibility"],
  ["confidenceChanged", "confidence"],
]

export function deltaAxisSummary(delta: SymbolDelta): string {
  const renamed = logicChangedOnlyByRenames(delta)
  const axes = AXES.filter(
    ([flag]) => delta[flag] === true && !(renamed && flag === "logicChanged"),
  ).map(([, label]) => label)
  const syntaxAtMost = axes.every((axis) => axis === "syntax")
  if (renamed)
    return syntaxAtMost ? "renames only" : `${listed(axes)} changed; logic only by renames`
  if (axes.length === 0) return "nothing flagged"
  if (syntaxAtMost) return "syntax only"
  return `${listed(axes)} changed`
}

function listed(axes: readonly string[]): string {
  const leading = axes.slice(0, -1)
  const last = axes.at(-1) ?? ""
  return leading.length === 0 ? last : `${leading.join(", ")} and ${last}`
}
