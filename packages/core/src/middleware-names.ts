import { COMPUTED_TARGET_SEGMENT } from "@aburi/types"
import { type Descent, descend, resultOf } from "./descent"
import { type SyntaxNode, unwrapValue, writtenChildren } from "./syntax-node"
import { callText, valueText } from "./value-text"

const INLINE_FUNCTION_TYPES: ReadonlySet<string> = new Set([
  "arrow_function",
  "function_expression",
  "method_definition",
])

/**
 * What a framework is handed to run ahead of a handler, by name, in the order given. A factory's
 * arguments decide what its middleware lets through (`requireRole("admin")`, `cors({ origin })`), so
 * they are part of the name. An inline function, a method written among options included, is left
 * out: its body is the registration's own, and already read as such.
 */
export function middlewareNames(handlers: readonly SyntaxNode[]): string[] {
  return handlers
    .filter((handler) => !isInlineFunction(handler))
    .map((handler) => descend(valueText(handler)) ?? COMPUTED_TARGET_SEGMENT)
}

/**
 * The calls a function goes through before a framework gets it, outermost first, which is the order
 * they run in: `withAuth(withLog(async () => {}), { role: "admin" })` is `withAuth(…, { role:
 * "admin" })` and `withLog(…)`. A call handed no inline function may wrap a handler it is handed by
 * name, and is named too; a value that is no call goes through none.
 */
export function wrapperNames(value: SyntaxNode): string[] {
  const outermost = unwrapValue(value)
  if (outermost.type !== "call_expression") return []
  const wrappers = descend(wrappersOfFunction(outermost)) ?? [
    { call: outermost, args: argumentsOf(outermost) },
  ]
  return wrappers.map(({ call, args }) => descend(callText(call, args)))
}

/** `call` by its callee and arguments, those `isNamedApart` accepts written as `…`. */
export function wrapperName(
  call: SyntaxNode,
  isNamedApart: (argument: SyntaxNode) => boolean,
): string {
  const args = argumentsOf(call).map((argument) => (isNamedApart(argument) ? null : argument))
  return descend(callText(call, args))
}

interface Wrapper {
  readonly call: SyntaxNode
  /** The arguments, null for the one that is the next wrapper. */
  readonly args: readonly (SyntaxNode | null)[]
}

function* wrappersOfFunction(call: SyntaxNode): Descent<Wrapper[] | null> {
  const args = argumentsOf(call)
  if (args.some(isInlineFunction)) return [{ call, args }]
  for (const argument of args) {
    const inner = unwrapValue(argument)
    if (inner.type !== "call_expression") continue
    const wrappers = yield* resultOf(wrappersOfFunction(inner))
    if (wrappers === null) continue
    return [{ call, args: args.map((other) => (other === argument ? null : other)) }, ...wrappers]
  }
  return null
}

function argumentsOf(call: SyntaxNode): SyntaxNode[] {
  return writtenChildren(call.childForFieldName("arguments"))
}

function isInlineFunction(node: SyntaxNode): boolean {
  return INLINE_FUNCTION_TYPES.has(unwrapValue(node).type)
}
