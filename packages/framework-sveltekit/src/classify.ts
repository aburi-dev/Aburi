import {
  asSyntaxNode,
  declaratorValue,
  exportNames,
  referenceCalls,
  type SyntaxNode,
  wrapperNames,
} from "@aburi/core"
import type {
  FrameworkCall,
  FrameworkClassifyContext,
  OpaqueAstNode,
  RouteDeclaration,
  SymbolCandidate,
  SymbolClassification,
  SymbolKind,
} from "@aburi/types"
import { actionMemberName, actionsMiddleware, readActionsObject } from "./actions"
import { projectDirectory, recognizeSvelteKitFile, type SvelteKitFile, servedPaths } from "./files"
import { sequencedHandles } from "./hooks"
import { SVELTEKIT_DERIVED_BY_PREFIX, type SvelteKitExtKind } from "./manifest"
import { hooksExportRole, routeExportRole, type SvelteKitRole, VALUE_ROLES } from "./roles"

/** A function the language plugin cannot see to be one (a wrapper's result) is a `const`; SvelteKit calls it all the same. */
const CALLED_KINDS: ReadonlySet<SymbolKind> = new Set<SymbolKind>(["function", "const"])

const VALUE_KINDS: ReadonlySet<SymbolKind> = new Set<SymbolKind>(["const", "variable"])

export function classifySvelteKitSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const file = recognizeSvelteKitFile(symbol.source.file, projectDirectory(ctx))
  if (file === null) return null
  if (symbol.kind === "method") return classifyAction(symbol, file, ctx)
  const exported = exportNames(symbol).flatMap((name) => {
    const role = roleOf(file, name)
    return role === null || !takes(role, symbol.kind) ? [] : [{ name, role }]
  })
  const [first] = exported
  if (first === undefined) return null
  const { role } = first
  const extra = role === "actions" ? readActionsObject(symbol) : null
  const sequence = role === "handle" ? sequencedHandles(symbol, ctx) : null
  const value = VALUE_ROLES.has(role) ? null : initializerOf(symbol)
  const calls: readonly FrameworkCall[] = [
    ...(extra?.calls ?? sequence?.calls ?? []),
    // The function an export is initialised with by name (`export const DELETE = wipe`), which
    // SvelteKit then calls; a function or a call written in place adds none.
    ...(value === null ? [] : referenceCalls([value])),
  ]
  const middleware =
    extra !== null
      ? actionsMiddleware(extra)
      : (sequence?.names ?? (value === null ? [] : wrapperNames(value)))
  const names = exported.filter((entry) => entry.role === role).map(({ name }) => name)
  const routes =
    role === "endpoint"
      ? servedRoutes(servedPaths(symbol.source.file, projectDirectory(ctx)), names)
      : []
  return {
    extKind: `${SVELTEKIT_DERIVED_BY_PREFIX}:${role}` satisfies SvelteKitExtKind,
    derivedBy: [
      ...roleEntries(role, names),
      ...(extra?.names ?? []).map(
        (name) => `${SVELTEKIT_DERIVED_BY_PREFIX}:action:${escapedEntry(name)}`,
      ),
      ...pathEntries(file),
    ].join(";"),
    ...(routes.length > 0 ? { routes } : {}),
    ...(middleware.length > 0 ? { middleware } : {}),
    ...(calls.length > 0 ? { calls } : {}),
  }
}

function classifyAction(
  symbol: SymbolCandidate<OpaqueAstNode>,
  file: SvelteKitFile,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  if (file.kind !== "route" || file.module !== "page-server") return null
  const action = actionMemberName(symbol, ctx)
  if (action === null) return null
  return {
    extKind: `${SVELTEKIT_DERIVED_BY_PREFIX}:action` satisfies SvelteKitExtKind,
    derivedBy: [
      `${SVELTEKIT_DERIVED_BY_PREFIX}:action:${escapedEntry(action)}`,
      ...pathEntries(file),
    ].join(";"),
  }
}

function roleOf(file: SvelteKitFile, name: string): SvelteKitRole | null {
  return file.kind === "route"
    ? routeExportRole(file.module, name)
    : hooksExportRole(file.module, name)
}

function takes(role: SvelteKitRole, kind: SymbolKind): boolean {
  return (VALUE_ROLES.has(role) ? VALUE_KINDS : CALLED_KINDS).has(kind)
}

/** An endpoint and a page option are named by the export, which the role alone does not say. */
function roleEntries(role: SvelteKitRole, names: readonly string[]): string[] {
  const own = `${SVELTEKIT_DERIVED_BY_PREFIX}:${role}`
  if (role !== "endpoint" && role !== "page-option") return [own]
  return names.map((name) => `${own}:${name}`)
}

/** Each request method the exports answer, at each path; `fallback` answers what no other does. */
function servedRoutes(paths: readonly string[], names: readonly string[]): RouteDeclaration[] {
  if (paths.length === 0) return []
  return [
    { kind: "scope", protocol: "http", root: true },
    ...paths.flatMap((path) =>
      names.map(
        (name): RouteDeclaration =>
          name === "fallback"
            ? { kind: "endpoint", protocol: "http", method: "*", path, fallback: true }
            : { kind: "endpoint", protocol: "http", method: name, path },
      ),
    ),
  ]
}

function pathEntries(file: SvelteKitFile): string[] {
  return file.kind === "route" ? [`route-path:${escapedEntry(file.path)}`] : []
}

/** `derivedBy` separates its entries with `;`, so one in a path or an action name is written as a URL writes it. */
function escapedEntry(text: string): string {
  return text.replaceAll(";", "%3B")
}

function initializerOf(symbol: SymbolCandidate<OpaqueAstNode>): SyntaxNode | null {
  const statement = asSyntaxNode(symbol.fullNode)
  return statement === null ? null : declaratorValue(statement, symbol.name)
}
