import {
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

const NONE: Composition = { names: [], calls: [] }

/**
 * What a call that `composes` its arguments into one middleware runs, in order: a composition nested
 * in another runs its own in its place.
 */
export function composedIn(
  value: SyntaxNode | null,
  composes: (call: SyntaxNode) => boolean,
): Composition {
  const call = value === null ? null : unwrapValue(value)
  if (call?.type !== "call_expression" || !composes(call)) return NONE
  const names: string[] = []
  const calls: FrameworkCall[] = []
  for (const argument of writtenChildren(call.childForFieldName("arguments"))) {
    const written = unwrapValue(argument)
    if (written.type === "call_expression" && composes(written)) {
      const nested = composedIn(written, composes)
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
