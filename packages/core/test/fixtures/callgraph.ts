import { importEdge, sig, symbolId } from "@aburi/test-support"
import type { ImportEdge, Symbol as IRSymbol, Signature } from "@aburi/types"
import type { ClassHeritages } from "../../src/call-site"
import type { CallEdge } from "../../src/callgraph"
import { makeSymbol, type SymbolOverrides } from "./ir"

export function withCalls(
  id: string,
  calls: ReadonlyArray<{ target: string; line: number }>,
  overrides: SymbolOverrides = {},
): IRSymbol {
  return makeSymbol(id, {
    calls: calls.map((call) => ({ ...call, resolved: null })),
    ...overrides,
  })
}

export type ImportClause = Parameters<typeof importEdge>[0]

export function importsOf(
  file: string,
  ...edges: ImportClause[]
): Map<string, readonly ImportEdge[]> {
  return new Map([[file, edges.map(importEdge)]])
}

export function params(...names: string[]): Signature {
  return sig({ inputs: names.map((name) => ({ name, type: "unknown" })) })
}

/** Each call edge as its caller, its callee and its confidence. */
export function edgesOf(result: { readonly edges: readonly CallEdge[] }): string[][] {
  return result.edges.map((edge) => [edge.from, edge.to, edge.confidence])
}

/** A class's id, the name its `extends` writes, and the instance members it declares itself. */
export type Heritage = readonly [classId: string, superclass: string, instanceMembers?: string[]]

export function heritagesOf(heritages: readonly Heritage[]): ClassHeritages {
  return new Map(
    heritages.map(([id, superclass, instanceMembers = []]) => [
      symbolId(id),
      { superclass, instanceMembers },
    ]),
  )
}
