import {
  calleeName,
  chainCalls,
  decodeStringLiteral,
  referenceCalls,
  routePathOfPattern,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import { COMPUTED_TARGET_SEGMENT, type RouteDeclaration } from "@aburi/types"
import { isPathLiteral } from "./ast-helpers"
import { EXPRESS_MIDDLEWARE_METHOD } from "./middleware"
import { isUsePath, type Registration } from "./registration-middleware"
import { hasRouteCallUpTheChain } from "./routes"

const ALL_METHODS = "all"
const ANY_METHOD = "*"
const ROOT_PATH = "/"

/**
 * The routes a statement's registrations serve, on the app or router its chain starts from, and
 * what each `use` mounts at the paths it writes.
 */
export function routesOf(registrations: readonly Registration[]): RouteDeclaration[] {
  return registrations.flatMap(({ call, callee, handlers }) => {
    const on = receiverOf(callee.name, callee.leaf)
    const scope = on === null ? {} : { on }
    if (callee.leaf === EXPRESS_MIDDLEWARE_METHOD) {
      const paths = usePaths(call)
      return referenceCalls(handlers).flatMap(({ target }) =>
        paths.map((path) => ({
          protocol: "http" as const,
          method: ANY_METHOD,
          path,
          ...scope,
          mount: target,
        })),
      )
    }
    const method = callee.leaf === ALL_METHODS ? ANY_METHOD : callee.leaf.toUpperCase()
    return routePaths(call).map((path) => ({ protocol: "http" as const, method, path, ...scope }))
  })
}

// Only a name the module could declare is a router or app the route is registered on.
function receiverOf(name: string, leaf: string): string | null {
  const root = name.slice(0, name.length - leaf.length - 1)
  return root.length === 0 || root === "this" || root === COMPUTED_TARGET_SEGMENT ? null : root
}

// Express mounts what `use` is handed without a path at the root.
function usePaths(call: SyntaxNode): string[] {
  const [first] = writtenChildren(call.childForFieldName("arguments"))
  if (first === undefined || !isUsePath(first)) return [ROOT_PATH]
  const written = writtenPaths(first)
  return written === null ? [] : translated(written)
}

function routePaths(call: SyntaxNode): string[] {
  const written = hasRouteCallUpTheChain(call) ? routeCallPath(call) : firstArgumentPaths(call)
  return written === null ? [] : translated(written)
}

function firstArgumentPaths(call: SyntaxNode): string[] | null {
  const [first] = writtenChildren(call.childForFieldName("arguments"))
  return first === undefined ? null : writtenPaths(first)
}

function routeCallPath(call: SyntaxNode): string[] | null {
  const callee = call.childForFieldName("function")
  if (callee === null) return null
  const route = chainCalls(callee).find((step) => calleeName(step)?.leaf === "route")
  return route === undefined ? null : firstArgumentPaths(route)
}

/** A literal path, or each of an array of them; `null` for anything else, a regular expression included. */
function writtenPaths(node: SyntaxNode): string[] | null {
  const value = unwrapValue(node)
  if (value.type === "array") {
    const paths = writtenChildren(value).map(writtenPaths)
    return paths.every((path) => path !== null) ? paths.flat() : null
  }
  if (!isPathLiteral(value)) return null
  const { value: text, whole } = decodeStringLiteral(value)
  return whole ? [text] : null
}

function translated(paths: readonly string[]): string[] {
  return paths.flatMap((path) => {
    const route = routePathOfPattern([path])
    return route === null ? [] : [route]
  })
}
