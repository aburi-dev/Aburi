import { DEFAULT_EXPORT_NAME, exportNames, recordedFrameworks } from "@aburi/core"
import type {
  FrameworkClassifyContext,
  OpaqueAstNode,
  RouteDeclaration,
  SymbolCandidate,
  SymbolClassification,
  SymbolKind,
} from "@aburi/types"
import {
  type NitroFile,
  type NitroLayout,
  type NitroRoute,
  projectDirectory,
  recognizeNitroFile,
} from "./files"
import { type HandlerReading, readHandler } from "./handler"
import { NITRO_DERIVED_BY_PREFIX, type NitroExtKind } from "./manifest"

/** A handler the language plugin cannot see to be a function (a definer's result) is a `const`; Nitro calls it all the same. */
const HANDLER_KINDS: ReadonlySet<SymbolKind> = new Set<SymbolKind>(["function", "const"])

/** What a file that imports one of these is written against, wherever the package records none. */
const NITRO_MODULES: readonly string[] = ["h3", "nitro", "nitropack"]

export function classifyNitroSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  if (!HANDLER_KINDS.has(symbol.kind)) return null
  if (!exportNames(symbol).includes(DEFAULT_EXPORT_NAME)) return null
  const recorded = recordedFrameworks(ctx.component, ctx.nearestPackage)
  const layout: NitroLayout = recorded.includes("nuxt") ? "nuxt" : "nitro"
  const file = recognizeNitroFile(symbol.source.file, projectDirectory(ctx), layout)
  if (file === null) return null
  const handler = readHandler(symbol, layout)
  const recordsNitro = recorded.includes("nuxt") || recorded.includes("nitro")
  // `api/`, `routes/` and `middleware/` are common names elsewhere, so the path alone is no evidence.
  if (!recordsNitro && !handler.defined && !importsNitro(ctx)) return null
  return classified(file, handler)
}

function importsNitro(ctx: FrameworkClassifyContext): boolean {
  return ctx.imports.some(({ source }) =>
    NITRO_MODULES.some((module) => source === module || source.startsWith(`${module}/`)),
  )
}

function classified(file: NitroFile, handler: HandlerReading): SymbolClassification {
  const role = file.kind === "route" ? "route" : "middleware"
  const routes = file.kind === "route" ? servedRoutes(file) : []
  return {
    extKind: `${NITRO_DERIVED_BY_PREFIX}:${role}` satisfies NitroExtKind,
    derivedBy: entries(file).join(";"),
    ...(routes.length > 0 ? { routes } : {}),
    ...(handler.middleware.length > 0 ? { middleware: handler.middleware } : {}),
    ...(handler.calls.length > 0 ? { calls: handler.calls } : {}),
  }
}

/** What a request reaches in production, where neither a `.dev` nor a `.prerender` handler is built. */
function servedRoutes({ declared, method, websocket, env }: NitroRoute): RouteDeclaration[] {
  if (declared === null || websocket || (env !== null && env !== "prod")) return []
  return [
    { kind: "scope", protocol: "http", root: true },
    method === null
      ? { kind: "endpoint", protocol: "http", method: "*", path: declared, fallback: true }
      : { kind: "endpoint", protocol: "http", method, path: declared },
  ]
}

function entries(file: NitroFile): string[] {
  if (file.kind === "middleware") return [`${NITRO_DERIVED_BY_PREFIX}:middleware`]
  return [
    file.method === null
      ? `${NITRO_DERIVED_BY_PREFIX}:route`
      : `${NITRO_DERIVED_BY_PREFIX}:route:${file.method}`,
    ...(file.websocket ? [`${NITRO_DERIVED_BY_PREFIX}:websocket`] : []),
    ...(file.env === null ? [] : [`${NITRO_DERIVED_BY_PREFIX}:env:${file.env}`]),
    `route-path:${file.path}`,
  ]
}
