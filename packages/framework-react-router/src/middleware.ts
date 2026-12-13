import {
  middlewareNames,
  referenceCalls,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import {
  COMPUTED_TARGET_SEGMENT,
  type FrameworkCall,
  type FrameworkClassifyContext,
} from "@aburi/types"
import { ROUTE_EXPORTS } from "./roles"
import { topLevelValue } from "./syntax"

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
 * What the module exports as `middleware` and `clientMiddleware`, from a top-level declaration the
 * `export` keyword or an export clause exports.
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
        if (role === "middleware") server = middlewareIn(value, local, program, new Set([local]))
        if (role === "client-middleware") {
          client = middlewareIn(value, local, program, new Set([local]))
        }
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

/**
 * The elements of the array `value` writes, the binding `holder`, followed through the module's
 * own bindings. An inline function is no name, so the data functions call `holder`, whose body
 * it is. What cannot be followed to an array is the whole of the middleware, marked as a spread.
 */
function middlewareIn(
  value: SyntaxNode,
  holder: string,
  program: SyntaxNode,
  following: ReadonlySet<string>,
): ModuleMiddleware {
  const written = unwrapValue(value)
  if (written.type === "identifier" && !following.has(written.text)) {
    const bound = topLevelValue(program, written.text)
    if (bound !== null) {
      return middlewareIn(bound, written.text, program, new Set([...following, written.text]))
    }
  }
  if (written.type !== "array") {
    const [name = COMPUTED_TARGET_SEGMENT] = middlewareNames([written])
    return { names: [`...${name}`], calls: referenceCalls([written]) }
  }
  const elements = writtenChildren(written)
  const calls: FrameworkCall[] = []
  let heldCalled = false
  for (const element of elements) {
    if (!isInlineFunction(element)) calls.push(...referenceCalls([element]))
    else if (!heldCalled) {
      calls.push({ target: holder, line: element.startPosition.row + 1 })
      heldCalled = true
    }
  }
  return { names: middlewareNames(elements), calls }
}

function isInlineFunction(node: SyntaxNode): boolean {
  const value = unwrapValue(node)
  return value.type === "arrow_function" || value.type === "function_expression"
}
