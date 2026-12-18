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
import {
  analyzeUseArguments,
  EXPRESS_MIDDLEWARE_METHOD,
  type MountedArgument,
  type UseArgumentShape,
} from "./middleware"
import {
  type Registration,
  registersRoute,
  registrationMiddleware,
  registrationsOf,
} from "./registration-middleware"
import {
  EXPRESS_ROUTER_FACTORIES,
  expressAppFactories,
  extractRouterCall,
  isAppFactoryCall,
  type ModuleBindings,
  moduleBindings,
} from "./router"
import { hasRouteArguments, isRouteMethod } from "./routes"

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
    routes: [{ kind: "scope", protocol: "http" }],
  }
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
    routes: [{ kind: "scope", protocol: "http", root: true }],
  }
}

function classifyCallSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): ExpressClassification | null {
  const call = asSyntaxNode(symbol.fullNode)
  if (call === null) return null
  const bindings = moduleBindings(call, ctx.imports)
  const registrations = registrationsOf(call, bindings)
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
  const shape = analyzeUseArguments(symbol.fullNode)
  if (shape === null) return null

  if (shape.hasErrorHandler) {
    return {
      extKind: "framework:express:error-middleware",
      derivedBy: `${EXPRESS_DERIVED_BY_PREFIX}:error-middleware:${name};arity-4`,
      confidence: importAnchored ? "high" : "medium",
    }
  }

  const mount = isMountShape(shape) ? mountOf(shape.mounted, bindings, importAnchored) : null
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

function isMountShape(
  shape: UseArgumentShape,
): shape is UseArgumentShape & { readonly mounted: MountedArgument } {
  return shape.mounted !== null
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
    return callee.name === "require" ? { tag: "require-call", confidence: "medium" } : null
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
