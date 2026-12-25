import { DEFAULT_EXPORT_NAME, pathWithinExports, unwrapValue } from "@aburi/core"
import {
  EXPORT_ASSIGNMENT_DERIVED_BY,
  EXPORT_CLAUSE_DERIVED_BY_PREFIX,
  EXPORT_DEFAULT_DERIVED_BY,
} from "@aburi/types"
import type { Node, Tree } from "web-tree-sitter"
import { type AssignedValue, assignedValueOf, firstNonCommentChild } from "./ast-helpers"
import { readMemberPath } from "./member-path"
import { bindingOf } from "./name-binding"

/** A target written through the `exports` or the `module` a CommonJS module is handed. */
export interface ExportsTarget {
  /** What the target reads off the object it writes to, empty for `module.exports` itself. */
  readonly path: readonly string[]
  /** Whether that object is what `require()` of the module gives. */
  readonly exported: boolean
}

export function exportsTargetOf(target: Node): ExportsTarget | null {
  return exportsTargetsIn(target.tree).get(target.id) ?? null
}

/** The token of the `export` that would give an importer what the target does. */
export function exportTokenOf(target: Node): string | null {
  const written = exportsTargetOf(target)
  if (written === null || !written.exported || written.path.length > 1) return null
  const [name] = written.path
  return name === undefined ? EXPORT_ASSIGNMENT_DERIVED_BY : tokenOfExportNamed(name)
}

export function tokenOfExportNamed(name: string): string {
  return name === DEFAULT_EXPORT_NAME
    ? EXPORT_DEFAULT_DERIVED_BY
    : `${EXPORT_CLAUSE_DERIVED_BY_PREFIX}${name}`
}

const targetsCache = new WeakMap<Tree, ReadonlyMap<number, ExportsTarget>>()

function exportsTargetsIn(tree: Tree): ReadonlyMap<number, ExportsTarget> {
  let targets = targetsCache.get(tree)
  if (targets === undefined) {
    targets = readExportsTargets(tree.rootNode)
    targetsCache.set(tree, targets)
  }
  return targets
}

/** An object identity: each value a statement assigns is another one. */
type Holder = object

// `exports` and `module.exports` start as one object, and assigning to either parts them: a member
// written to an object `module.exports` no longer holds at the end reaches no importer.
function readExportsTargets(program: Node): ReadonlyMap<number, ExportsTarget> {
  const initial: Holder = {}
  let held = initial
  let returned = initial
  const written: { id: number; path: readonly string[]; holder: Holder }[] = []
  for (const { value, targets } of topLevelAssignments(program)) {
    const reads = targets.map((target) => ({ id: target.id, read: exportsReadOf(target) }))
    for (const { id, read } of reads) {
      if (read === null || read.path.length === 0) continue
      written.push({ id, path: read.path, holder: read.via === "exports" ? held : returned })
    }
    const source = exportsReadOf(value)
    const holder =
      source === null || source.path.length > 0 ? {} : source.via === "exports" ? held : returned
    for (const { id, read } of reads) {
      if (read === null || read.path.length > 0) continue
      if (read.via === "exports") {
        held = holder
      } else {
        returned = holder
        written.push({ id, path: [], holder })
      }
    }
  }
  return new Map(
    written.map(({ id, path, holder }) => [id, { path, exported: holder === returned }]),
  )
}

/** What a statement at a module's top level assigns, or an initializer the `binding` it names. */
export interface TopLevelAssignment extends AssignedValue {
  readonly binding: string | null
}

export function* topLevelAssignments(program: Node): Generator<TopLevelAssignment> {
  for (const statement of program.namedChildren) {
    if (statement === null) continue
    const declaration =
      statement.type === "export_statement" ? statement.childForFieldName("declaration") : statement
    if (declaration?.type === "expression_statement") {
      const expression = firstNonCommentChild(declaration)
      if (expression !== null) yield { ...assignedValueOf(expression), binding: null }
    }
    if (declaration === null || !VARIABLE_DECLARATIONS.has(declaration.type)) continue
    for (const declarator of declaration.namedChildren) {
      const initializer = declarator?.childForFieldName("value")
      const name = declarator?.childForFieldName("name")
      const binding = name?.type === "identifier" ? name.text : null
      if (initializer != null) yield { ...assignedValueOf(initializer), binding }
    }
  }
}

const VARIABLE_DECLARATIONS: ReadonlySet<string> = new Set([
  "lexical_declaration",
  "variable_declaration",
])

// A name the file declares is not the one the module is handed.
function exportsReadOf(
  expression: Node,
): { via: "exports" | "module"; path: readonly string[] } | null {
  const inner = unwrapValue(expression)
  const read = readMemberPath(inner)
  if (read === null || read.head.type !== "identifier") return null
  const via = read.head.text
  if (via !== "exports" && via !== "module") return null
  const path = pathWithinExports([via, ...read.members])
  return path === null || bindingOf(inner, via) !== null ? null : { via, path }
}
