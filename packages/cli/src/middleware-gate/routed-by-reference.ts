import type { Symbol as IRSymbol } from "@aburi/types"

const FRAMEWORKS = /^framework:(?:django|fastapi|flask):/

/**
 * Whether the Symbol's framework registers functions by reference, across files. Its plugin writes a
 * parameter as a route does (`{id}`), a route is the function's that answers it and not its
 * registrar's, and no Symbol names what a router is mounted on.
 */
export function isRoutedByReference({ extKind }: IRSymbol): boolean {
  return extKind !== null && FRAMEWORKS.test(extKind)
}
