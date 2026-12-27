import { isTestCode } from "@aburi/rust-support"
import {
  aheadOfRoutes,
  aheadUnder,
  asParserNode,
  joinAhead,
  roleClassification,
} from "@aburi/tree-sitter-support"
import type {
  FrameworkClassifyContext,
  OpaqueAstNode,
  RouteDeclaration,
  SymbolCandidate,
  SymbolClassification,
} from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { type Reach, reachOf } from "./axum"
import { AXUM_PREFIX, type AxumExtKind } from "./ext-kinds"
import { requestRoleOf } from "./handlers"
import { type Registration, readRouters } from "./routers"

/** Reads a function as axum does: what builds a router, or what a request runs through. */
export function classifyAxumSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  if (symbol.kind !== "function" && symbol.kind !== "method") return null
  const reach = reachOf(ctx)
  const definition = reach === null ? null : asParserNode(symbol.fullNode)
  if (reach === null || definition === null) return null
  const request = requestRoleOf(symbol, definition, reach)
  if (request === null) return registrarSymbol(definition, reach)
  return roleClassification({
    extKind: `${AXUM_PREFIX}:${request.role}` satisfies AxumExtKind,
    evidence: [request.evidence],
    confidence: "high",
    ahead: request.ahead,
  })
}

/** A function that builds routers: what is registered on them, within the scope it stands for. */
function registrarSymbol(definition: Node, reach: Reach): SymbolClassification | null {
  const { registered, isPlacedByCaller, evidence } = readRouters(definition, reach)
  if (registered.length === 0) return null
  const routes: RouteDeclaration[] = [
    { kind: "scope", protocol: "http", ...(isPlacedByCaller ? {} : { root: true }) },
    ...registered.flatMap(routesOf),
  ]
  return roleClassification({
    extKind: `${AXUM_PREFIX}:registrar` satisfies AxumExtKind,
    evidence,
    confidence: "high",
    ahead: joinAhead(
      registered.map((each) =>
        each.kind === "route"
          ? aheadOfRoutes(each.ahead, each.methods, each.path)
          : aheadUnder(each.ahead, each.path),
      ),
    ),
    // A unit test is written beside the routes it calls, and the application serves none of its own.
    ...(isTestCode(definition) ? {} : { routes }),
  })
}

function routesOf(each: Registration): RouteDeclaration[] {
  if (each.kind === "use") return []
  if (each.kind === "mount") {
    const { target: name, ...receiver } = each.to
    return [{ kind: "mount", protocol: "http", path: each.path, name, ...receiver }]
  }
  const { path } = each
  if (path === null) return []
  const { target: handler, ...receiver } = each.handler ?? {}
  return each.methods.map((method) => ({
    kind: "endpoint",
    protocol: "http",
    method,
    path,
    ...(handler === undefined ? {} : { handler, ...receiver }),
  }))
}
