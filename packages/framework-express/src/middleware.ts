import {
  asSyntaxNode,
  type CalleeName,
  calleeName,
  referenceCalls,
  type SyntaxNode,
  writtenChildren,
} from "@aburi/core"
import { isFunctionLike, isPathLiteral } from "./ast-helpers"
import { REQUIRE, requiredModule } from "./required-module"
import { type ModuleBindings, routerFactoryCall } from "./router"
import { leadsBoundIn, readUse } from "./use-lead"

export const ERROR_MIDDLEWARE_ARITY = 4
export const REGULAR_HANDLER_ARITY = 3

/** What a `.use(…)` may mount, read through its wrappers. */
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
  /**
   * The handler that is a Router, one the module binds or a factory's call; where none is, the last
   * handler after a path, when it is a name or a call.
   */
  readonly mounted: MountedArgument | null
}

type UseBindings = Pick<ModuleBindings, "strings" | "functions" | "routers" | "apps">

const NOTHING_BOUND: UseBindings = {
  strings: new Map(),
  functions: new Set(),
  routers: new Set(),
  apps: new Set(),
}

/** `bindings` is what the module of the call binds; without it, no name is known for what it holds. */
export function analyzeUseArguments(
  callExpression: unknown,
  bindings: UseBindings = NOTHING_BOUND,
): UseArgumentShape | null {
  const node = asSyntaxNode(callExpression)
  if (node === null) return null
  const argsNode = findArguments(node)
  if (argsNode === null) return null

  const args = writtenChildren(argsNode)
  const { lead, handlers } = readUse(args, leadsBoundIn(bindings))

  let hasErrorHandler = false
  let hasRegularHandler = false
  let hasIdentifierArg = false
  let hasCallArg = false

  for (const arg of handlers) {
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

  const [first] = args
  const router = handlers.find((each) => isRouter(each, bindings))
  const mounted = router ?? (lead.kind === "path" ? handlers.at(-1) : undefined)
  return {
    hasErrorHandler,
    hasRegularHandler,
    firstArgIsPathLiteral: first !== undefined && isPathLiteral(first),
    argCount: args.length,
    hasIdentifierArg,
    hasCallArg,
    mounted: mounted === undefined ? null : mountedArgument(mounted),
  }
}

function isRouter(handler: SyntaxNode, { routers }: UseBindings): boolean {
  if (handler.type === "identifier") return routers.has(handler.text)
  return routerFactoryCall(handler) !== null
}

function mountedArgument(value: SyntaxNode): MountedArgument | null {
  if (requiredModule(value) !== null) {
    return { kind: "call", callee: { name: REQUIRE, leaf: REQUIRE } }
  }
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
