import {
  asSyntaxNode,
  calleeName,
  declaratorValue,
  lastQnameSegment,
  referenceCalls,
  type SyntaxNode,
} from "@aburi/core"
import type {
  Confidence,
  FrameworkCall,
  FrameworkClassifyContext,
  OpaqueAstNode,
  RouteDeclaration,
  SymbolCandidate,
  SymbolClassification,
} from "@aburi/types"
import { routesOf } from "./endpoints"
import type { ExpressExtKind } from "./ext-kinds"
import { EXPRESS_DERIVED_BY_PREFIX } from "./ext-kinds"
import { hasExpressImport } from "./imports"
import { analyzeUseArguments, type MountedArgument } from "./middleware"
import { type HandedApp, headOf, registrarOf } from "./registrars"
import {
  type Registration,
  registersRoute,
  registrationMiddleware,
  registrationsOf,
  statementsMiddleware,
} from "./registration-middleware"
import { REQUIRE } from "./required-module"
import {
  EXPRESS_ROUTER_FACTORIES,
  expressAppFactories,
  extractRouterCall,
  isAppFactoryCall,
  type ModuleBindings,
  moduleBindings,
} from "./router"
import { EXPRESS_MIDDLEWARE_METHOD, hasRouteArguments, isRouteMethod } from "./routes"
import { leadsBoundIn } from "./use-lead"

/** `extKind` narrowed to the plugin's own union so a typo fails to compile. */
interface ExpressClassification {
  extKind?: ExpressExtKind
  derivedBy: string
  confidence: Confidence
  middleware?: readonly string[]
  calls?: readonly FrameworkCall[]
  routes?: readonly RouteDeclaration[]
}

export function classifyExpressSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const result = classifyBySymbolKind(symbol, ctx)
  if (result === null) return null
  const middleware = result.middleware ?? []
  const calls = result.calls ?? []
  const routes = result.routes ?? []
  return {
    ...(result.extKind === undefined ? {} : { extKind: result.extKind }),
    derivedBy: result.derivedBy,
    confidence: result.confidence,
    ...(middleware.length > 0 ? { middleware } : {}),
    ...(calls.length > 0 ? { calls } : {}),
    ...(routes.length > 0 ? { routes } : {}),
  }
}

function classifyBySymbolKind(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): ExpressClassification | null {
  if (symbol.kind === "const") return classifyConstSymbol(symbol, ctx)
  if (symbol.kind === "call") return classifyCallSymbol(symbol, ctx)
  if (symbol.kind === "function") return classifyFunctionSymbol(symbol, ctx)
  return null
}

function classifyConstSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): ExpressClassification | null {
  const routerCall = extractRouterCall(symbol.fullNode, symbol.name)
  if (routerCall === null) return classifyAppSymbol(symbol, ctx)
  // An `express` import is what separates "definitely Express" (high) from "matches the pattern" (medium).
  const confidence: Confidence = hasExpressImport(ctx) ? "high" : "medium"
  return {
    extKind: "framework:express:router",
    derivedBy: `${EXPRESS_DERIVED_BY_PREFIX}:router:${routerCall.name}`,
    confidence,
    routes: [{ kind: "scope", protocol: "http" }, ...handedToRegistrars(symbol, ctx)],
  }
}

/** What a function the module hands the app or router registers on it, it serves at its own root. */
function handedToRegistrars(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): RouteDeclaration[] {
  const node = asSyntaxNode(symbol.fullNode)
  if (node === null) return []
  return rootMounts(moduleBindings(ctx, node).handedOn.get(lastQnameSegment(symbol.name)) ?? [])
}

function rootMounts(names: readonly string[]): RouteDeclaration[] {
  return names.map((name) => ({ kind: "mount", protocol: "http", path: "/", name }))
}

// An app is served at the root of the server that listens with it; a Router only where mounted.
function classifyAppSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): ExpressClassification | null {
  const node = asSyntaxNode(symbol.fullNode)
  const value = node === null ? null : declaratorValue(node, lastQnameSegment(symbol.name))
  const factories = expressAppFactories(ctx.imports)
  if (value === null || !isAppFactoryCall(value, factories)) return null
  const factory = value.childForFieldName("function")?.text ?? ""
  return {
    derivedBy: `${EXPRESS_DERIVED_BY_PREFIX}:app:${factory}`,
    confidence: "high",
    routes: [{ kind: "scope", protocol: "http", root: true }, ...handedToRegistrars(symbol, ctx)],
  }
}

/** A function that registers on an app, whose registrations the language plugin reads as no Symbols of their own. */
function classifyFunctionSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): ExpressClassification | null {
  const node = asSyntaxNode(symbol.fullNode)
  const registrar = node === null ? null : registrarOf(node, lastQnameSegment(symbol.name), ctx)
  if (registrar === null) return null
  const { evidence, declared, statements, handed, locals } = registrar
  const reachable = (name: string): boolean => !locals.has(headOf(name))
  const routes = handed === null ? [] : routesOfHanded(handed, reachable)
  const confidence: Confidence = declared ? "high" : "medium"
  if (statements.length === 0) {
    return { derivedBy: `${EXPRESS_DERIVED_BY_PREFIX}:handed:${evidence}`, confidence, routes }
  }
  const handlers = statements.flat().flatMap((registration) => registration.handlers)
  return {
    extKind: "framework:express:registrar",
    derivedBy: `${EXPRESS_DERIVED_BY_PREFIX}:registrar:${evidence}`,
    confidence,
    middleware: statementsMiddleware(statements),
    calls: referenceCalls(handlers).filter(({ target }) => reachable(target)),
    routes,
  }
}

// The function stands for the app it is handed: what it registers is served wherever that app is.
function routesOfHanded(
  { parameter, registrations, to }: HandedApp,
  reachable: (name: string) => boolean,
): RouteDeclaration[] {
  return [
    { kind: "scope", protocol: "http" },
    ...routesOf(registrations, parameter).filter(
      (route) =>
        route.kind !== "mount" || reachable(route.module === undefined ? route.name : REQUIRE),
    ),
    ...rootMounts(to),
  ]
}

function classifyCallSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): ExpressClassification | null {
  const call = asSyntaxNode(symbol.fullNode)
  if (call === null) return null
  const bindings = moduleBindings(ctx, call)
  const registrations = registrationsOf(call, leadsBoundIn(bindings))
  const registration = classifyRegistration(call, registrations, symbol, ctx, bindings)
  if (registration === null) return null
  // Express runs every handler a registration names, so each is a call the Symbol makes and the
  // handler's effects are the route's.
  const handlers = registrations.flatMap((step) => step.handlers)
  return {
    ...registration,
    middleware: registrationMiddleware(registrations),
    calls: referenceCalls(handlers),
    routes: routesOf(registrations),
  }
}

function classifyRegistration(
  call: SyntaxNode,
  registrations: readonly Registration[],
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
  bindings: ModuleBindings,
): ExpressClassification | null {
  const callee = calleeName(call)
  if (callee === null) return null
  const importAnchored = hasExpressImport(ctx)

  if (isRouteMethod(callee.leaf) && hasRouteArguments(call)) {
    // The language plugin names the Symbol after the chain's outermost call, so that method leads,
    // agreeing with the `call-statement:` entry.
    const methods = new Set([
      callee.name,
      ...registrations.filter(registersRoute).map((route) => route.callee.name),
    ])
    return {
      extKind: "framework:express:route",
      derivedBy: [...methods].map((name) => `${EXPRESS_DERIVED_BY_PREFIX}:route:${name}`).join(";"),
      confidence: importAnchored ? "high" : "medium",
    }
  }

  if (callee.leaf === EXPRESS_MIDDLEWARE_METHOD) {
    return classifyUseCall(callee.name, symbol, importAnchored, bindings)
  }

  return null
}

function classifyUseCall(
  name: string,
  symbol: SymbolCandidate<OpaqueAstNode>,
  importAnchored: boolean,
  bindings: ModuleBindings,
): ExpressClassification | null {
  const receiver = name.slice(0, name.lastIndexOf("."))
  const onExpress = importAnchored || bindings.apps.has(receiver) || bindings.routers.has(receiver)
  const shape = analyzeUseArguments(symbol.fullNode, bindings, onExpress)
  if (shape === null) return null

  if (shape.hasErrorHandler) {
    return {
      extKind: "framework:express:error-middleware",
      derivedBy: `${EXPRESS_DERIVED_BY_PREFIX}:error-middleware:${name};arity-4`,
      confidence: importAnchored ? "high" : "medium",
    }
  }

  const mount = shape.mounted === null ? null : mountOf(shape.mounted, bindings, importAnchored)
  if (mount !== null) {
    return {
      extKind: "framework:express:mount",
      derivedBy: `${EXPRESS_DERIVED_BY_PREFIX}:mount:${name};${mount.tag}`,
      confidence: mount.confidence,
    }
  }

  if (shape.hasRegularHandler || shape.hasIdentifierArg || shape.hasCallArg) {
    const arity = shape.hasRegularHandler
      ? "arity-3"
      : shape.hasIdentifierArg
        ? "identifier-arg"
        : "factory-call"
    // A name or a call's result is not arity-checked, so it is capped at medium.
    const confidence: Confidence = shape.hasRegularHandler && importAnchored ? "high" : "medium"
    return {
      extKind: "framework:express:middleware",
      derivedBy: `${EXPRESS_DERIVED_BY_PREFIX}:middleware:${name};${arity}`,
      confidence,
    }
  }

  return null
}

interface Mount {
  tag: "router-identifier" | "router-call" | "require-call"
  confidence: Confidence
}

function mountOf(
  mounted: MountedArgument,
  bindings: ModuleBindings,
  importAnchored: boolean,
): Mount | null {
  if (mounted.kind === "call") {
    const { callee } = mounted
    if (callee === null) return null
    if (EXPRESS_ROUTER_FACTORIES.has(callee.leaf)) {
      return { tag: "router-call", confidence: importAnchored ? "high" : "medium" }
    }
    // What a required module exports is not read, any more than an imported name's declaration.
    return callee.name === REQUIRE ? { tag: "require-call", confidence: "medium" } : null
  }
  // A function the module writes is middleware; only a Router it binds proves a mount, and an
  // imported name's declaration is not read.
  if (bindings.functions.has(mounted.name)) return null
  const declaredRouter = bindings.routers.has(mounted.name)
  return {
    tag: "router-identifier",
    confidence: declaredRouter && importAnchored ? "high" : "medium",
  }
}
