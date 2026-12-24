import {
  type CalleeName,
  calledNode,
  calleeName,
  chainCalls,
  decodeStringLiteral,
  middlewareNames,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import { COMPUTED_TARGET_SEGMENT } from "@aburi/types"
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
  /** The paths it is made at, as written: `/` where a `use` writes none, null for one the source does not spell. */
  readonly at: readonly (string | null)[]
}

/** The `use` and route registrations a statement's chain makes, in the order it makes them. */
export function registrationsOf(call: SyntaxNode, leadNamed: LeadNamed): Registration[] {
  return chainCalls(call)
    .toReversed()
    .flatMap((registration) => {
      const callee = calleeName(registration)
      if (callee?.leaf === EXPRESS_MIDDLEWARE_METHOD) {
        const args = writtenChildren(registration.childForFieldName("arguments"))
        // Express takes a lone argument for a handler, as a path would leave nothing to mount.
        const lead = args.length === 1 ? HANDLER_LEAD : useLead(args[0], leadNamed)
        const handlers = (lead.kind === "path" ? args.slice(1) : args).flatMap(flattened)
        return [{ call: registration, callee, handlers, at: orUnsaid(usedAt(lead)) }]
      }
      if (callee === null || !isRouteRegistration(registration)) return []
      const handlers = handlerArguments(registration).flatMap(flattened)
      return [{ call: registration, callee, handlers, at: orUnsaid(routedAt(registration)) }]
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
  return registrations.flatMap((registration, index) => {
    const names = runAhead(registration, registrations.slice(index + 1))
    const { leaf } = registration.callee
    if (!qualified || leaf === EXPRESS_MIDDLEWARE_METHOD) return names
    return names.length === 0 ? [`${leaf}:`] : names.map((name) => `${leaf}:${name}`)
  })
}

/**
 * What each statement's registrations run ahead of their handlers, where one Symbol makes them all:
 * each name after the method and the path of the registration that runs it, written as one string
 * literal, so that a diff reading the entry as code takes neither for a name a rename rewrites. A
 * registration that runs none is marked by its method and path alone.
 */
export function statementsMiddleware(statements: readonly (readonly Registration[])[]): string[] {
  return statements.flatMap((registrations) =>
    registrations.flatMap((registration, index) => {
      const names = runAhead(registration, registrations.slice(index + 1))
      return registration.at.flatMap((path) => {
        const where = `${registration.callee.leaf} ${path ?? COMPUTED_TARGET_SEGMENT}`
        const key = JSON.stringify(where)
        return names.length === 0 ? [key] : names.map((name) => `${key} ${name}`)
      })
    }),
  )
}

/** The names of what a registration runs ahead of its handler, given those its chain makes after it. */
function runAhead({ callee, handlers }: Registration, later: readonly Registration[]): string[] {
  const answersNone =
    callee.leaf === EXPRESS_MIDDLEWARE_METHOD ||
    (callee.leaf === ALL_METHODS && later.some(registersRoute))
  return middlewareNames(answersNone ? handlers : handlers.slice(0, -1))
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
export type UseLead =
  | { readonly kind: "path"; readonly paths: readonly (string | null)[] }
  | { readonly kind: "handler" }
  | { readonly kind: "either" }

const HANDLER_LEAD: UseLead = { kind: "handler" }
const ROOT_PATH = "/"

/** What a `use` handed the name first is handed. */
export type LeadNamed = (name: string) => UseLead

/** What the names a module or a function binds are to a `use`. */
export function leadsBoundIn({ strings, functions, routers, apps }: ModuleBindings): LeadNamed {
  return (name) => {
    const text = strings.get(name)
    if (text !== undefined) return { kind: "path", paths: [text] }
    const handler = functions.has(name) || routers.has(name) || apps.has(name)
    return handler ? HANDLER_LEAD : { kind: "either" }
  }
}

function useLead(first: SyntaxNode | undefined, leadNamed: LeadNamed): UseLead {
  if (first === undefined) return HANDLER_LEAD
  const value = unwrapValue(first)
  if (isUsePath(value)) return { kind: "path", paths: writtenPaths(value) }
  switch (value.type) {
    case "identifier":
      return leadNamed(value.text)
    case "binary_expression":
      return value.childForFieldName("operator")?.type === "+"
        ? { kind: "path", paths: [null] }
        : { kind: "either" }
    case "call_expression":
    case "arrow_function":
    case "function_expression":
      return HANDLER_LEAD
    default:
      return { kind: "either" }
  }
}

function usedAt(lead: UseLead): readonly (string | null)[] {
  if (lead.kind === "path") return lead.paths
  return [lead.kind === "handler" ? ROOT_PATH : null]
}

/** A registration that writes no path at all, `use([], requireAdmin)`, is made at one it does not say. */
function orUnsaid(paths: readonly (string | null)[]): readonly (string | null)[] {
  return paths.length === 0 ? [null] : paths
}

/** The path of the `.route(path)` a registration is chained on, or its own first argument. */
function routedAt(call: SyntaxNode): readonly (string | null)[] {
  const routed = hasRouteCallUpTheChain(call) ? routeCallOf(call) : call
  const [first] = writtenChildren(routed?.childForFieldName("arguments") ?? null)
  return first === undefined ? [] : writtenPaths(first)
}

function routeCallOf(call: SyntaxNode): SyntaxNode | null {
  const callee = calledNode(call)
  const steps = callee === null ? [] : chainCalls(callee)
  return steps.find((step) => calleeName(step)?.leaf === "route") ?? null
}

/** Each path of an array, or the one written; null for one the source does not spell whole. */
function writtenPaths(node: SyntaxNode): (string | null)[] {
  const value = unwrapValue(node)
  if (value.type === "array") return writtenChildren(value).flatMap(writtenPaths)
  if (value.type !== "string" && value.type !== "template_string") return [null]
  const { value: text, whole } = decodeStringLiteral(value)
  return [whole ? text : null]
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
