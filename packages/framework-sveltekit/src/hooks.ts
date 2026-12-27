import { asSyntaxNode, declaratorValue } from "@aburi/core"
import { type Composition, composedIn, libraryNamesOf } from "@aburi/javascript-support"
import type { FrameworkClassifyContext, OpaqueAstNode, SymbolCandidate } from "@aburi/types"

const KIT = "@sveltejs/kit"

const kitNamesOf = libraryNamesOf({
  exports: new Map([[`${KIT}/hooks`, new Map([["sequence", "composer"] as const])]]),
  types: new Set<"composer">(),
  exportsAssigned: false,
  owns: (specifier) => specifier === KIT || specifier.startsWith(`${KIT}/`),
})

/** The handles `sequence` composes into `symbol`'s value, for one the module builds with it. */
export function sequencedHandles(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): Composition {
  const statement = asSyntaxNode(symbol.fullNode)
  const names = kitNamesOf(ctx)
  return composedIn(statement === null ? null : declaratorValue(statement, symbol.name), (call) => {
    const callee = call.childForFieldName("function")
    return callee !== null && names.roleOf(callee) === "composer"
  })
}
