import {
  asSyntaxNode,
  DEFAULT_EXPORT_NAME,
  declaratorValue,
  exportNames,
  packageDirectory,
  recordedFrameworks,
  type Wrapping,
  wrappingOf,
} from "@aburi/core"
import {
  ASSIGNED_MEMBER_DERIVED_BY,
  CALL_ARGUMENT_FUNCTION_DERIVED_BY,
  EXPORT_DEFAULT_DERIVED_BY,
  type ExtractionContext,
  type FrameworkClassifyContext,
  OBJECT_METHOD_DERIVED_BY,
  type OpaqueAstNode,
  type RouteDeclaration,
  type SymbolCandidate,
  type SymbolClassification,
  type SymbolKind,
} from "@aburi/types"
import {
  type AppRouterFile,
  type MiddlewareFile,
  recognizeAppRouterFile,
  recognizeMiddlewareFile,
  routedPathOf,
} from "./app-router"
import { detectModuleDirective, type ModuleDirective } from "./directives"
import { frameworkNextManifest, NEXT_DERIVED_BY_PREFIX } from "./manifest"
import {
  type PagesRouterFile,
  type PagesRouterRole,
  pagesRoutedPathOf,
  recognizePagesRouterFile,
} from "./pages-router"
import { nextProjectDirectory } from "./project"

export type NextHttpVerb = "GET" | "POST" | "PUT" | "DELETE" | "PATCH" | "OPTIONS" | "HEAD"

export const NEXT_ROUTE_HTTP_VERBS: ReadonlySet<NextHttpVerb> = new Set<NextHttpVerb>([
  "GET",
  "POST",
  "PUT",
  "DELETE",
  "PATCH",
  "OPTIONS",
  "HEAD",
])

export function isNextHttpVerb(name: string): name is NextHttpVerb {
  return (NEXT_ROUTE_HTTP_VERBS as ReadonlySet<string>).has(name)
}

export function classifyNextSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const classification = classifyExport(symbol, ctx)
  if (classification === null) return null
  const { names, calls } = wrappingOfExport(symbol)
  return {
    ...classification,
    ...(names.length > 0 ? { middleware: names } : {}),
    ...(calls.length > 0 ? { calls } : {}),
  }
}

const NO_WRAPPING: Wrapping = { names: [], calls: [] }

/** The calls the function Next.js runs goes through first, as `POST = withAuth(async () => {})` does. */
function wrappingOfExport(symbol: SymbolCandidate<OpaqueAstNode>): Wrapping {
  const statement = asSyntaxNode(symbol.fullNode)
  const value = statement === null ? null : declaratorValue(statement, symbol.name)
  return value === null ? NO_WRAPPING : wrappingOf(value)
}

function classifyExport(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const project = nextProjectDirectory(
    ctx.component?.root ?? ".",
    ctx.nearestPackage === null ? null : packageDirectory(ctx.nearestPackage),
  )
  const file = recognizeAppRouterFile(symbol.source.file, project)
  if (file !== null) {
    if (file.role === "route")
      return classifyRouteSymbol(symbol, ctx, routedPathOf(symbol.source.file, project))
    return classifyComponentSymbol(symbol, file, ctx)
  }
  const pages = recognizePagesRouterFile(symbol.source.file, project)
  if (pages !== null && buildsOnNext(ctx)) {
    return classifyPagesRouterSymbol(symbol, pages, pagesRoutedPathOf(symbol.source.file, project))
  }
  const middleware = recognizeMiddlewareFile(symbol.source.file, project)
  if (middleware !== null && buildsOnNext(ctx)) return classifyMiddlewareSymbol(symbol, middleware)
  return classifyServerAction(symbol, ctx)
}

// `middleware.ts`, `proxy.ts` and a `pages/` directory are common outside Next.js, so the name alone
// is no evidence.
function buildsOnNext(ctx: FrameworkClassifyContext): boolean {
  const { name, provides } = frameworkNextManifest
  const recorded = recordedFrameworks(ctx.component, ctx.nearestPackage)
  if (recorded.some((framework) => framework === name || provides.frameworks.includes(framework))) {
    return true
  }
  return ctx.imports.some(({ source }) => source === "next" || source.startsWith("next/"))
}

/** A handler the language plugin cannot see to be a function (a destructuring, a call's result) is a `const`; Next calls it all the same. */
const ROUTE_HANDLER_KINDS: ReadonlySet<SymbolKind> = new Set<SymbolKind>(["function", "const"])

function classifyRouteSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: ExtractionContext,
  path: string | null,
): SymbolClassification | null {
  if (!ROUTE_HANDLER_KINDS.has(symbol.kind)) return null
  const verbs = exportNames(symbol).filter(isNextHttpVerb)
  if (verbs.length === 0) return null
  return withDirective(
    {
      extKind: "framework:next:route",
      derivedBy: verbs.map((verb) => `${NEXT_DERIVED_BY_PREFIX}:route:${verb}`).join(";"),
      ...(path === null ? {} : { routes: routesOf(verbs, path) }),
    },
    ctx,
  )
}

// A route handler is served where its file's path puts it, from the root of the app.
function routesOf(verbs: readonly string[], path: string): RouteDeclaration[] {
  return [
    { kind: "scope", protocol: "http", root: true },
    ...verbs.map(
      (method): RouteDeclaration => ({ kind: "endpoint", protocol: "http", method, path }),
    ),
  ]
}

function classifyComponentSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  file: AppRouterFile,
  ctx: ExtractionContext,
): SymbolClassification | null {
  if (!isComponentValue(symbol)) return null
  if (!symbol.derivedBy.includes(EXPORT_DEFAULT_DERIVED_BY)) return null
  return withDirective(
    {
      extKind: `framework:next:${file.role}`,
      derivedBy: `${NEXT_DERIVED_BY_PREFIX}:${file.role}`,
    },
    ctx,
  )
}

function classifyMiddlewareSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  file: MiddlewareFile,
): SymbolClassification | null {
  if (!ROUTE_HANDLER_KINDS.has(symbol.kind)) return null
  const names = exportNames(symbol)
  if (!names.includes(file.export) && !names.includes(DEFAULT_EXPORT_NAME)) return null
  return {
    extKind: "framework:next:middleware",
    derivedBy: `${NEXT_DERIVED_BY_PREFIX}:${file.export}`,
  }
}

/** Every classification of a file under `pages/` says so, as the extKinds it shares with `app/` cannot. */
const PAGES_ROUTER_DERIVED_BY = `${NEXT_DERIVED_BY_PREFIX}:pages-router`

/** Next.js renders whatever a file under `pages/` exports as default, a call's result included. */
const PAGES_DEFAULT_EXPORT_KINDS: ReadonlySet<SymbolKind> = new Set<SymbolKind>([
  "function",
  "const",
  "class",
])

function classifyPagesRouterSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  file: PagesRouterFile,
  path: string | null,
): SymbolClassification | null {
  const names = exportNames(symbol)
  const pagesRouter = (
    role: PagesRouterRole | "config",
    routes?: RouteDeclaration[],
  ): SymbolClassification => ({
    extKind: `framework:next:${role}`,
    derivedBy: `${NEXT_DERIVED_BY_PREFIX}:${role};${PAGES_ROUTER_DERIVED_BY}`,
    ...(routes === undefined ? {} : { routes }),
  })
  if (symbol.kind === "const" && names.includes("config")) {
    return file.role === "page" || file.role === "api-route" ? pagesRouter("config") : null
  }
  if (file.role === "api-route") {
    if (!ROUTE_HANDLER_KINDS.has(symbol.kind) || !names.includes(DEFAULT_EXPORT_NAME)) return null
    return pagesRouter("api-route", path === null ? undefined : routesOf(["*"], path))
  }
  const data = dataFunctionsOf(symbol, names, file)
  if (data.length > 0) {
    return {
      extKind: "framework:next:data",
      derivedBy: [
        ...data.map((name) => `${NEXT_DERIVED_BY_PREFIX}:data:${name}`),
        PAGES_ROUTER_DERIVED_BY,
      ].join(";"),
    }
  }
  if (!symbol.derivedBy.includes(EXPORT_DEFAULT_DERIVED_BY)) return null
  return PAGES_DEFAULT_EXPORT_KINDS.has(symbol.kind) ? pagesRouter(file.role) : null
}

/** The exports Next.js calls on the server to give a page its props, by the name they export. */
type ExportedDataFunction = "getServerSideProps" | "getStaticProps" | "getStaticPaths"

const EXPORTED_DATA_FUNCTIONS: ReadonlySet<ExportedDataFunction> = new Set<ExportedDataFunction>([
  "getServerSideProps",
  "getStaticProps",
  "getStaticPaths",
])

function dataFunctionsOf(
  symbol: SymbolCandidate<OpaqueAstNode>,
  names: readonly string[],
  file: PagesRouterFile,
): (ExportedDataFunction | "getInitialProps")[] {
  if (symbol.kind === "method") return isInitialProps(symbol) ? ["getInitialProps"] : []
  // Next.js calls getServerSideProps, getStaticProps and getStaticPaths on a page alone; _app,
  // _document and _error load data only through getInitialProps.
  if (!ROUTE_HANDLER_KINDS.has(symbol.kind) || !file.routed) return []
  return names.filter(isExportedDataFunction)
}

/**
 * A class component's `static async getInitialProps()`, or a function component's
 * `Page.getInitialProps = …`, which an object literal's member of that name is not.
 */
function isInitialProps({ name, derivedBy }: SymbolCandidate<OpaqueAstNode>): boolean {
  if (name.endsWith("::getInitialProps")) return true
  return (
    name.endsWith(".getInitialProps") &&
    derivedBy.includes(ASSIGNED_MEMBER_DERIVED_BY) &&
    !derivedBy.includes(OBJECT_METHOD_DERIVED_BY)
  )
}

function isExportedDataFunction(name: string): name is ExportedDataFunction {
  return (EXPORTED_DATA_FUNCTIONS as ReadonlySet<string>).has(name)
}

/** Every export of a `"use server"` module is callable from the client, wherever the module is. */
function classifyServerAction(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: ExtractionContext,
): SymbolClassification | null {
  if (!isServerFunction(symbol) || exportNames(symbol).length === 0) return null
  if (detectModuleDirective(ctx.file.content) !== "server") return null
  return {
    extKind: "framework:next:server-action",
    derivedBy: `${NEXT_DERIVED_BY_PREFIX}:server-action`,
  }
}

/** Next.js refuses a `"use server"` module's export that is not an async function at build time. */
function isServerFunction(symbol: SymbolCandidate<OpaqueAstNode>): boolean {
  if (symbol.kind === "function") return symbol.signature?.async === true
  return symbol.kind === "const" && symbol.derivedBy.includes(CALL_ARGUMENT_FUNCTION_DERIVED_BY)
}

/** `withAuth(function Page() {…})` is a `const` the language plugin cannot see to be a function; the function it is handed is the evidence. */
function isComponentValue(symbol: SymbolCandidate<OpaqueAstNode>): boolean {
  if (symbol.kind === "function") return true
  return symbol.kind === "const" && symbol.derivedBy.includes(CALL_ARGUMENT_FUNCTION_DERIVED_BY)
}

function withDirective(base: SymbolClassification, ctx: ExtractionContext): SymbolClassification {
  const directive = detectModuleDirective(ctx.file.content)
  if (directive === null) return base
  return {
    ...base,
    derivedBy: `${base.derivedBy};${NEXT_DERIVED_BY_PREFIX}:${directiveTag(directive)}`,
  }
}

type DirectiveTag = "client-component" | "server-action"

function directiveTag(directive: ModuleDirective): DirectiveTag {
  return directive === "client" ? "client-component" : "server-action"
}
