import { syntaxTreeRoot } from "@aburi/core"
import type {
  CompanionFile,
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
import { FILE_ROUTE_EXTENSIONS, fileRouteOf } from "./flat-routes"
import {
  type ConfigRoute,
  FILE_ROUTES_ONLY,
  type RouteTable,
  readRouteTable,
  UNREAD_TABLE,
} from "./route-config"

/** How a module is known to be a route module. */
export type RouteModuleEvidence = "root" | "route-config" | "file-routes" | "route-types"

export interface RouteModule {
  readonly evidence: RouteModuleEvidence
  /** Each route the module is; empty where nothing read says which. */
  readonly routes: readonly ConfigRoute[]
}

const ROOT: RouteModule = {
  evidence: "root",
  routes: [{ path: "/", index: false, pathless: false }],
}

/**
 * The route config files the classification of the file at `ctx` reads: none for a file outside
 * the app directory, for the root module, and for a route config itself.
 */
export function routeConfigsFor(ctx: FrameworkFileContext): string[] {
  const app = appDirectoryOf(ctx)
  const relative = appRelative(ctx.file.path, app)
  if (relative === null || isRootModule(relative)) return []
  const configs = routeConfigPaths(app)
  return configs.includes(ctx.file.path) ? [] : configs
}

const modules = new WeakMap<FrameworkClassifyContext["imports"], RouteModule | null>()

/** The route module the file at `ctx` is, or null for a module that is none. */
export function routeModuleOf(ctx: FrameworkClassifyContext): RouteModule | null {
  let module = modules.get(ctx.imports)
  if (module === undefined) {
    module = readRouteModule(ctx)
    modules.set(ctx.imports, module)
  }
  return module
}

function readRouteModule(ctx: FrameworkClassifyContext): RouteModule | null {
  const app = appDirectoryOf(ctx)
  const relative = appRelative(ctx.file.path, app)
  if (relative === null) return null
  if (isRootModule(relative)) return ROOT
  const configs = routeConfigPaths(app)
  if (configs.includes(ctx.file.path)) return null
  const table = tableOf(configs.map((path) => ctx.companions.get(path) ?? null))
  const named = table.modules.get(withoutExtension(relative, FILE_ROUTE_EXTENSIONS))
  if (named !== undefined) return { evidence: "route-config", routes: named }
  for (const directory of table.fileRoutes) {
    const route = fileRouteOf(relative, directory)
    if (route !== null) return { evidence: "file-routes", routes: [route] }
  }
  return importsOwnRouteTypes(ctx) ? { evidence: "route-types", routes: [] } : null
}

const tables = new WeakMap<SourceFile, RouteTable>()

/** The first route config React Router would find, read; file routes alone where there is none. */
function tableOf(companions: readonly (CompanionFile | null)[]): RouteTable {
  const config = companions.find((companion) => companion !== null)
  if (config === undefined || config === null) return FILE_ROUTES_ONLY
  let table = tables.get(config.file)
  if (table === undefined) {
    const program = syntaxTreeRoot(config.tree)
    table = program === null ? UNREAD_TABLE : readRouteTable(program)
    tables.set(config.file, table)
  }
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
