import { type GivenName, givenIn, parentOf } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { asClassValue, asFunctionValue, heldValueOf, walkDescendants } from "./ast-helpers"
import { bindingOf, isModuleDeclaration } from "./name-binding"
import { collectPatternBindings } from "./pattern-bindings"
import { ruleText } from "./rules"

/** What the names in `parts`, read in a Symbol of `bodies`, were given by the `const`s of those. */
export function givenBy(bodies: readonly Node[], parts: readonly Node[]): string[] {
  return givenIn(parts, (part) => constantsReadIn(part, bodies), ruleText)
}

// A rule's text is cut at 120 characters, which hold no more names than that.
const MOST_NAMES_READ = 120

function constantsReadIn(part: Node, bodies: readonly Node[]): GivenName[] {
  const found: GivenName[] = []
  let read = 0
  for (const node of walkDescendants(part)) {
    if (node.type !== "identifier" && node.type !== "shorthand_property_identifier") continue
    if (++read > MOST_NAMES_READ) break
    const constant = constantNamed(node, bodies)
    if (constant !== null) found.push(constant)
  }
  return found
}

function constantNamed(use: Node, bodies: readonly Node[]): GivenName | null {
  const name = use.text
  const binding = bindingOf(use, name)
  const [declarator, ...others] = binding?.declarations ?? []
  if (binding === null || declarator?.type !== "variable_declarator" || others.length > 0) {
    return null
  }
  // A module's constant is a Symbol of its own, with its value as a rule there.
  if (isModuleDeclaration(binding, name)) return null
  if (parentOf(declarator)?.childForFieldName("kind")?.text !== "const") return null
  if (!bodies.some((body) => holds(body, declarator))) return null
  const pattern = declarator.childForFieldName("name")
  const value = heldValueOf(declarator)
  if (pattern === null || value === null || isWalkedApart(value)) return null
  const bound = collectPatternBindings(pattern, "skip").find((node) => node.text === name)
  return bound === undefined ? null : { name: bindingText(bound, pattern), value }
}

function holds(body: Node, node: Node): boolean {
  return body.startIndex <= node.startIndex && node.endIndex <= body.endIndex
}

// The statements of a function or a class in the body are walked for rules of their own.
function isWalkedApart(value: Node): boolean {
  if (asClassValue(value) !== null) return true
  return asFunctionValue(value)?.childForFieldName("body")?.type === "statement_block"
}

/** `pattern` with the other names it binds left out: `{ role }` for the first of `{ role, id }`. */
function bindingText(bound: Node, pattern: Node): string {
  let text = bound.text
  let node = bound
  while (node.id !== pattern.id) {
    const parent = parentOf(node)
    if (parent === null) return text
    text = partText(parent, node, text)
    node = parent
  }
  return text
}

function partText(parent: Node, child: Node, text: string): string {
  switch (parent.type) {
    case "object_pattern":
      return `{ ${text} }`
    case "array_pattern":
      return `[${", ".repeat(elementsBefore(parent, child))}${text}]`
    case "pair_pattern": {
      const key = parent.childForFieldName("key")
      return key === null ? text : `${ruleText(key)}: ${text}`
    }
    case "assignment_pattern":
    case "object_assignment_pattern": {
      const byDefault = parent.childForFieldName("right")
      return byDefault === null ? text : `${text} = ${ruleText(byDefault)}`
    }
    case "rest_pattern":
      return `...${text}`
    default:
      return text
  }
}

function elementsBefore(list: Node, element: Node): number {
  return list.children.filter(
    (child) => child !== null && child.type === "," && child.startIndex < element.startIndex,
  ).length
}
