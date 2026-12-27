import { asSyntaxNode, lastQnameSegment, type Wrapping, wrappingOfDeclared } from "@aburi/core"
import type { OpaqueAstNode, RouteDeclaration, SymbolCandidate } from "@aburi/types"

/** `path` from the directory of `project` (`.` for the workspace's root); null for one outside it. */
export function pathWithin(project: string, path: string): string | null {
  if (project === ".") return path
  return path.startsWith(`${project}/`) ? path.slice(project.length + 1) : null
}

/**
 * The routes a module serves by exporting a handler under each method's name, at each of its paths.
 * The export named `rest` answers every method the module names no export for.
 */
export function exportedRoutes(
  paths: readonly string[],
  names: readonly string[],
  rest: string,
): RouteDeclaration[] {
  if (paths.length === 0 || names.length === 0) return []
  return [
    { kind: "scope", protocol: "http", root: true },
    ...paths.flatMap((path) =>
      names.map(
        (name): RouteDeclaration =>
          name === rest
            ? { kind: "endpoint", protocol: "http", method: "*", path, fallback: true }
            : { kind: "endpoint", protocol: "http", method: name, path },
      ),
    ),
  ]
}

/** `derivedBy` separates its entries with `;`, so one in a path or a name is written as a URL writes it. */
export function derivedByEntry(text: string): string {
  return text.replaceAll(";", "%3B")
}

/**
 * What an export the framework calls goes through first: the calls it is wrapped in, and the function
 * it is initialised with by name (`export const DELETE = wipe`) or one of those is handed by one.
 */
export function wrappingOfExport(symbol: SymbolCandidate<OpaqueAstNode>): Wrapping {
  const statement = asSyntaxNode(symbol.fullNode)
  return statement === null
    ? { names: [], calls: [] }
    : wrappingOfDeclared(statement, lastQnameSegment(symbol.name))
}
