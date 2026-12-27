import { oncePerNode } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { firstNonCommentChild, nameFieldText } from "./ast-helpers"
import { subscriptSegment } from "./member-path"
import { assignedTargets } from "./pattern-bindings"

/**
 * Whether the file assigns a variable of the name `declaration` gives one, or a member of the name
 * it gives a field. Whose variable or member that is goes unread, so a namesake's assignment counts.
 */
export function isAssigned(declaration: Node): boolean {
  const name = nameFieldText(declaration)
  if (name === null) return true
  const { variables, members, membersOfThis } = assignedNamesIn(declaration.tree.rootNode)
  if (declaration.type === "variable_declarator") return variables.has(name)
  return members.has(name) || (membersOfThis && !name.startsWith("#"))
}

/** Whether the file of `node` assigns a variable of that name, whichever scope declares it. */
export function assignsVariable(node: Node, name: string): boolean {
  return assignedNamesIn(node.tree.rootNode).variables.has(name)
}

/** Whether the file of `node` assigns a member of that name, whatever it is a member of. */
export function assignsMember(node: Node, name: string): boolean {
  return assignedNamesIn(node.tree.rootNode).members.has(name)
}

interface AssignedNames {
  readonly variables: ReadonlySet<string>
  readonly members: ReadonlySet<string>
  /** Whether members of `this` are assigned under names the source does not spell. */
  readonly membersOfThis: boolean
}

const ASSIGNING = ["assignment_expression", "augmented_assignment_expression", "for_in_statement"]

const assignedNamesIn = oncePerNode((root): AssignedNames => {
  const variables = new Set<string>()
  const members = new Set<string>()
  let membersOfThis = root.descendantsOfType("call_expression").some(copiesOntoThis)
  for (const node of root.descendantsOfType(ASSIGNING)) {
    // The head of `for (const x of xs)` declares its names.
    const left = node?.childForFieldName("kind") ? null : node?.childForFieldName("left")
    for (const target of left ? assignedTargets(left) : []) {
      if (!MEMBERS.has(target.type)) {
        variables.add(target.text)
        continue
      }
      const member = memberNameOf(target)
      if (member !== null) members.add(member)
      else if (target.childForFieldName("object")?.type === "this") membersOfThis = true
    }
  }
  return { variables, members, membersOfThis }
})

const MEMBERS: ReadonlySet<string> = new Set(["member_expression", "subscript_expression"])

function memberNameOf(target: Node): string | null {
  return target.type === "subscript_expression"
    ? subscriptSegment(target)
    : (target.childForFieldName("property")?.text ?? null)
}

// `Object.assign`, and what lodash, Underscore and jQuery name the same copy.
const COPIERS: ReadonlySet<string> = new Set(["assign", "defaults", "extend", "merge"])

function copiesOntoThis(call: Node | null): boolean {
  const callee = call?.childForFieldName("function")
  const args = call?.childForFieldName("arguments")
  if (callee?.type !== "member_expression" || args?.type !== "arguments") return false
  return (
    COPIERS.has(callee.childForFieldName("property")?.text ?? "") &&
    firstNonCommentChild(args)?.type === "this"
  )
}
