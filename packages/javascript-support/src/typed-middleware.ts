import { type SyntaxNode, writtenChildren } from "@aburi/core"
import { annotatedType, declaratorHolding } from "./bindings"
import type { LibraryNames } from "./library-names"

/** The roles a library gives the types a middleware is annotated with. */
export type MiddlewareTypeRole = "middleware-type" | "context-type" | "next-type"

/**
 * The library's type that says a function is a middleware, as the file names it: the middleware's
 * own, or that of the context it is called with beside a `next`.
 */
export function typedMiddleware(fn: SyntaxNode, names: LibraryNames<string>): string | null {
  const plays = (type: string | null, role: MiddlewareTypeRole): boolean =>
    type !== null && names.roleNamed(type) === role
  const type = annotatedType(declaratorHolding(fn))
  if (plays(type, "middleware-type")) return type
  const [context, next, ...more] = writtenChildren(fn.childForFieldName("parameters")).map(
    annotatedType,
  )
  if (context === undefined || next === undefined || more.length > 0) return null
  const takesNext = next === null || plays(next, "next-type")
  return takesNext && plays(context, "context-type") ? context : null
}
