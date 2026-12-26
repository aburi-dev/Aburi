import { decorator, importEdge, makeCandidate, makeFrameworkCtx } from "@aburi/test-support"
import type {
  Decorator,
  FrameworkClassifyContext,
  ImportEdge,
  SymbolClassification,
  SymbolKind,
} from "@aburi/types"
import { classifyNestjsSymbol } from "../../src/index"

export const NEST = "@nestjs/common"

export function makeImport(source: string, symbols: string[] | "*", line = 1): ImportEdge {
  return importEdge({ source, symbols, line })
}

export function makeNamespaceImport(source: string, binding: string, line = 1): ImportEdge {
  return { ...makeImport(source, "*", line), namespaceBinding: binding }
}

/** `edge` as the scan hands it over once it has followed the barrel `edge.source` names. */
export function reexported(
  edge: ImportEdge,
  origins: Readonly<Record<string, string>>,
): ImportEdge {
  return { ...edge, origins: new Map(Object.entries(origins)) }
}

export function makeCtx({
  path = "src/a.ts",
  imports = [],
}: {
  path?: string
  imports?: readonly ImportEdge[]
} = {}): FrameworkClassifyContext {
  return makeFrameworkCtx({ path, imports })
}

/**
 * What the plugin says a Symbol is, the routes it declares aside. A bare name stands for that
 * decorator written unqualified, in list order.
 */
export function classifyDecorated(
  kind: SymbolKind,
  decorators: readonly (string | Decorator)[],
  imports: readonly ImportEdge[] = [],
): Omit<SymbolClassification, "routes"> | null {
  const written = decorators.map((d, i) =>
    typeof d === "string" ? decorator({ name: d, line: i + 1 }) : d,
  )
  const classified = classifyNestjsSymbol(
    makeCandidate({ kind, name: kind === "method" ? "C.m" : "C", decorators: written }),
    makeCtx({ imports }),
  )
  if (classified === null) return null
  const { routes: _, ...said } = classified
  return said
}
