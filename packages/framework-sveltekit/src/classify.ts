import { asSyntaxNode, declaratorValue, exportNames, referenceCalls } from "@aburi/core"
import type {
  FrameworkCall,
  FrameworkClassifyContext,
  OpaqueAstNode,
  SymbolCandidate,
  SymbolClassification,
  SymbolKind,
} from "@aburi/types"
import { actionMemberName, readActionsObject } from "./actions"
import { projectDirectory, recognizeSvelteKitFile, type SvelteKitFile } from "./files"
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
  const calls: readonly FrameworkCall[] = [
    ...(extra?.calls ?? sequence?.calls ?? []),
    ...(VALUE_ROLES.has(role) ? [] : handedFunction(symbol)),
  ]
  return {
    extKind: `${SVELTEKIT_DERIVED_BY_PREFIX}:${role}` satisfies SvelteKitExtKind,
    derivedBy: [
      ...roleEntries(
        role,
        exported.filter((entry) => entry.role === role).map(({ name }) => name),
      ),
      ...(extra?.names ?? []).map(
        (name) => `${SVELTEKIT_DERIVED_BY_PREFIX}:action:${escapedEntry(name)}`,
      ),
      ...pathEntries(file),
    ].join(";"),
    ...(sequence !== null && sequence.names.length > 0 ? { middleware: sequence.names } : {}),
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

function pathEntries(file: SvelteKitFile): string[] {
  return file.kind === "route" ? [`route-path:${escapedEntry(file.path)}`] : []
}

/** `derivedBy` separates its entries with `;`, so one in a path or an action name is written as a URL writes it. */
function escapedEntry(text: string): string {
  return text.replaceAll(";", "%3B")
}

/**
 * The function an export SvelteKit calls is initialised with by name (`export const DELETE = wipe`),
 * which SvelteKit then calls; a function or a call written in place adds none.
 */
function handedFunction(symbol: SymbolCandidate<OpaqueAstNode>): FrameworkCall[] {
  const statement = asSyntaxNode(symbol.fullNode)
  const value = statement === null ? null : declaratorValue(statement, symbol.name)
  return value === null ? [] : referenceCalls([value])
}
