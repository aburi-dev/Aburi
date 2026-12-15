import {
  type CalleeName,
  calleeName,
  chainCalls,
  decodeStringLiteral,
  middlewareNames,
  routePathOfPattern,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import { EXPRESS_MIDDLEWARE_METHOD } from "./middleware"
import type { ModuleBindings } from "./router"
import {
  handlerArguments,
  hasRouteArguments,
  hasRouteCallUpTheChain,
  isRouteMethod,
} from "./routes"

export interface Registration {
  readonly call: SyntaxNode
  readonly callee: CalleeName
  /** What it hands Express to run, flattened as Express flattens it, the path left out. */
  readonly handlers: readonly SyntaxNode[]
  /**
   * For `use`, the paths it mounts its handlers at, `*\/` where the module does not spell one; for
   * a route, none.
   */
  readonly mountedAt: readonly string[]
}

/** The `use` and route registrations a statement's chain makes, in the order it makes them. */
export function registrationsOf(call: SyntaxNode, bindings: ModuleBindings): Registration[] {
  return chainCalls(call)
    .toReversed()
    .flatMap((registration) => {
      const callee = calleeName(registration)
      if (callee?.leaf === EXPRESS_MIDDLEWARE_METHOD) {
        const args = writtenChildren(registration.childForFieldName("arguments"))
        // Express takes a lone argument for a handler, as a path would leave nothing to mount.
        const lead = args.length === 1 ? HANDLER_LEAD : useLead(args[0], bindings)
        const handlers = (lead.kind === "path" ? args.slice(1) : args).flatMap(flattened)
        return [{ call: registration, callee, handlers, mountedAt: mountPaths(lead) }]
      }
      if (callee === null || !isRouteRegistration(registration)) return []
      const handlers = handlerArguments(registration).flatMap(flattened)
      return [{ call: registration, callee, handlers, mountedAt: [] }]
    })
}

export function registersRoute({ callee }: Registration): boolean {
  return callee.leaf !== EXPRESS_MIDDLEWARE_METHOD
}

export function registrationMiddleware(registrations: readonly Registration[]): string[] {
  const routes = registrations.filter(registersRoute)
  // One Symbol holds every route a statement registers, so a bare name could not say which method
  // a guard moved to. A `.route()` chain qualifies even one, so its names hold as methods come and go.
  const qualified = routes.length > 1 || routes.some((route) => hasRouteCallUpTheChain(route.call))
  return registrations.flatMap(({ callee, handlers }, index) => {
    if (callee.leaf === EXPRESS_MIDDLEWARE_METHOD) return middlewareNames(handlers)
    const guardsLaterRoutes =
      callee.leaf === ALL_METHODS && registrations.slice(index + 1).some(registersRoute)
    const names = middlewareNames(guardsLaterRoutes ? handlers : handlers.slice(0, -1))
    if (!qualified) return names
    if (names.length === 0) return [`${callee.leaf}:`]
    return names.map((name) => `${callee.leaf}:${name}`)
  })
}

// An `.all(...)` ahead of other methods in one chain runs first for each of them, so every
// handler it takes passes the request on rather than answering it.
const ALL_METHODS = "all"

function isRouteRegistration(call: SyntaxNode): boolean {
  const leaf = calleeName(call)?.leaf
  return leaf !== undefined && isRouteMethod(leaf) && hasRouteArguments(call)
}

/**
 * What `use` is handed first: the path it mounts the rest at; a handler, mounting everything at
 * the root; or, where the module does not say what a name or a member holds, either.
 */
type UseLead =
  | { readonly kind: "path"; readonly paths: readonly (string | null)[] }
  | { readonly kind: "handler" }
  | { readonly kind: "either" }

const HANDLER_LEAD: UseLead = { kind: "handler" }
const ROOT_PATH = "/"
const UNSAID_PREFIX = "*/"

function useLead(first: SyntaxNode | undefined, bindings: ModuleBindings): UseLead {
  if (first === undefined) return { kind: "handler" }
  const value = unwrapValue(first)
  if (isUsePath(value)) return { kind: "path", paths: writtenPaths(value) }
  switch (value.type) {
    case "identifier": {
      const text = bindings.strings.get(value.text)
      if (text !== undefined) return { kind: "path", paths: [text] }
      const handler =
        bindings.functions.has(value.text) ||
        bindings.routers.has(value.text) ||
        bindings.apps.has(value.text)
      return handler ? { kind: "handler" } : { kind: "either" }
    }
    case "binary_expression":
      return value.childForFieldName("operator")?.type === "+"
        ? { kind: "path", paths: [null] }
        : { kind: "either" }
    case "call_expression":
    case "arrow_function":
    case "function_expression":
      return { kind: "handler" }
    default:
      return { kind: "either" }
  }
}

// A path Express reads as a prefix the module spells; `null` for one it does not, a regular
// expression and a template's substitutions included.
function writtenPaths(value: SyntaxNode): (string | null)[] {
  if (value.type === "array") {
    return writtenChildren(value).flatMap((entry) => writtenPaths(unwrapValue(entry)))
  }
  if (value.type !== "string" && value.type !== "template_string") return [null]
  const { value: text, whole } = decodeStringLiteral(value)
  return [whole ? text : null]
}

function mountPaths(lead: UseLead): string[] {
  if (lead.kind === "handler") return [ROOT_PATH]
  if (lead.kind === "either") return [UNSAID_PREFIX]
  const paths = lead.paths.map((path) =>
    path === null ? UNSAID_PREFIX : (routePathOfPattern([path]) ?? UNSAID_PREFIX),
  )
  return [...new Set(paths)]
}

const USE_PATH_TYPES: ReadonlySet<string> = new Set(["string", "template_string", "regex"])

// Express reads an array's first entry, at any depth, to tell a path from a handler, and an
// empty array is a path.
function isUsePath(node: SyntaxNode): boolean {
  const value = unwrapValue(node)
  if (value.type !== "array") return USE_PATH_TYPES.has(value.type)
  const [first] = writtenChildren(value)
  return first === undefined || isUsePath(first)
}

/** Express flattens arrays of handlers, at any depth and through a spread of one. */
function flattened(node: SyntaxNode): SyntaxNode[] {
  const value = unwrapValue(node)
  if (value.type === "array") return writtenChildren(value).flatMap(flattened)
  if (value.type === "spread_element") {
    const [spread] = writtenChildren(value)
    if (spread !== undefined && unwrapValue(spread).type === "array") return flattened(spread)
  }
  return [value]
}
