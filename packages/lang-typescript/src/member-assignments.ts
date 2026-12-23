import { DEFAULT_EXPORT_NAME, isQnameSegment, unwrapValue } from "@aburi/core"
import {
  ASSIGNED_MEMBER_DERIVED_BY,
  EXPORT_ASSIGNMENT_DERIVED_BY,
  EXPORT_CLAUSE_DERIVED_BY_PREFIX,
  EXPORT_DEFAULT_DERIVED_BY,
} from "@aburi/types"
import type { Node } from "web-tree-sitter"
import {
  type AssignedValue,
  asClassValue,
  asFunctionValue,
  assignedValueOf,
  firstNonCommentChild,
  functionBodyOf,
  hasErrorChild,
} from "./ast-helpers"
import { subscriptSegment } from "./callee"
import { bindingOf } from "./name-binding"
import { classMemberQname, nestedQname } from "./qname"

/** The tokens of a value CommonJS exports: `module.exports = value`, `exports.name = value`. */
export function assignedExportEvidence(targets: readonly Node[]): string[] {
  const tokens = targets.flatMap((target) => exportTokenOf(target) ?? [])
  return tokens.length === 0 ? [] : [ASSIGNED_MEMBER_DERIVED_BY, ...new Set(tokens)]
}

/** A function or a class a statement at a file's top level assigns to a member. */
export interface MemberAssignment extends AssignedValue {
  /** The target the Symbol goes by: `module.exports` where it is one, else the outermost member. */
  readonly named: Node
  /** The names `named` spells, or null for `module.exports`, whose value names itself. */
  readonly path: readonly string[] | null
  readonly evidence: readonly string[]
}

export function memberAssignmentOf(statement: Node): MemberAssignment | null {
  if (statement.type !== "expression_statement" || statement.parent?.type !== "program") return null
  if (hasErrorChild(statement)) return null
  const expression = firstNonCommentChild(statement)
  if (expression === null) return null
  const { value, targets } = assignedValueOf(expression)
  // What a target runs on the way, `handlers[nameOf(x)] = …`, is the module's to run.
  if (targets.some((target) => readTarget(target) === null) || !isDeclared(value)) return null
  const whole = targets.find((target) => exportTokenOf(target) === EXPORT_ASSIGNMENT_DERIVED_BY)
  const named = whole ?? targets.find((target) => memberPathOf(target) !== null)
  if (named === undefined) return null
  const exported = assignedExportEvidence(targets)
  return {
    value,
    targets,
    named,
    path: whole === undefined ? memberPathOf(named) : null,
    evidence: exported.length === 0 ? [ASSIGNED_MEMBER_DERIVED_BY] : exported,
  }
}

/** The qualified name a member target spells, on the static side of a class the file declares. */
export function memberTargetQname(target: Node, path: readonly string[]): string {
  const [head, member, ...rest] = path
  if (head === undefined || member === undefined || rest.length > 0 || !namesClass(target, head)) {
    return nestedQname(path)
  }
  return classMemberQname([head], member, "static")
}

/** Whether the target is a member CommonJS exports by its name, `exports.name`. */
export function isExportsMember(target: Node): boolean {
  return exportTokenOf(target) !== null
}

function isDeclared(value: Node): boolean {
  if (asClassValue(value) !== null) return true
  const fn = asFunctionValue(value)
  return fn !== null && (functionBodyOf(fn)?.text ?? "").length > 0
}

// The module's own `module` and `exports`, which nothing in the file declares.
function exportTokenOf(target: Node): string | null {
  const path = memberPathOf(target)
  const [head] = path ?? []
  if (path === null || head === undefined || bindingOf(target, head) !== null) return null
  const exported =
    head === "exports"
      ? path.slice(1)
      : path[1] === "exports" && head === "module"
        ? path.slice(2)
        : null
  if (exported === null || exported.length > 1) return null
  const [name] = exported
  if (name === undefined) return EXPORT_ASSIGNMENT_DERIVED_BY
  return name === DEFAULT_EXPORT_NAME
    ? EXPORT_DEFAULT_DERIVED_BY
    : `${EXPORT_CLAUSE_DERIVED_BY_PREFIX}${name}`
}

/** The names `a.b["c"]` spells, or null for a target that is no member of a named receiver. */
function memberPathOf(target: Node): string[] | null {
  const read = readTarget(target)
  if (read?.head.type !== "identifier" || read.members.length === 0) return null
  return [read.head.text, ...read.members]
}

/** A name or `this`, and the members read off it, or null where reaching the target runs code. */
function readTarget(target: Node): { head: Node; members: string[] } | null {
  const members: string[] = []
  for (let node = unwrapValue(target); ; ) {
    if (node.type === "identifier" || node.type === "this") return { head: node, members }
    const segment = memberSegmentOf(node)
    const object = node.childForFieldName("object")
    if (segment === null || object === null) return null
    members.unshift(segment)
    node = unwrapValue(object)
  }
}

function memberSegmentOf(node: Node): string | null {
  if (node.type === "subscript_expression") return subscriptSegment(node)
  const property = node.type === "member_expression" ? node.childForFieldName("property") : null
  if (property?.type !== "property_identifier") return null
  return isQnameSegment(property.text) ? property.text : null
}

const CLASS_DECLARATIONS: ReadonlySet<string> = new Set([
  "abstract_class_declaration",
  "class_declaration",
])

function namesClass(use: Node, name: string): boolean {
  return (bindingOf(use, name)?.declarations ?? []).some((declaration) => {
    if (CLASS_DECLARATIONS.has(declaration.type)) return true
    const value = declaration.childForFieldName("value")
    return value !== null && asClassValue(assignedValueOf(value).value) !== null
  })
}
