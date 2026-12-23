import type { Symbol as IRSymbol, Route } from "@aburi/types"
import { appendTo } from "../collections"
import type { GitRenameMap } from "./git-rename"
import { languageAndKind, type StageResult, type SymbolPair, stageResult } from "./pairing"

/**
 * A registration is named by the path it writes, so renaming a path parameter gives it another id,
 * and it has no signature for a later stage to weigh. What it serves is still one endpoint: a base
 * and a head Symbol of one file pair where they share a route and neither shares one with a third.
 */
export function matchStageServedRoutes(
  remainingBase: readonly IRSymbol[],
  remainingHead: readonly IRSymbol[],
  renameMap: GitRenameMap | null,
): StageResult {
  const headKeys = keysOf(remainingHead, (file) => file)
  const baseKeys = keysOf(remainingBase, (file) => renameMap?.get(file) ?? file)
  const headsServing = symbolsByKey(headKeys)
  const basesServing = symbolsByKey(baseKeys)
  const matched: SymbolPair[] = []
  for (const [base, keys] of baseKeys) {
    const head = soleCounterpart(keys, headsServing)
    if (head === undefined) continue
    const servedByHead = headKeys.get(head) ?? new Set()
    if (soleCounterpart(servedByHead, basesServing) !== base) continue
    matched.push({
      base,
      head,
      rationale: "name-signature",
      throughRoutes: [...keys].filter((key) => servedByHead.has(key)).length,
    })
  }
  return stageResult(matched, remainingBase, remainingHead)
}

function keysOf(
  symbols: readonly IRSymbol[],
  headFileOf: (file: string) => string,
): Map<IRSymbol, ReadonlySet<string>> {
  const keys = new Map<IRSymbol, ReadonlySet<string>>()
  for (const symbol of symbols) {
    if (symbol.routes === undefined) continue
    const declared = [languageAndKind(symbol), headFileOf(symbol.source.file)]
    keys.set(
      symbol,
      new Set(symbol.routes.map((route) => JSON.stringify([...declared, ...endpointOf(route)]))),
    )
  }
  return keys
}

function endpointOf({ protocol, method, path }: Route): readonly string[] {
  return [protocol, method, path.split("/").map(withoutParameterName).join("/")]
}

function withoutParameterName(segment: string): string {
  if (!segment.startsWith("{")) return segment
  return segment.endsWith("...}") ? "{...}" : "{}"
}

function symbolsByKey(
  keysBySymbol: ReadonlyMap<IRSymbol, ReadonlySet<string>>,
): ReadonlyMap<string, readonly IRSymbol[]> {
  const symbols = new Map<string, IRSymbol[]>()
  for (const [symbol, keys] of keysBySymbol) for (const key of keys) appendTo(symbols, key, symbol)
  return symbols
}

function soleCounterpart(
  keys: ReadonlySet<string>,
  serving: ReadonlyMap<string, readonly IRSymbol[]>,
): IRSymbol | undefined {
  const [sole, ...others] = new Set([...keys].flatMap((key) => serving.get(key) ?? []))
  return others.length === 0 ? sole : undefined
}
