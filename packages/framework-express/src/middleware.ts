import {
  asSyntaxNode,
  type CalleeName,
  calleeName,
  referenceCalls,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import { isFunctionLike, isPathLiteral } from "./ast-helpers"

export const EXPRESS_MIDDLEWARE_METHOD = "use"

export const ERROR_MIDDLEWARE_ARITY = 4
export const REGULAR_HANDLER_ARITY = 3

/** What `.use(path, x)` hands Express as `x`, read through its wrappers. */
export type MountedArgument =
  | { readonly kind: "name"; readonly name: string }
  | { readonly kind: "call"; readonly callee: CalleeName | null }

export interface UseArgumentShape {
  readonly hasErrorHandler: boolean
  readonly hasRegularHandler: boolean
  readonly firstArgIsPathLiteral: boolean
  readonly argCount: number
  readonly hasIdentifierArg: boolean
  /** Some argument is a call, as a middleware factory's result is (`cors()`, `express.json()`). */
  readonly hasCallArg: boolean
  /** The second of exactly two arguments after a path literal, when it is a name or a call. */
  readonly mounted: MountedArgument | null
}

export function analyzeUseArguments(callExpression: unknown): UseArgumentShape | null {
  const node = asSyntaxNode(callExpression)
  if (node === null) return null
  const argsNode = findArguments(node)
  if (argsNode === null) return null

  const argChildren = writtenChildren(argsNode)

  let hasErrorHandler = false
  let hasRegularHandler = false
  let hasIdentifierArg = false
  let hasCallArg = false

  for (const written of argChildren) {
    const arg = unwrapValue(written)
    if (isFunctionLike(arg)) {
      const arity = functionArity(arg)
      if (arity === ERROR_MIDDLEWARE_ARITY) hasErrorHandler = true
      else if (arity === REGULAR_HANDLER_ARITY) hasRegularHandler = true
      // Other arities (`(req, res) => …`) are legal but match neither shape.
      continue
    }
    if (isIdentifier(arg)) hasIdentifierArg = true
    else if (arg.type === "call_expression") hasCallArg = true
  }

  const [first, second] = argChildren
  const firstArgIsPathLiteral = first !== undefined && isPathLiteral(first)
  const mountsSecond = firstArgIsPathLiteral && argChildren.length === 2 && second !== undefined
  return {
    hasErrorHandler,
    hasRegularHandler,
    firstArgIsPathLiteral,
    argCount: argChildren.length,
    hasIdentifierArg,
    hasCallArg,
    mounted: mountsSecond ? mountedArgument(unwrapValue(second)) : null,
  }
}

function mountedArgument(value: SyntaxNode): MountedArgument | null {
  if (value.type === "call_expression") return { kind: "call", callee: calleeName(value) }
  // A member is named as a call through it would be, so `routers.users` reaches what it binds.
  const [reference] = referenceCalls([value])
  return reference === undefined ? null : { kind: "name", name: reference.target }
}

function findArguments(callExpression: SyntaxNode): SyntaxNode | null {
  const named = callExpression.childForFieldName("arguments")
  if (named !== null) return named
  for (const child of callExpression.namedChildren) {
    if (child !== null && child.type === "arguments") return child
  }
  return null
}

export function functionArity(fn: SyntaxNode): number {
  const params =
    fn.childForFieldName("parameters") ??
    fn.childForFieldName("parameter") ??
    findParametersChild(fn)
  if (params === null) return 0
  let count = 0
  for (const child of params.namedChildren) {
    if (child === null) continue
    // Every named child but a comment is a formal parameter.
    if (child.type === "comment") continue
    count += 1
  }
  return count
}

function findParametersChild(fn: SyntaxNode): SyntaxNode | null {
  for (const child of fn.namedChildren) {
    if (child !== null && (child.type === "formal_parameters" || child.type === "parameter")) {
      return child
    }
  }
  return null
}

function isIdentifier(node: SyntaxNode): boolean {
  return node.type === "identifier"
}
