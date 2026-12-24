import {
  ASSIGNED_MEMBER_DERIVED_BY,
  EXPORT_ASSIGNMENT_DERIVED_BY,
  OBJECT_METHOD_DERIVED_BY,
  type SymbolKind,
  type Visibility,
} from "@aburi/types"
import type { Node } from "web-tree-sitter"
import {
  asClassValue,
  asFunctionValue,
  assignedValueOf,
  firstNonCommentChild,
  functionBodyOf,
  hasErrorChild,
  heldValueOf,
  objectLiteralOf,
} from "./ast-helpers"
import { exportsTargetOf, exportTokenOf } from "./commonjs-exports"
import { memberPathOf, readMemberPath } from "./member-path"
import { bindingOf } from "./name-binding"

/** The tokens of a value CommonJS exports: `module.exports = value`, `exports.name = value`. */
export function assignedExportEvidence(targets: readonly Node[]): string[] {
  const tokens = targets.flatMap((target) => exportTokenOf(target) ?? [])
  return tokens.length === 0 ? [] : [ASSIGNED_MEMBER_DERIVED_BY, ...new Set(tokens)]
}

/** A function or a class a statement at a file's top level assigns to a member. */
export interface MemberAssignment {
  readonly value: Node
  /** The names the Symbol's target spells, or null for `module.exports`, whose value names itself. */
  readonly path: readonly string[] | null
  /** The class the file declares whose static side the target writes. */
  readonly staticSideOf: string | null
  /** The kind of a function; a class is one whatever it is assigned to. */
  readonly kind: Extract<SymbolKind, "function" | "method">
  readonly visibility: Visibility
  readonly derivedBy: readonly string[]
}

export function memberAssignmentOf(statement: Node): MemberAssignment | null {
  if (statement.type !== "expression_statement" || statement.parent?.type !== "program") return null
  if (hasErrorChild(statement)) return null
  const expression = firstNonCommentChild(statement)
  if (expression === null) return null
  const { value, targets } = assignedValueOf(expression)
  // What a target runs on the way, `handlers[nameOf(x)] = …`, is the module's to run.
  if (targets.some((target) => readMemberPath(target) === null) || !isDeclared(value)) return null
  const members = targets.flatMap((target) => {
    const path = memberPathOf(target)
    return path === null ? [] : [{ target, path }]
  })
  const [named] = members
  if (named === undefined) return null
  const exported = assignedExportEvidence(targets)
  const evidence = exported.length === 0 ? [ASSIGNED_MEMBER_DERIVED_BY] : exported
  const reached = {
    value,
    kind: exported.length === 0 ? "method" : "function",
    visibility: members.every(({ target }) => exportsTargetOf(target)?.exported === false)
      ? "internal"
      : "public",
  } as const
  if (exported.includes(EXPORT_ASSIGNMENT_DERIVED_BY)) {
    return { ...reached, path: null, staticSideOf: null, derivedBy: evidence }
  }
  const { target, path } = named
  return {
    ...reached,
    path,
    staticSideOf: classWritten(target, path),
    derivedBy: writesObjectLiteral(target, path)
      ? [...evidence, OBJECT_METHOD_DERIVED_BY]
      : evidence,
  }
}

function isDeclared(value: Node): boolean {
  if (asClassValue(value) !== null) return true
  const fn = asFunctionValue(value)
  return fn !== null && (functionBodyOf(fn)?.text ?? "").length > 0
}

const CLASS_DECLARATIONS: ReadonlySet<string> = new Set([
  "abstract_class_declaration",
  "class_declaration",
])

// `Foo.prototype.run` and `Foo.config.load` are members of what `Foo` holds, not of `Foo`.
function classWritten(target: Node, path: readonly string[]): string | null {
  const [head] = path
  if (head === undefined || path.length !== 2) return null
  const isClass = (declaration: Node) => {
    const held = heldValueOf(declaration)
    return (
      CLASS_DECLARATIONS.has(declaration.type) || (held !== null && asClassValue(held) !== null)
    )
  }
  return declarationsOf(target, head).some(isClass) ? head : null
}

function writesObjectLiteral(target: Node, [head]: readonly string[]): boolean {
  if (head === undefined) return false
  return declarationsOf(target, head).some((declaration) => {
    const held = heldValueOf(declaration)
    return held !== null && objectLiteralOf(held) !== null
  })
}

function declarationsOf(use: Node, name: string): readonly Node[] {
  return bindingOf(use, name)?.declarations ?? []
}
