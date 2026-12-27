import { asSyntaxNode, declaratorValue, referenceCalls } from "@aburi/core"
import type { FrameworkCall, OpaqueAstNode, RouteDeclaration, SymbolCandidate } from "@aburi/types"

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
 * The function an export the framework calls is initialised with by name (`export const DELETE = wipe`),
 * which the framework then calls; a function or a call written in place adds none.
 */
export function handedFunction(symbol: SymbolCandidate<OpaqueAstNode>): FrameworkCall[] {
  const statement = asSyntaxNode(symbol.fullNode)
  const value = statement === null ? null : declaratorValue(statement, symbol.name)
  return value === null ? [] : referenceCalls([value])
}
