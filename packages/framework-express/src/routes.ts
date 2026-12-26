import {
  asSyntaxNode,
  calledNode,
  chainCalls,
  isHandlerShaped,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import { isPathLiteral } from "./ast-helpers"

export const EXPRESS_MIDDLEWARE_METHOD = "use"

/** Route-registering method names, lower-case to match `member_expression` property text verbatim. */
export const EXPRESS_ROUTE_METHODS: ReadonlySet<string> = new Set([
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "options",
  "head",
  "all",
])

export function isRouteMethod(leaf: string): boolean {
  return EXPRESS_ROUTE_METHODS.has(leaf)
}

// A route method's name is shared vocabulary (`settings.get("port")`, Express's own
// `app.get("env")`): a handler after the path is what makes the call a registration.
export function hasRouteArguments(callExpression: unknown): boolean {
  const node = asSyntaxNode(callExpression)
  if (node === null) return false
  // Express flattens arrays of handlers, at any depth.
  return handlerArguments(node).some((argument) =>
    isHandlerShaped(argument, { flattensArrays: true }),
  )
}

export function handlerArguments(call: SyntaxNode): SyntaxNode[] {
  const args = writtenChildren(call.childForFieldName("arguments"))
  // A `.route(path)` chain has written the path already, and a leading spread may carry it.
  const noPathToSkip = hasRouteCallUpTheChain(call) || args[0]?.type === "spread_element"
  return noPathToSkip ? args : args.slice(1)
}

const ROUTE_CHAIN_METHOD = "route"

/** True when the registration is chained on a `.route("/…")` call, which wrote its path. */
export function hasRouteCallUpTheChain(call: SyntaxNode): boolean {
  const callee = calledNode(call)
  return (
    callee !== null &&
    chainCalls(callee).some((step) => {
      const stepCallee = calledNode(step)
      return stepCallee !== null && isRouteCall(unwrapValue(stepCallee), step)
    })
  )
}

function isRouteCall(callee: SyntaxNode, call: SyntaxNode): boolean {
  if (callee.type !== "member_expression") return false
  if (callee.childForFieldName("property")?.text !== ROUTE_CHAIN_METHOD) return false
  const [path] = writtenChildren(call.childForFieldName("arguments"))
  return path !== undefined && writesRoutePath(path)
}

// `route` is shared vocabulary too (`db.route("users")`): only a literal path starting `/` counts.
function writesRoutePath(node: SyntaxNode): boolean {
  return isPathLiteral(node) && unwrapValue(node).text.charAt(1) === "/"
}
