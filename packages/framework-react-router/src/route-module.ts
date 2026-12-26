import { recordedFrameworks, type SyntaxNode, syntaxTreeRoot } from "@aburi/core"
import type {
  CompanionFile,
  Confidence,
  FrameworkClassifyContext,
  FrameworkFileContext,
  SourceFile,
} from "@aburi/types"
import {
  appDirectoryOf,
  appRelative,
  isRootModule,
  routeConfigPaths,
  withoutExtension,
} from "./app-directory"
import { FILE_ROUTE_EXTENSIONS, fileRouteOf, folderRouteModules } from "./flat-routes"
import { DATA_EXPORTS } from "./roles"
import {
  type ConfigRoute,
  FILE_ROUTES_ONLY,
  type RouteTable,
  readRouteTable,
  UNREAD_TABLE,
} from "./route-config"
import { exportedNames } from "./syntax"

/** How a module is known to be a route module. */
export type RouteModuleEvidence =
  "root" | "route-config" | "file-routes" | "route-types" | "route-exports"

export interface RouteModule {
  readonly evidence: RouteModuleEvidence
  /** Each route the module is; empty where nothing read says which. */
  readonly routes: readonly ConfigRoute[]
  readonly confidence: Confidence
}

const ROOT: RouteModule = {
  evidence: "root",
  routes: [{ path: "/", index: false, pathless: false }],
  confidence: "high",
}

/**
 * The files the classification of the file at `ctx` reads: the route configs React Router looks
 * for, and beside a folder route's `index` module the `route` module that would win over it. None
 * for a file outside the app directory, for the root module, and for a route config itself.
 */
export function routeCompanionsFor(ctx: FrameworkFileContext): string[] {
  const app = appDirectoryOf(ctx)
  const relative = appRelative(ctx.file.path, app)
  if (relative === null || isRootModule(relative)) return []
  const configs = routeConfigPaths(app)
  return configs.includes(ctx.file.path) ? [] : [...configs, ...folderRouteModules(ctx.file.path)]
}

/** Whether the file at `ctx` is the route config, or one React Router would read were the others not there. */
export function isRouteConfig(ctx: FrameworkFileContext): boolean {
  return routeConfigPaths(appDirectoryOf(ctx)).includes(ctx.file.path)
}

const modules = new WeakMap<FrameworkClassifyContext["imports"], RouteModule | null>()

/** The route module the file at `ctx`, whose syntax tree is `program`, is; null for none. */
export function routeModuleOf(
  ctx: FrameworkClassifyContext,
  program: SyntaxNode,
): RouteModule | null {
  let module = modules.get(ctx.imports)
  if (module === undefined) {
    module = readRouteModule(ctx, program)
    modules.set(ctx.imports, module)
  }
  return module
}

function readRouteModule(ctx: FrameworkClassifyContext, program: SyntaxNode): RouteModule | null {
  const app = appDirectoryOf(ctx)
  const relative = appRelative(ctx.file.path, app)
  if (relative === null) return null
  if (isRootModule(relative)) return ROOT
  const configs = routeConfigPaths(app)
  if (configs.includes(ctx.file.path)) return null
  const table = tableOf(
    configs.map((path) => ctx.companions.get(path) ?? null),
    isRemixApp(ctx),
  )
  const named = table.modules.get(withoutExtension(relative, FILE_ROUTE_EXTENSIONS))
  if (named !== undefined) return { evidence: "route-config", routes: named, confidence: "high" }
  const withRouteModule = folderRouteModules(ctx.file.path).some(
    (path) => (ctx.companions.get(path) ?? null) !== null,
  )
  for (const directory of table.fileRoutes) {
    const route = fileRouteOf(relative, directory, withRouteModule)
    if (route === null) continue
    // Ignored files the config computes may hold this one, which would then be no route.
    const confidence = directory.ignored === null ? "medium" : "high"
    return { evidence: "file-routes", routes: [route], confidence }
  }
  if (importsOwnRouteTypes(ctx)) return { evidence: "route-types", routes: [], confidence: "high" }
  // A part of the config the plugin cannot read may name the module: a data function or middleware
  // export, which React Router reads off route modules alone, says it is one, though not where.
  if (!table.complete && [...exportedNames(program)].some((name) => DATA_EXPORTS.has(name))) {
    return { evidence: "route-exports", routes: [], confidence: "low" }
  }
  return null
}

/** Remix reads the file routes of `app/routes` where the app writes no route config. */
function isRemixApp(ctx: FrameworkClassifyContext): boolean {
  return (
    recordedFrameworks(ctx.component, ctx.nearestPackage).includes("remix") ||
    ctx.imports.some(({ source }) => source.startsWith("@remix-run/"))
  )
}

const tables = new WeakMap<SourceFile, RouteTable>()

/**
 * The first route config React Router would find, read. With none, Remix's file routes; React
 * Router requires one, so a config the scan does not read leaves every route unknown.
 */
function tableOf(companions: readonly (CompanionFile | null)[], remix: boolean): RouteTable {
  const config = companions.find((companion) => companion !== null)
  if (config === undefined || config === null) return remix ? FILE_ROUTES_ONLY : UNREAD_TABLE
  const memoized = tables.get(config.file)
  if (memoized !== undefined) return memoized
  const program = syntaxTreeRoot(config.tree)
  if (program === null) return UNREAD_TABLE
  const table = readRouteTable(program)
  tables.set(config.file, table)
  return table
}

/**
 * Whether the module imports the types React Router generates for it (`./+types/<module>`), which
 * it generates for route modules alone.
 */
function importsOwnRouteTypes(ctx: FrameworkClassifyContext): boolean {
  const file = ctx.file.path.slice(ctx.file.path.lastIndexOf("/") + 1)
  const name = withoutExtension(file, FILE_ROUTE_EXTENSIONS)
  return ctx.imports.some(({ source }) => source === `./+types/${name}`)
}
