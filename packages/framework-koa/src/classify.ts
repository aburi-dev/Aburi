import {
  asSyntaxNode,
  calleeName,
  declaratorValue,
  declaredFunction,
  lastQnameSegment,
  middlewareNames,
  referenceCalls,
  type SyntaxNode,
  writtenChildren,
} from "@aburi/core"
import { aheadOfLast, annotatedType, declaratorOf } from "@aburi/javascript-support"
import {
  type Ahead,
  aheadOfRoutes,
  aheadUnder,
  joinAhead,
  NOTHING_AHEAD,
  roleClassification,
} from "@aburi/tree-sitter-support"
import {
  COMPUTED_TARGET_SEGMENT,
  type Confidence,
  type FrameworkClassifyContext,
  type OpaqueAstNode,
  type RouteDeclaration,
  type SymbolCandidate,
  type SymbolClassification,
} from "@aburi/types"
import { KOA_PREFIX, type KoaExtKind } from "./ext-kinds"
import { koaNamesOf } from "./library"
import { servedPaths, UNSAID_PATH, type WrittenPath } from "./paths"
import {
  moduleRegistrars,
  type PlacedRegistration,
  type Registrar,
  registrarOf,
} from "./registrars"
import { type Reference, type Registration, readChain, registrationsGiven } from "./registrations"
import { type BlockScope, koaModuleOf } from "./scopes"
import { isServed, isWrittenAgainstKoa } from "./written-against"

/** Reads a Symbol as Koa does: an app or a router, what is registered on one, or what registers it. */
export function classifyKoaSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const node = asSyntaxNode(symbol.fullNode)
  if (node === null) return null
  switch (symbol.kind) {
    case "call":
      return classifyStatement(node, ctx)
    case "const":
      return classifyBinding(node, lastQnameSegment(symbol.name), ctx)
    case "function":
    case "method":
      return classifyFunction(node, lastQnameSegment(symbol.name), ctx)
    case "module":
      return classifyRegistrars(moduleRegistrars(node, ctx))
    default:
      return null
  }
}

/** A registration a module makes at its top level, the language plugin's call Symbol. */
function classifyStatement(
  call: SyntaxNode,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const module = koaModuleOf(ctx, call)
  const chain = readChain(call, module)
  if (chain?.start.kind !== "named" || chain.registrations.length === 0) return null
  const on = module.namedFor(chain.start.name)
  if (!isWrittenAgainstKoa(ctx) || !isServed(on, chain.registrations, module)) return null
  const isMade = module.heldBy(on) !== null
  return classifyRegistrations(chain.registrations, on, isMade ? "high" : "medium")
}

function classifyBinding(
  statement: SyntaxNode,
  name: string,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const type = annotatedType(declaratorOf(statement, name))
  if (type !== null && koaNamesOf(ctx).roleNamed(type) === "middleware-type") {
    return middlewareDefinition(type)
  }
  const value = declaratorValue(statement, name)
  if (value === null) return null
  const module = koaModuleOf(ctx, statement)
  const chain = readChain(value, module)
  if (chain?.start.kind === "made" && chain.gives === "holder") {
    const { holds, how } = chain.start
    // What a module exports by default without a name for it has no statements to look for.
    const prefix = module.binds(name)
      ? module.prefixOf(name)
      : chain.prefix === undefined
        ? chain.start.prefix
        : chain.prefix
    const handedTo = module.handedTo.get(name) ?? []
    return roleClassification({
      extKind: extKind(holds),
      evidence: [how],
      confidence: "high",
      ahead: aheadOf(chain.registrations),
      routes: [
        {
          kind: "scope",
          protocol: "http",
          ...(holds === "app" ? { root: true } : {}),
          ...(prefix === undefined ? {} : { prefix: servedPrefix(prefix) }),
        },
        ...chain.registrations.flatMap((each) => routesOf(each)),
        ...handedTo.map((to) => mountAt("/", to)),
      ],
    })
  }
  return classifyMiddleware(value, module)
}

/** A const that holds one middleware made of others, or of the routes of routers. */
function classifyMiddleware(value: SyntaxNode, module: BlockScope): SymbolClassification | null {
  if (module.holds(value) !== "middleware") return null
  const maker = calleeName(value)?.name ?? COMPUTED_TARGET_SEGMENT
  const given = registrationsGiven([value], maker, ["/"], module)
  const isMount = given.some(isCertainMount)
  return roleClassification({
    extKind: extKind(isMount ? "mount" : "middleware-definition"),
    evidence: [maker],
    confidence: "high",
    ahead: aheadOf(given),
    routes: [{ kind: "scope", protocol: "http" }, ...given.flatMap((each) => routesOf(each))],
  })
}

function classifyFunction(
  node: SyntaxNode,
  name: string,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const fn = declaredFunction(node, name)
  if (fn === null) return null
  const type = annotatedMiddleware(fn, name, ctx)
  if (type !== null) return middlewareDefinition(type)
  const registrar = registrarOf(fn, ctx)
  return registrar === null ? null : classifyRegistrars([registrar])
}

/** Koa's type of a middleware, or of what it is called with, where the function names one. */
function annotatedMiddleware(
  fn: SyntaxNode,
  name: string,
  ctx: FrameworkClassifyContext,
): string | null {
  const names = koaNamesOf(ctx)
  const roleOf = (type: string | null) => (type === null ? null : names.roleNamed(type))
  const held = koaModuleOf(ctx, fn).declaratorHolding(name, fn)
  const type = annotatedType(held)
  if (roleOf(type) === "middleware-type") return type
  const [context, next, ...more] = writtenChildren(fn.childForFieldName("parameters")).map(
    annotatedType,
  )
  const takesNext = more.length === 0 && next !== undefined
  if (!takesNext || context === undefined || roleOf(context) !== "context-type") return null
  return next === null || roleOf(next) === "next-type" ? context : null
}

function middlewareDefinition(how: string, ahead: Ahead = NOTHING_AHEAD): SymbolClassification {
  return roleClassification({
    extKind: extKind("middleware-definition"),
    evidence: [how],
    confidence: "high",
    ahead,
  })
}

/** What the code of one Symbol registers, each registration at the paths the code puts it at. */
function classifyRegistrars(registrars: readonly Registrar[]): SymbolClassification | null {
  if (registrars.length === 0) return null
  const stoodFor = registrars.flatMap(({ standsFor }) => standsFor ?? [])
  const scope: RouteDeclaration = {
    kind: "scope",
    protocol: "http",
    ...(stoodFor.includes("app") ? { root: true } : {}),
  }
  const read = registrars.map(readingOf)
  return roleClassification({
    extKind: extKind("registrar"),
    evidence: registrars.map(({ evidence }) => evidence),
    confidence: registrars.every(({ isDeclared }) => isDeclared) ? "high" : "medium",
    ahead: joinAhead(read.map(({ ahead }) => ahead)),
    routes: [...(stoodFor.length === 0 ? [] : [scope]), ...read.flatMap(({ routes }) => routes)],
  })
}

function readingOf({ registered, locals }: Registrar): {
  readonly ahead: Ahead
  readonly routes: readonly RouteDeclaration[]
} {
  const isReachable = ({ name, module }: Reference) =>
    module !== undefined || !locals.has(name.split(".", 1)[0] ?? name)
  const { names, calls } = joinAhead(
    registered.map(({ registration }) => headedAhead(registration)),
  )
  return {
    ahead: { names, calls: calls.filter(({ target }) => isReachable({ name: target })) },
    routes: registered.flatMap((each) => placedRoutes(each, isReachable)),
  }
}

function placedRoutes(
  { registration, on }: PlacedRegistration,
  isReachable: (reference: Reference) => boolean,
): RouteDeclaration[] {
  if (registration.kind === "mount" && !isReachable(registration.target)) return []
  const last = registration.kind === "route" ? registration.handlers.at(-1) : undefined
  const [handler] = last === undefined ? [] : referenceCalls([last])
  const isNamed = handler !== undefined && isReachable({ name: handler.target })
  return routesOf(registration, on, isNamed ? handler.target : null)
}

function isCertainMount(registration: Registration): boolean {
  return registration.kind === "mount" && registration.isCertain
}

function classifyRegistrations(
  registrations: readonly Registration[],
  on: string,
  confidence: Confidence,
): SymbolClassification {
  const role = registrations.some(({ kind }) => kind === "route")
    ? "route"
    : registrations.some(isCertainMount)
      ? "mount"
      : "middleware"
  const own = registrations.filter(
    (each) =>
      each.kind === (role === "middleware" ? "use" : role) &&
      (role !== "mount" || isCertainMount(each)),
  )
  return roleClassification({
    extKind: extKind(role),
    // The language plugin names the Symbol after the chain's last call, so that one leads.
    evidence: own.toReversed().map(({ by }) => by),
    confidence,
    ahead: aheadOf(registrations),
    routes: registrations.flatMap((each) => routesOf(each, on)),
  })
}

/** What one Symbol's registrations run, each name told apart only where the Symbol does not say of which. */
function aheadOf(registrations: readonly Registration[]): Ahead {
  const running = registrations.filter(({ kind }) => kind !== "mount")
  const [only, ...others] = running
  const isAlone = only !== undefined && others.length === 0 && only.paths.length === 1
  if (isAlone && (only.kind === "route" || only.paths[0] === "/")) return runBy(only)
  return joinAhead(running.map(headedAhead))
}

/** What a registration runs, each name behind the method and the path it runs at. */
function headedAhead(registration: Registration): Ahead {
  const ahead = runBy(registration)
  if (registration.kind === "mount") return NOTHING_AHEAD
  return joinAhead(
    registration.paths.map((path) =>
      registration.kind === "use"
        ? aheadUnder(ahead, path)
        : aheadOfRoutes(ahead, registration.methods ?? [COMPUTED_TARGET_SEGMENT], path),
    ),
  )
}

/** The names of what a registration runs ahead of what answers, and a call of each it runs. */
function runBy(registration: Registration): Ahead {
  if (registration.kind === "mount") return NOTHING_AHEAD
  const { kind, handlers } = registration
  const ahead = kind === "use" ? handlers : aheadOfLast(handlers)
  return { names: middlewareNames(ahead), calls: referenceCalls(handlers) }
}

/** The routes and the mounts of a registration, on the Symbol's own scope or on the one `on` names. */
function routesOf(
  registration: Registration,
  on: string | null = null,
  handler: string | null = null,
): RouteDeclaration[] {
  const within = on === null ? {} : { on }
  switch (registration.kind) {
    case "use":
      return []
    case "mount": {
      const paths = registration.paths.flatMap(mountPaths)
      return [...new Set(paths)].map((path) => mountAt(path, registration.target, within))
    }
    case "route": {
      const { methods, paths } = registration
      const served = paths.flatMap((path) => (path === null ? [] : (servedPaths(path) ?? [])))
      return served.flatMap((path) =>
        (methods ?? []).map((method) => ({
          kind: "endpoint" as const,
          protocol: "http" as const,
          method,
          path,
          ...within,
          ...(handler === null ? {} : { handler }),
        })),
      )
    }
  }
}

function mountAt(
  path: string,
  target: Reference,
  within: { readonly on?: string } = {},
): RouteDeclaration {
  return { kind: "mount", protocol: "http", path, ...within, ...target }
}

/** A path the module does not say whole still puts what is mounted under one. */
function mountPaths(path: WrittenPath): string[] {
  return (path === null ? null : servedPaths(path)) ?? [UNSAID_PATH]
}

function servedPrefix(prefix: WrittenPath): string {
  const [path, ...others] = mountPaths(prefix)
  return path === undefined || others.length > 0 ? UNSAID_PATH : path
}

type KoaRoleName = KoaExtKind extends `${typeof KOA_PREFIX}:${infer Role}` ? Role : never

function extKind(role: KoaRoleName): KoaExtKind {
  return `${KOA_PREFIX}:${role}`
}
