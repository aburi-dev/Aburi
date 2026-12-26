import type { SymbolChange } from "./generated/diff"
import type { Symbol as IRSymbol } from "./generated/ir"
import { headSymbolOf } from "./symbol-change"

export interface LineRange {
  readonly startLine: number
  readonly endLine: number
}

/**
 * Finds, inside an owner of either revision, the lines of the Symbols the diff lists on their own,
 * each from its first decorator down. An owner's range and its calls hold those lines too.
 */
export type ListedMembersOf = (
  revision: "base" | "head",
  owner: Pick<IRSymbol, "source">,
) => readonly LineRange[]

export function listedMembersIn(changes: readonly SymbolChange[]): ListedMembersOf {
  const byFile = {
    base: symbolsByFile(changes, baseSymbolOf),
    head: symbolsByFile(changes, headSymbolOf),
  }
  return (revision, { source: owner }) =>
    (byFile[revision].get(owner.file) ?? [])
      .filter(
        ({ source: { startLine, endLine } }) =>
          startLine >= owner.startLine &&
          endLine <= owner.endLine &&
          endLine - startLine < owner.endLine - owner.startLine,
      )
      .map(({ source, decorators }) => ({
        startLine: Math.min(source.startLine, ...decorators.map(({ line }) => line)),
        endLine: source.endLine,
      }))
}

function symbolsByFile(
  changes: readonly SymbolChange[],
  symbolOf: (change: SymbolChange) => IRSymbol | null,
): ReadonlyMap<string, readonly IRSymbol[]> {
  const byFile = new Map<string, IRSymbol[]>()
  for (const change of changes) {
    const symbol = symbolOf(change)
    if (symbol === null) continue
    const inFile = byFile.get(symbol.source.file)
    if (inFile === undefined) byFile.set(symbol.source.file, [symbol])
    else inFile.push(symbol)
  }
  return byFile
}

function baseSymbolOf(change: SymbolChange): IRSymbol | null {
  if ("before" in change) return change.before
  const inBase =
    change.status === "removed" || (change.status === "unknown" && change.absentFrom === "head")
  return inBase ? change.symbol : null
}
