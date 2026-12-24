import { UNKNOWN_HTTP_PREFIX } from "@aburi/core"
import type { Symbol as IRSymbol, Route } from "@aburi/types"
import { appendTo } from "../collections"
import { ownerPart } from "../similarity"
import type { GitRenameMap } from "./git-rename"
import { languageAndKind, type StageResult, type SymbolPair, stageResult } from "./pairing"

const CALL_STATEMENT = "call-statement:"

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
    const declared = [languageAndKind(symbol), headFileOf(symbol.source.file)]
    const endpoints = (symbol.routes ?? [])
      .map((route) => endpointOf(route, symbol))
      .filter((endpoint) => endpoint !== null)
    if (endpoints.length === 0) continue
    keys.set(
      symbol,
      new Set(endpoints.map((endpoint) => JSON.stringify([...declared, ...endpoint]))),
    )
  }
  return keys
}

/** Null for a protocol whose paths have no grammar here. */
function endpointOf({ protocol, method, path }: Route, symbol: IRSymbol): readonly string[] | null {
  if (protocol === "trpc") return [protocol, method, path]
  if (protocol !== "http") return null
  const pattern = path.split("/").map(withoutParameterName).join("/")
  // Two routers of one file both mounted out of sight write one path and serve two endpoints.
  const registrar = path.startsWith(UNKNOWN_HTTP_PREFIX) ? [registrarOf(symbol)] : []
  return [protocol, method, pattern, ...registrar]
}

/** What a route is registered on: a statement's receiver, a method's class, else the Symbol itself. */
function registrarOf({ derivedBy, name }: IRSymbol): string {
  const statement = derivedBy.find((entry) => entry.startsWith(CALL_STATEMENT))
  if (statement === undefined) return ownerPart(name) || name
  return statement.slice(CALL_STATEMENT.length, statement.lastIndexOf("."))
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
