import {
  asSyntaxNode,
  calleeName,
  declaratorValue,
  heldValue,
  middlewareNames,
  referenceCalls,
  type SyntaxNode,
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

/** The handles `sequence` composes into `symbol`'s value, for one the module builds with it. */
export function sequencedHandles(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): Sequence | null {
  const statement = asSyntaxNode(symbol.fullNode)
  const value = statement === null ? null : declaratorValue(statement, symbol.name)
  const call = value === null ? null : heldValue(value)
  if (value === null || call?.type !== "call_expression") return null
  const names = sequenceNames(ctx)
  if (!isSequence(call, names)) return null
  const sequence = composed(call, names)
  return { ...sequence, calls: [...referenceCalls([value]), ...sequence.calls] }
}

function isSequence(call: SyntaxNode, names: ReadonlySet<string>): boolean {
  const callee = calleeName(call)
  return callee !== null && names.has(callee.name)
}

/** The handles a `sequence(...)` call runs, in order: a nested `sequence(...)` runs its own in its place. */
function composed(call: SyntaxNode, names: ReadonlySet<string>): Sequence {
  const handles: string[] = []
  const calls: FrameworkCall[] = []
  for (const argument of writtenChildren(call.childForFieldName("arguments"))) {
    const written = unwrapValue(argument)
    if (written.type === "call_expression" && isSequence(written, names)) {
      const nested = composed(written, names)
      handles.push(...nested.names)
      calls.push(...nested.calls)
      continue
    }
    handles.push(...middlewareNames([argument]))
    calls.push(
      ...referenceCalls(
        argument.type === "spread_element" ? writtenChildren(argument) : [argument],
      ),
    )
  }
  return { names: handles, calls }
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
