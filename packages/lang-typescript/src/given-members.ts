import { unwrapValue, writtenChildren } from "@aburi/core"
import { Unread } from "@aburi/tree-sitter-support"
import { EXPORT_ASSIGNMENT_DERIVED_BY, type SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { objectLiteralOf } from "./ast-helpers"
import { exportTokenOf, topLevelAssignments } from "./commonjs-exports"
import { memberPathOf } from "./member-path"
import { objectMemberName } from "./object-members"
import { unfrozen } from "./value-rules"

/** `SymbolCandidate.valueMembers` of a value: absent where no object it writes gives a member a name. */
export function givenMembersOf(value: Node): Pick<SymbolCandidate<Node>, "valueMembers"> {
  const given = new Map<string, string | null>()
  const entriesOf = (literal: Node, owner: readonly string[]) =>
    literal.namedChildren.map((entry) => ({ entry, owner }))
  const unread = new Unread(literalsOf(value).flatMap((literal) => entriesOf(literal, [])))
  for (const { entry, owner } of unread) {
    const { member, held } = memberWritten(entry)
    if (member === null) continue
    const path = [...owner, member]
    given.set(path.join("."), held === null ? null : referenceWritten(held))
    const nested = held === null ? null : objectLiteralOf(held)
    if (nested !== null) unread.add(entriesOf(nested, path))
  }
  const named = [...given].flatMap(([path, held]) => (held === null ? [] : [[path, held]]))
  return named.length === 0 ? {} : { valueMembers: Object.fromEntries(named) }
}

/** The same for the object a CommonJS module is last given for its exports. */
export function membersGivenToExports(program: Node): Pick<SymbolCandidate<Node>, "valueMembers"> {
  let exported: Node | null = null
  for (const { value, targets } of topLevelAssignments(program)) {
    if (targets.some((target) => exportTokenOf(target) === EXPORT_ASSIGNMENT_DERIVED_BY))
      exported = value
  }
  return exported === null ? {} : givenMembersOf(exported)
}

/** The object literals a value is written with, `Object.assign`'s among them. */
export function literalsOf(value: Node): Node[] {
  const call = unwrapValue(value)
  const assigns =
    call.type === "call_expression" && call.childForFieldName("function")?.text === "Object.assign"
  const parts = assigns ? writtenChildren(call.childForFieldName("arguments")) : [value]
  return parts.map((part) => objectLiteralOf(unfrozen(part))).filter((literal) => literal !== null)
}

interface MemberWritten {
  readonly member: string | null
  /** Null for a method, whose code is the object's own. */
  readonly held: Node | null
}

export function memberWritten(entry: Node): MemberWritten {
  if (entry.type === "shorthand_property_identifier") return { member: entry.text, held: entry }
  const held = entry.type === "pair" ? entry.childForFieldName("value") : null
  return { member: objectMemberName(entry), held }
}

function referenceWritten(held: Node): string | null {
  const value = unwrapValue(held)
  if (value.type === "identifier" || value.type === "shorthand_property_identifier")
    return value.text
  return memberPathOf(value)?.join(".") ?? null
}
