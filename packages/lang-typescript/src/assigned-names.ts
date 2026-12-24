import { oncePerNode } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { nameFieldText, walkDescendants } from "./ast-helpers"

/**
 * Whether the file assigns a variable of the name `declaration` gives one, or a member of the name
 * it gives a field. Whose variable or member that is goes unread, so a namesake's assignment counts.
 */
export function isAssigned(declaration: Node): boolean {
  const name = nameFieldText(declaration)
  if (name === null) return true
  const { variables, members } = assignedNamesIn(declaration.tree.rootNode)
  return (declaration.type === "variable_declarator" ? variables : members).has(name)
}

interface AssignedNames {
  readonly variables: ReadonlySet<string>
  readonly members: ReadonlySet<string>
}

const ASSIGNING = ["assignment_expression", "augmented_assignment_expression", "for_in_statement"]

const VARIABLE_NAMES: ReadonlySet<string> = new Set([
  "identifier",
  "shorthand_property_identifier_pattern",
])

const MEMBER_READS: ReadonlySet<string> = new Set(["member_expression", "subscript_expression"])

const assignedNamesIn = oncePerNode((root): AssignedNames => {
  const variables = new Set<string>()
  const members = new Set<string>()
  for (const target of assignedTargets(root)) {
    for (const node of walkDescendants(target, { descend: (at) => !MEMBER_READS.has(at.type) })) {
      const member = node.type === "member_expression" ? node.childForFieldName("property") : null
      if (member !== null) members.add(member.text)
      else if (VARIABLE_NAMES.has(node.type)) variables.add(node.text)
    }
  }
  return { variables, members }
})

function assignedTargets(root: Node): Node[] {
  return root.descendantsOfType(ASSIGNING).flatMap((node) => {
    // The head of `for (const x of xs)` declares its names.
    const target = node?.childForFieldName("kind") ? null : node?.childForFieldName("left")
    return target ? [target] : []
  })
}
