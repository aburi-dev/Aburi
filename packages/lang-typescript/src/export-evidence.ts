import { exportNames, readStaticString, unwrapValue } from "@aburi/core"
import { oncePerNode } from "@aburi/tree-sitter-support"
import {
  ASSIGNED_MEMBER_DERIVED_BY,
  EXPORT_ASSIGNMENT_DERIVED_BY,
  EXPORT_DEFAULT_DERIVED_BY,
  EXPORT_KEYWORD_DERIVED_BY,
  type SymbolCandidate,
  type SymbolKind,
  type Visibility,
} from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { namesAssignedToExports } from "./assigned-exports"
import {
  findChild,
  firstNonCommentChild,
  hasChildOfType,
  isExportAssignment,
  statementParent,
} from "./ast-helpers"
import { hasPrivateName } from "./class-members"
import { tokenOfExportNamed } from "./commonjs-exports"

export function exportEvidence(node: Node): string[] {
  return statementExportEvidence(statementParent(node))
}

// Takes the statement: a wrapped default export's value has the wrapper, not the statement, for a
// parent.
export function statementExportEvidence(statement: Node | null): string[] {
  if (statement?.type !== "export_statement") return []
  if (isExportAssignment(statement)) return [EXPORT_ASSIGNMENT_DERIVED_BY]
  return [
    isDefaultExportStatement(statement) ? EXPORT_DEFAULT_DERIVED_BY : EXPORT_KEYWORD_DERIVED_BY,
  ]
}

export function topLevelVisibility(node: Node): Visibility {
  return exportVisibility(exportEvidence(node))
}

export function exportVisibility(evidence: readonly string[]): Visibility {
  return evidence.length > 0 ? "public" : "internal"
}

export function memberVisibility(member: Node): Visibility {
  return hasPrivateName(member) ? "private" : accessibilityOf(member)
}

function accessibilityOf(node: Node): Visibility {
  const modifier = findChild(node, "accessibility_modifier")
  if (modifier === null) return "public"
  switch (modifier.text) {
    case "private":
      return "private"
    case "protected":
      return "protected"
    default:
      return "public"
  }
}

export function isDefaultExport(node: Node): boolean {
  return isDefaultExportStatement(statementParent(node))
}

/** The `default` an `export_statement` is written with is an anonymous token, hence the child scan. */
export function isDefaultExportStatement(statement: Node | null): boolean {
  return statement?.type === "export_statement" && hasChildOfType(statement, "default")
}

export function promoteDetachedExports(
  root: Node,
  candidates: SymbolCandidate<Node>[],
): SymbolCandidate<Node>[] {
  const declared = new Set(candidates.map(({ name }) => name))
  const assigned = new Map(
    [...namesAssignedToExports(root)].filter(([, name]) => declared.has(name)),
  )
  const exported = detachedExportsByLocalName(root)
  for (const [token, name] of assigned) {
    exported.record(name, ASSIGNED_MEMBER_DERIVED_BY, false)
    exported.record(name, token, false)
  }
  return candidates.map((candidate): SymbolCandidate<Node> => {
    if (candidate.kind === "call") return candidate
    // `const app = module.exports = create` exports `create`, and `app` is another name of it.
    const own = candidate.derivedBy.filter(
      (token) => (assigned.get(token) ?? candidate.name) === candidate.name,
    )
    const added = exported
      .of(candidate.name)
      .filter((name) => !name.typeOnly || TYPE_ONLY_KINDS.has(candidate.kind))
      .map((name) => name.token)
      .filter((token) => !own.includes(token))
    if (added.length > 0) {
      return { ...candidate, visibility: "public", derivedBy: [...own, ...added] }
    }
    if (own.length === candidate.derivedBy.length) return candidate
    const isExported = exportNames({ name: candidate.name, derivedBy: own }).length > 0
    return { ...candidate, visibility: isExported ? "public" : "internal", derivedBy: own }
  })
}

/** The names of a module that an export written apart from their declaration gives an importer. */
export const namesExportedApart: (root: Node) => ReadonlySet<string> = oncePerNode(
  (root) =>
    new Set([
      ...detachedExportsByLocalName(root).locals(),
      ...namesAssignedToExports(root).values(),
    ]),
)

// A type-only export is erased: it exports a declaration that is only a type, and no value.
const TYPE_ONLY_KINDS: ReadonlySet<SymbolKind> = new Set<SymbolKind>(["interface", "type"])

interface ExportedName {
  readonly token: string
  readonly typeOnly: boolean
}

class ExportedNames {
  readonly #byLocal = new Map<string, ExportedName[]>()

  locals(): Iterable<string> {
    return this.#byLocal.keys()
  }

  of(local: string): readonly ExportedName[] {
    return this.#byLocal.get(local) ?? []
  }

  record(local: string, token: string, typeOnly: boolean): void {
    const names = this.#byLocal.get(local) ?? []
    this.#byLocal.set(local, names)
    const index = names.findIndex((name) => name.token === token)
    if (index < 0) names.push({ token, typeOnly })
    else if (!typeOnly) names[index] = { token, typeOnly }
  }
}

function detachedExportsByLocalName(root: Node): ExportedNames {
  const exported = new ExportedNames()
  for (const stmt of root.namedChildren) {
    if (stmt === null || stmt.type !== "export_statement") continue
    // A re-export binds nothing here, so a declaration sharing one of its names is not what it exports.
    if (stmt.childForFieldName("source") !== null) continue
    const clause = findChild(stmt, "export_clause")
    if (clause !== null) {
      const typeOnlyClause = hasChildOfType(stmt, "type")
      for (const specifier of clause.namedChildren) {
        if (specifier === null || specifier.type !== "export_specifier") continue
        const local = specifier.childForFieldName("name")
        if (local === null || local.type !== "identifier") continue
        const as = moduleExportName(specifier.childForFieldName("alias") ?? local)
        const typeOnly = typeOnlyClause || hasChildOfType(specifier, "type")
        if (as !== null) exported.record(local.text, tokenOfExportNamed(as), typeOnly)
      }
      continue
    }
    const local = detachedExportLocal(stmt)
    if (local === null) continue
    exported.record(
      local,
      isExportAssignment(stmt) ? EXPORT_ASSIGNMENT_DERIVED_BY : EXPORT_DEFAULT_DERIVED_BY,
      false,
    )
  }
  return exported
}

/** The local `export default h` or `export = h` names, read through the wrappers it is written behind. */
export function detachedExportLocal(statement: Node): string | null {
  const value = exportedValue(statement)
  const inner = value === null ? null : unwrapValue(value)
  return inner?.type === "identifier" ? inner.text : null
}

// The grammar gives `export default`'s value a field and `export =`'s none.
function exportedValue(statement: Node): Node | null {
  if (isDefaultExportStatement(statement)) return statement.childForFieldName("value")
  return isExportAssignment(statement) ? firstNonCommentChild(statement) : null
}

/** The name a specifier gives an export, written as an identifier or as a string. */
export function moduleExportName(node: Node): string | null {
  return node.type === "identifier" ? node.text : readStaticString(node)
}
