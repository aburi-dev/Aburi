import type { Symbol as IRSymbol } from "@aburi/types"

const FRAMEWORKS = /^framework:(?:axum|django|fastapi|flask|gin):/

/**
 * Whether the Symbol's framework registers functions by reference, across files. Its plugin writes a
 * parameter as a route does (`{id}`), and a route is the function's that answers it and not its
 * registrar's.
 */
export function isRoutedByReference({ extKind }: IRSymbol): boolean {
  return extKind !== null && FRAMEWORKS.test(extKind)
}
