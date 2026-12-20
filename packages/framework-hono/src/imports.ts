import { isRelativeSpecifier, packageName, splitAliasedImportName } from "@aburi/core"
import type { FrameworkClassifyContext, ImportEdge } from "@aburi/types"

/** What the file's imports bind of Hono, each name dotted through the namespace that holds it. */
export interface HonoImports {
  /** Whether the file imports `hono`, one of its entry points, or an `@hono/` package. */
  readonly any: boolean
  /** Whether the file imports Express or Fastify, whose apps register routes by Hono's method names. */
  readonly otherRouter: boolean
  /** The classes a `new` of which makes an app. */
  readonly appClasses: ReadonlySet<string>
  /** The functions a call of which defines a middleware handler. */
  readonly middlewareDefiners: ReadonlySet<string>
  /** The functions a call of which makes a factory, whose `createApp` and `createMiddleware` are Hono's. */
  readonly factoryMakers: ReadonlySet<string>
  /** The functions that make one handler of those they are handed, which Hono registers one by one. */
  readonly handlerComposers: ReadonlySet<string>
  /** Hono's type of a middleware handler. */
  readonly middlewareTypes: ReadonlySet<string>
  /** Bound by an import of a package other than Hono's, so what they hold is that package's. */
  readonly fromOtherPackages: ReadonlySet<string>
}

type Role = Exclude<keyof HonoImports, "any" | "otherRouter" | "fromOtherPackages">

const HONO = "hono"
const HONO_SCOPE = "@hono/"

const EXPORTS: ReadonlyMap<string, ReadonlyMap<string, Role>> = new Map([
  [
    HONO,
    new Map<string, Role>([
      ["Hono", "appClasses"],
      ["MiddlewareHandler", "middlewareTypes"],
    ]),
  ],
  // The presets differ from `hono` in the router they build an app with.
  ["hono/tiny", new Map<string, Role>([["Hono", "appClasses"]])],
  ["hono/quick", new Map<string, Role>([["Hono", "appClasses"]])],
  ["hono/types", new Map<string, Role>([["MiddlewareHandler", "middlewareTypes"]])],
  [
    "hono/factory",
    new Map<string, Role>([
      ["createMiddleware", "middlewareDefiners"],
      ["createFactory", "factoryMakers"],
    ]),
  ],
  [
    "hono/handler",
    new Map<string, Role>([
      ["defineMiddleware", "middlewareDefiners"],
      ["defineHandler", "handlerComposers"],
      ["composeHandlers", "handlerComposers"],
    ]),
  ],
  // A subclass of Hono's that adds `openapi()` to the methods it routes with.
  ["@hono/zod-openapi", new Map<string, Role>([["OpenAPIHono", "appClasses"]])],
])

// A type is named in an annotation, which a type-only import binds as well as any.
const TYPE_ROLES: ReadonlySet<Role> = new Set<Role>(["middlewareTypes"])

const OTHER_ROUTERS: ReadonlySet<string> = new Set(["express", "fastify", "fastify-plugin"])
const FASTIFY_SCOPE = "@fastify/"

const read = new WeakMap<readonly ImportEdge[], HonoImports>()

export function honoImportsOf(ctx: Pick<FrameworkClassifyContext, "imports">): HonoImports {
  const cached = read.get(ctx.imports)
  if (cached !== undefined) return cached
  const found = readImports(ctx.imports)
  read.set(ctx.imports, found)
  return found
}

export function isHonoSpecifier(source: string): boolean {
  return source === HONO || source.startsWith(`${HONO}/`) || source.startsWith(HONO_SCOPE)
}

function readImports(imports: readonly ImportEdge[]): HonoImports {
  const bound: Record<Role, Set<string>> = {
    appClasses: new Set(),
    middlewareDefiners: new Set(),
    factoryMakers: new Set(),
    handlerComposers: new Set(),
    middlewareTypes: new Set(),
  }
  const fromOtherPackages = new Set<string>()
  let otherRouter = false
  for (const edge of imports) {
    if (edge.dynamic) continue
    const named = namedPackage(edge.source)
    if (named !== null && !isHonoSpecifier(edge.source)) {
      for (const local of localsOf(edge)) fromOtherPackages.add(local)
      otherRouter ||= OTHER_ROUTERS.has(named) || named.startsWith(FASTIFY_SCOPE)
    }
    const exports = EXPORTS.get(edge.source)
    if (exports === undefined) continue
    const typeOnly = new Set(edge.typeOnlyLocals ?? [])
    const binds = (role: Role, local: string) => !typeOnly.has(local) || TYPE_ROLES.has(role)
    const namespace = edge.namespaceBinding
    if (namespace !== undefined) {
      for (const [exported, role] of exports) {
        if (binds(role, namespace)) bound[role].add(`${namespace}.${exported}`)
      }
    }
    if (edge.symbols === "*") continue
    for (const symbol of edge.symbols) {
      const { imported, local } = splitAliasedImportName(symbol)
      const role = exports.get(imported)
      if (role !== undefined && binds(role, local)) bound[role].add(local)
    }
  }
  return {
    any: imports.some((edge) => isHonoSpecifier(edge.source)),
    otherRouter,
    ...bound,
    fromOtherPackages,
  }
}

/** The package a specifier imports; `null` for a module of the importing package's own. */
function namedPackage(source: string): string | null {
  return isRelativeSpecifier(source) ? null : packageName(source)
}

function localsOf(edge: ImportEdge): string[] {
  const named =
    edge.symbols === "*" ? [] : edge.symbols.map((symbol) => splitAliasedImportName(symbol).local)
  return edge.namespaceBinding === undefined ? named : [...named, edge.namespaceBinding]
}
