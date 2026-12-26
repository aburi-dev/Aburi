import { COMPUTED_TARGET_SEGMENT, type FrameworkCall } from "@aburi/types"
import { type Descent, descend, resultOf } from "./descent"
import { referenceCalls } from "./reference-calls"
import {
  calledNode,
  moduleRoot,
  type SyntaxNode,
  topLevelValue,
  unwrapValue,
  writtenChildren,
} from "./syntax-node"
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

export interface Wrapping {
  readonly names: readonly string[]
  /** What the names stand for that is handed by reference, the function itself above all. */
  readonly calls: readonly FrameworkCall[]
}

/**
 * The calls a function goes through before a framework gets it, outermost first, which is the order
 * they run in: `withAuth(withLog(async () => {}), { role: "admin" })` is `withAuth(…, { role:
 * "admin" })` and `withLog(…)`. A call handed no inline function may wrap a handler it is handed by
 * name, and is named too; a value that is no call goes through none. A name the module binds is read
 * as what it holds.
 */
export function wrappingOf(value: SyntaxNode): Wrapping {
  const reached = referenceCalls([value])
  const outermost = heldValue(value)
  if (outermost.type !== "call_expression") return { names: [], calls: reached }
  const wrappers = descend(wrappersOfFunction(outermost)) ?? [
    { call: outermost, args: argumentsOf(outermost) },
  ]
  return {
    names: wrappers.map(({ call, args }) => descend(callText(call, args))),
    calls: [...reached, ...referenceCalls(argumentsWithin(outermost))],
  }
}

/** What a call is handed, an argument that is a call read as what that is handed. */
function argumentsWithin(call: SyntaxNode): SyntaxNode[] {
  const handed: SyntaxNode[] = []
  const unread = [call]
  for (let next = unread.pop(); next !== undefined; next = unread.pop()) {
    if (next.type === "call_expression") {
      unread.push(...curriedArguments(next).map(unwrapValue).reverse())
    } else {
      handed.push(next)
    }
  }
  return handed
}

/** The arguments of a call and of each call its callee is: both lists of `withAuth(list)("admin")`. */
export function curriedArguments(call: SyntaxNode): SyntaxNode[] {
  const lists: SyntaxNode[][] = []
  for (let at: SyntaxNode | null = call; at?.type === "call_expression"; ) {
    lists.unshift(argumentsOf(at))
    const callee: SyntaxNode | null = calledNode(at)
    at = callee === null ? null : unwrapValue(callee)
  }
  return lists.flat()
}

/** A value read through the names the module's top level binds it to. */
export function heldValue(written: SyntaxNode): SyntaxNode {
  const followed = new Set<string>()
  let value = unwrapValue(written)
  while (NAMES.has(value.type) && !followed.has(value.text)) {
    followed.add(value.text)
    const bound = topLevelValue(moduleRoot(value), value.text)
    if (bound === null) break
    value = unwrapValue(bound)
  }
  return value
}

const NAMES: ReadonlySet<string> = new Set(["identifier", "shorthand_property_identifier"])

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
