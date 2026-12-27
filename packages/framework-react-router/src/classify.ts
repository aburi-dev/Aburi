import {
  asSyntaxNode,
  exportNames,
  recordedFrameworks,
  type SyntaxNode,
  type Wrapping,
  wrappingOfDeclared,
} from "@aburi/core"
import {
  CALL_ARGUMENT_FUNCTION_DERIVED_BY,
  type FrameworkClassifyContext,
  type FrameworkFileContext,
  type OpaqueAstNode,
  type SymbolCandidate,
  type SymbolClassification,
} from "@aburi/types"
import { configuredRoutes } from "./configured-routes"
import {
  frameworkReactRouterManifest,
  REACT_ROUTER_DERIVED_BY_PREFIX,
  type ReactRouterExtKind,
} from "./manifest"
import { type ModuleMiddleware, routeMiddlewareOf } from "./middleware"
import {
  COMPONENT_ROLES,
  MIDDLEWARE_OF,
  MIDDLEWARE_ROLES,
  ROUTE_EXPORTS,
  type RouteExportRole,
} from "./roles"
import { isRouteConfig, type RouteModule, routeCompanionsFor, routeModuleOf } from "./route-module"
import { servedRoutes } from "./served-paths"
import { programOf } from "./syntax"

/** The files a file's classification reads, for a file of a React Router or Remix app. */
export function reactRouterCompanions(ctx: FrameworkFileContext): string[] {
  return buildsOnReactRouter(ctx) ? routeCompanionsFor(ctx) : []
}

export function classifyReactRouterSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const names = new Set(exportNames(symbol))
  if (names.has("default") && isRouteConfig(ctx)) return classifyRouteConfig(symbol, ctx)
  const written = [...ROUTE_EXPORTS].filter(([name]) => names.has(name)).map(([, role]) => role)
  if (written.length === 0 || !buildsOnReactRouter(ctx)) return null
  const node = asSyntaxNode(symbol.fullNode)
  const program = node === null ? null : programOf(node)
  if (program === null) return null
  const module = routeModuleOf(ctx, program)
  if (module === null) return null
  const roles = [...new Set(written)].filter((role) => takes(role, symbol, module))
  const [role] = roles
  if (role === undefined) return null
  const exported = middlewareFor(role, program, ctx)
  const wrapping = wrappingOfExport(role, symbol, node)
  // The module's middleware runs before the router calls the export, and so before what wraps it.
  const middleware = [...exported.names, ...wrapping.names]
  const calls = [...exported.calls, ...wrapping.calls]
  const routes = servedRoutes(roles, module)
  return {
    extKind: `${REACT_ROUTER_DERIVED_BY_PREFIX}:${role}` satisfies ReactRouterExtKind,
    derivedBy: [
      ...roles.map((taken) => `${REACT_ROUTER_DERIVED_BY_PREFIX}:${taken}`),
      `${REACT_ROUTER_DERIVED_BY_PREFIX}:${module.evidence}`,
      ...routeDetails(module),
    ].join(";"),
    confidence: module.confidence,
    ...(routes.length > 0 ? { routes } : {}),
    ...(middleware.length > 0 ? { middleware } : {}),
    ...(calls.length > 0 ? { calls } : {}),
  }
}

/** The routes the config writes stand in `middleware`, so that one that moves is a change of its logic. */
function classifyRouteConfig(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const node = asSyntaxNode(symbol.fullNode)
  const program = node === null ? null : programOf(node)
  if (program === null || symbol.kind !== "const" || !buildsOnReactRouter(ctx)) return null
  const routes = configuredRoutes(program)
  const extKind: ReactRouterExtKind = `${REACT_ROUTER_DERIVED_BY_PREFIX}:routes`
  return { extKind, derivedBy: extKind, ...(routes.length > 0 ? { middleware: routes } : {}) }
}

// A route module's file name is common outside the framework, so the path alone is no evidence.
function buildsOnReactRouter(ctx: FrameworkFileContext): boolean {
  const { name, provides } = frameworkReactRouterManifest
  const recorded = recordedFrameworks(ctx.component, ctx.nearestPackage)
  if (recorded.some((framework) => framework === name || provides.frameworks.includes(framework))) {
    return true
  }
  return ctx.imports.some(({ source }) => isReactRouterSource(source))
}

function isReactRouterSource(source: string): boolean {
  return (
    source === "react-router" ||
    source.startsWith("@react-router/") ||
    source.startsWith("@remix-run/") ||
    source.startsWith("./+types/")
  )
}

function takes(role: RouteExportRole, symbol: SymbolCandidate<OpaqueAstNode>, module: RouteModule) {
  if (role === "layout" && module.evidence !== "root") return false
  if (MIDDLEWARE_ROLES.has(role)) return symbol.kind === "const"
  if (COMPONENT_ROLES.has(role)) return isComponentValue(symbol)
  return symbol.kind === "function" || symbol.kind === "const"
}

/** `withAuth(function Page() {…})` is a `const` the language plugin cannot see to be a function; the function it is handed is the evidence. */
function isComponentValue(symbol: SymbolCandidate<OpaqueAstNode>): boolean {
  if (symbol.kind === "function") return true
  return symbol.kind === "const" && symbol.derivedBy.includes(CALL_ARGUMENT_FUNCTION_DERIVED_BY)
}

const NO_MIDDLEWARE: ModuleMiddleware = { names: [], calls: [] }

function middlewareFor(
  role: RouteExportRole,
  program: SyntaxNode,
  ctx: FrameworkClassifyContext,
): ModuleMiddleware {
  const side = MIDDLEWARE_OF.get(role)
  return side === undefined ? NO_MIDDLEWARE : routeMiddlewareOf(program, ctx)[side]
}

/** The calls a function the router calls goes through first, as `loader = withAuth(async () => {})` does. */
function wrappingOfExport(
  role: RouteExportRole,
  symbol: SymbolCandidate<OpaqueAstNode>,
  statement: SyntaxNode | null,
): Wrapping {
  if (statement === null || MIDDLEWARE_ROLES.has(role)) return NO_MIDDLEWARE
  return wrappingOfDeclared(statement, symbol.name)
}

/** Each route path the module is at, and whether one of its routes is an index or a pathless layout. */
function routeDetails(module: RouteModule): string[] {
  const paths = [
    ...new Set(module.routes.flatMap(({ path }) => (path === null ? [] : [`route-path:${path}`]))),
  ].sort()
  return [
    ...paths,
    ...(module.routes.some(({ index }) => index) ? ["index-route"] : []),
    ...(module.routes.some(({ pathless }) => pathless) ? ["pathless-route"] : []),
  ]
}
