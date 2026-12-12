import {
  asSyntaxNode,
  calleeName,
  declaratorValue,
  middlewareNames,
  referenceCalls,
  splitAliasedImportName,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import type {
  FrameworkCall,
  FrameworkClassifyContext,
  OpaqueAstNode,
  SymbolCandidate,
} from "@aburi/types"

const HOOKS_HELPERS = "@sveltejs/kit/hooks"

/** What a `handle` built by `sequence(...)` runs, by name and as calls. */
export interface Sequence {
  readonly names: readonly string[]
  readonly calls: readonly FrameworkCall[]
}

const NONE: Sequence = { names: [], calls: [] }

/** The handles `sequence` composes into `symbol`'s value, for one the module builds with it. */
export function sequencedHandles(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): Sequence {
  const statement = asSyntaxNode(symbol.fullNode)
  const value = statement === null ? null : declaratorValue(statement, symbol.name)
  const call = value === null ? null : unwrapValue(value)
  if (call?.type !== "call_expression") return NONE
  const callee = calleeName(call)
  if (callee === null || !sequenceNames(ctx).has(callee.name)) return NONE
  const handles = writtenChildren(call.childForFieldName("arguments"))
  return { names: middlewareNames(handles), calls: referenceCalls(handles) }
}

/** How the module spells `sequence`: each name it binds it to, and `<namespace>.sequence`. */
function sequenceNames(ctx: FrameworkClassifyContext): Set<string> {
  const names = new Set<string>()
  for (const edge of ctx.imports) {
    if (edge.source !== HOOKS_HELPERS || edge.dynamic) continue
    if (edge.namespaceBinding !== undefined) names.add(`${edge.namespaceBinding}.sequence`)
    if (edge.symbols === "*") continue
    for (const written of edge.symbols) {
      const { imported, local } = splitAliasedImportName(written)
      if (imported === "sequence") names.add(local)
    }
  }
  return names
}
