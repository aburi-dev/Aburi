import {
  type CalleeName,
  calledNode,
  calleeName,
  chainCalls,
  middlewareNames,
  type SyntaxNode,
  writtenChildren,
} from "@aburi/core"
import { COMPUTED_TARGET_SEGMENT } from "@aburi/types"
import {
  EXPRESS_MIDDLEWARE_METHOD,
  handlerArguments,
  hasRouteArguments,
  hasRouteCallUpTheChain,
  isRouteMethod,
} from "./routes"
import {
  flattened,
  type LeadNamed,
  readUse,
  type UseLead,
  type WrittenPath,
  writtenPaths,
} from "./use-lead"

export interface Registration {
  readonly call: SyntaxNode
  readonly callee: CalleeName
  /** What it hands Express to run, flattened as Express flattens it, the path left out. */
  readonly handlers: readonly SyntaxNode[]
  /** The paths it is made at, as written: `/` where a `use` writes none, null for one the source does not spell. */
  readonly at: readonly WrittenPath[]
}

/** The `use` and route registrations a statement's chain makes, in the order it makes them. */
export function registrationsOf(call: SyntaxNode, leadNamed: LeadNamed): Registration[] {
  return chainCalls(call)
    .toReversed()
    .flatMap((registration) => {
      const callee = calleeName(registration)
      if (callee?.leaf === EXPRESS_MIDDLEWARE_METHOD) {
        const args = writtenChildren(registration.childForFieldName("arguments"))
        const { lead, handlers } = readUse(args, leadNamed)
        return [{ call: registration, callee, handlers, at: orUnsaid(usedAt(lead)) }]
      }
      if (callee === null || !isRouteRegistration(registration)) return []
      const handlers = handlerArguments(registration).flatMap(flattened)
      return [
        { call: registration, callee, handlers, at: orUnsaid(routedAt(registration, leadNamed)) },
      ]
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

const ROOT_PATH = "/"

function usedAt(lead: UseLead): readonly WrittenPath[] {
  if (lead.kind === "path") return lead.paths
  return [lead.kind === "handler" ? ROOT_PATH : null]
}

/** A registration that writes no path at all, `use([], requireAdmin)`, is made at one it does not say. */
function orUnsaid(paths: readonly WrittenPath[]): readonly WrittenPath[] {
  return paths.length === 0 ? [null] : paths
}

/** The path of the `.route(path)` a registration is chained on, or its own first argument. */
function routedAt(call: SyntaxNode, leadNamed: LeadNamed): readonly WrittenPath[] {
  const routed = hasRouteCallUpTheChain(call) ? routeCallOf(call) : call
  const [first] = writtenChildren(routed?.childForFieldName("arguments") ?? null)
  return first === undefined ? [] : writtenPaths(first, leadNamed)
}

function routeCallOf(call: SyntaxNode): SyntaxNode | null {
  const callee = calledNode(call)
  const steps = callee === null ? [] : chainCalls(callee)
  return steps.find((step) => calleeName(step)?.leaf === "route") ?? null
}
