import {
  middlewareNames,
  referenceCalls,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import type { FrameworkCall, FrameworkClassifyContext } from "@aburi/types"
import { ROUTE_EXPORTS } from "./roles"

/** What a route module's middleware export runs ahead of its data functions. */
export interface ModuleMiddleware {
  readonly names: readonly string[]
  readonly calls: readonly FrameworkCall[]
}

export interface RouteMiddleware {
  readonly server: ModuleMiddleware
  readonly client: ModuleMiddleware
}

const NONE: ModuleMiddleware = { names: [], calls: [] }

const read = new WeakMap<FrameworkClassifyContext["imports"], RouteMiddleware>()

/** The middleware a route module exports, read once for the file. */
export function routeMiddlewareOf(
  program: SyntaxNode,
  ctx: FrameworkClassifyContext,
): RouteMiddleware {
  let middleware = read.get(ctx.imports)
  if (middleware === undefined) {
    middleware = readMiddleware(program)
    read.set(ctx.imports, middleware)
  }
  return middleware
}

/**
 * The elements of the arrays the module exports as `middleware` and `clientMiddleware`, from a
 * top-level declaration the `export` keyword or an export clause exports.
 */
function readMiddleware(program: SyntaxNode): RouteMiddleware {
  const exported = clauseExports(program)
  let server = NONE
  let client = NONE
  for (const statement of writtenChildren(program)) {
    const declaration =
      statement.type === "export_statement" ? statement.childForFieldName("declaration") : statement
    if (
      declaration?.type !== "lexical_declaration" &&
      declaration?.type !== "variable_declaration"
    ) {
      continue
    }
    for (const declarator of writtenChildren(declaration)) {
      const local = declarator.childForFieldName("name")?.text
      const value = declarator.childForFieldName("value")
      if (local === undefined || value === null) continue
      const names = statement === declaration ? (exported.get(local) ?? []) : [local]
      for (const name of names) {
        const role = ROUTE_EXPORTS.get(name)
        if (role === "middleware") server = middlewareIn(value)
        if (role === "client-middleware") client = middlewareIn(value)
      }
    }
  }
  return { server, client }
}

/** The names each top-level binding is exported under by an export clause with no source. */
function clauseExports(program: SyntaxNode): Map<string, string[]> {
  const exported = new Map<string, string[]>()
  for (const statement of writtenChildren(program)) {
    if (statement.type !== "export_statement" || statement.childForFieldName("source") !== null) {
      continue
    }
    const clause = writtenChildren(statement).find((child) => child.type === "export_clause")
    for (const specifier of clause === undefined ? [] : writtenChildren(clause)) {
      const local = specifier.childForFieldName("name")?.text
      if (local === undefined) continue
      const name = specifier.childForFieldName("alias")?.text ?? local
      exported.set(local, [...(exported.get(local) ?? []), name])
    }
  }
  return exported
}

function middlewareIn(value: SyntaxNode): ModuleMiddleware {
  const array = unwrapValue(value)
  if (array.type !== "array") return NONE
  const elements = writtenChildren(array)
  return { names: middlewareNames(elements), calls: referenceCalls(elements) }
}
