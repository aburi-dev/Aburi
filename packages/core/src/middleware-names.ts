import { COMPUTED_TARGET_SEGMENT, type FrameworkCall } from "@aburi/types"
import { type Descent, descend, resultOf } from "./descent"
import { boundValue, followed, type HeldValue } from "./held-value"
import { isQnameSegment } from "./id"
import { referenceCalls } from "./reference-calls"
import { calledNode, type SyntaxNode, unwrapValue, writtenChildren } from "./syntax-node"
import { callText, optionsText, valueText } from "./value-text"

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
 * The options a framework hands a function beside itself, written as a factory's arguments are. The
 * member `apart` is one its caller names on its own; null where they hold nothing more.
 */
export function optionsName(options: SyntaxNode, apart: string): string | null {
  return descend(optionsText(options, apart))
}

export interface Wrapping {
  readonly names: readonly string[]
  /** What the names stand for that is handed by reference, the function itself above all. */
  readonly calls: readonly FrameworkCall[]
}

const NO_WRAPPING: Wrapping = { names: [], calls: [] }

/** `wrappingOf` what `declaration` binds `name` to, one name of a pattern included. */
export function wrappingOfDeclared(declaration: SyntaxNode, name: string): Wrapping {
  const bound = boundValue(declaration, name)
  return bound === null ? NO_WRAPPING : wrappingOfHeld(bound)
}

/**
 * The calls a function goes through before a framework gets it, outermost first, which is the order
 * they run in: `withAuth(withLog(async () => {}), { role: "admin" })` is `withAuth(…, { role:
 * "admin" })` and `withLog(…)`. A call handed no inline function may wrap a handler it is handed by
 * name, or make the function as a member of what it returns, and is named too; a value that is no
 * call goes through none. A name the module binds is read as what it holds.
 */
export function wrappingOf(value: SyntaxNode): Wrapping {
  return wrappingOfHeld({ value, members: [] })
}

function wrappingOfHeld(written: HeldValue): Wrapping {
  const reached = referenceTo(written)
  const { value, members } = followed(written)
  const made = members.length > 0 && value.type === "new_expression"
  if (value.type !== "call_expression" && !made) return { names: [], calls: reached }
  const [outermost = COMPUTED_TARGET_SEGMENT, ...inner] = made
    ? middlewareNames([value])
    : wrapperNames(value)
  return {
    names: [[outermost, ...members].join("."), ...inner],
    calls: [...reached, ...referenceCalls(argumentsWithin(value))],
  }
}

function wrapperNames(call: SyntaxNode): string[] {
  const wrappers = descend(wrappersOfFunction(call)) ?? [{ call, args: argumentsOf(call) }]
  return wrappers.map((wrapper) => descend(callText(wrapper.call, wrapper.args)))
}

function referenceTo({ value, members }: HeldValue): FrameworkCall[] {
  if (!members.every((member) => isQnameSegment(member))) return []
  return referenceCalls([value]).map(({ target, line }) => ({
    target: [target, ...members].join("."),
    line,
  }))
}

/** What a call is handed, an argument that is a call read as what that is handed. */
function argumentsWithin(call: SyntaxNode): SyntaxNode[] {
  const handed: SyntaxNode[] = []
  const unread = call.type === "call_expression" ? [call] : argumentsOf(call).map(unwrapValue)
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

/** `written` read as what the module's own names and objects hold; itself where they do not say. */
export function heldValue(written: SyntaxNode): SyntaxNode {
  const { value, members } = followed({ value: written, members: [] })
  return members.length === 0 ? value : unwrapValue(written)
}

/** `call` by its callee and arguments, those `isNamedApart` accepts written as `…`. */
export function wrapperName(
  call: SyntaxNode,
  isNamedApart: (argument: SyntaxNode, index: number) => boolean,
): string {
  const args = argumentsOf(call).map((argument, index) =>
    isNamedApart(argument, index) ? null : argument,
  )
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

export function isInlineFunction(node: SyntaxNode): boolean {
  return INLINE_FUNCTION_TYPES.has(unwrapValue(node).type)
}
