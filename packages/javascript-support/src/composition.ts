import {
  heldValue,
  middlewareNames,
  referenceCalls,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import type { FrameworkCall } from "@aburi/types"

/** What a middleware composed of others runs, by name and as calls. */
export interface Composition {
  readonly names: readonly string[]
  readonly calls: readonly FrameworkCall[]
}

/**
 * What a value runs that a call which `composes` its arguments into one middleware makes, written in
 * place or held under a name of the module's; null for any other value.
 */
export function composedIn(
  value: SyntaxNode,
  composes: (call: SyntaxNode) => boolean,
): Composition | null {
  const call = heldValue(value)
  if (call.type !== "call_expression" || !composes(call)) return null
  const { names, calls } = argumentsOf(call, composes)
  return { names, calls: [...referenceCalls([value]), ...calls] }
}

/** In the order they run: a composition nested in another runs its own in its place. */
function argumentsOf(call: SyntaxNode, composes: (call: SyntaxNode) => boolean): Composition {
  const names: string[] = []
  const calls: FrameworkCall[] = []
  for (const argument of writtenChildren(call.childForFieldName("arguments"))) {
    const written = unwrapValue(argument)
    if (written.type === "call_expression" && composes(written)) {
      const nested = argumentsOf(written, composes)
      names.push(...nested.names)
      calls.push(...nested.calls)
      continue
    }
    names.push(...middlewareNames([argument]))
    calls.push(
      ...referenceCalls(
        argument.type === "spread_element" ? writtenChildren(argument) : [argument],
      ),
    )
  }
  return { names, calls }
}
