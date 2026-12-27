import { exportNames } from "@aburi/core"
import { derivedByEntry, exportedRoutes, wrappingOfExport } from "@aburi/javascript-support"
import type {
  FrameworkClassifyContext,
  OpaqueAstNode,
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
  const wrapping = VALUE_ROLES.has(role) || sequence !== null ? null : wrappingOfExport(symbol)
  const calls = extra?.calls ?? sequence?.calls ?? wrapping?.calls ?? []
  const middleware =
    extra !== null ? actionsMiddleware(extra) : (sequence?.names ?? wrapping?.names ?? [])
  const names = exported.filter((entry) => entry.role === role).map(({ name }) => name)
  const routes =
    role === "endpoint"
      ? exportedRoutes(servedPaths(symbol.source.file, projectDirectory(ctx)), names, "fallback")
      : []
  return {
    extKind: `${SVELTEKIT_DERIVED_BY_PREFIX}:${role}` satisfies SvelteKitExtKind,
    derivedBy: [
      ...roleEntries(role, names),
      ...(extra?.names ?? []).map(
        (name) => `${SVELTEKIT_DERIVED_BY_PREFIX}:action:${derivedByEntry(name)}`,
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
      `${SVELTEKIT_DERIVED_BY_PREFIX}:action:${derivedByEntry(action)}`,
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

function pathEntries(file: SvelteKitFile): string[] {
  return file.kind === "route" ? [`route-path:${derivedByEntry(file.path)}`] : []
}
