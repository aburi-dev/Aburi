import { throughParentheses, Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"

/** A definition with the decorators written above it, as one node. */
export function definitionOf(node: Node): Node {
  return node.type === "decorated_definition"
    ? (node.childForFieldName("definition") ?? node)
    : node
}

export function decoratorNodesOf(statement: Node): Node[] {
  if (statement.type !== "decorated_definition") return []
  return writtenChildren(statement).filter((child) => child.type === "decorator")
}

/** The statements a block holds, written one after another. */
export function statementsOf(block: Node | null): Node[] {
  return block === null ? [] : writtenChildren(block)
}

// A string a statement holds on its own is a docstring or a value nothing reads: it runs no code.
export function isLoneString(statement: Node): boolean {
  if (statement.type !== "expression_statement") return false
  const [only, ...more] = writtenChildren(statement)
  return more.length === 0 && (only?.type === "string" || only?.type === "concatenated_string")
}

const DOCUMENTED_BODIES: ReadonlySet<string> = new Set(["function_definition", "class_definition"])

/** The string a module, a class or a function opens with, which Python keeps as its `__doc__`. */
export function isDocstring(statement: Node): boolean {
  if (!isLoneString(statement)) return false
  const holder = statement.parent
  if (holder === null) return false
  const documents =
    holder.type === "module" ||
    (holder.type === "block" && DOCUMENTED_BODIES.has(holder.parent?.type ?? ""))
  return documents && writtenChildren(holder)[0]?.id === statement.id
}

/** `pass`, `...`, or a docstring: a statement that only fills a block. */
export function isPlaceholder(statement: Node): boolean {
  if (statement.type === "pass_statement") return true
  if (isLoneString(statement)) return true
  if (statement.type !== "expression_statement") return false
  const [only, ...more] = writtenChildren(statement)
  return more.length === 0 && only?.type === "ellipsis"
}

/** The function and class definitions a walk does not enter: each is a scope of its own. */
export const SCOPE_TYPES: ReadonlySet<string> = new Set([
  "function_definition",
  "class_definition",
  "lambda",
])

/** The dotted name a `dotted_name`, an `identifier` or an `attribute` of names spells, or null. */
export function dottedName(node: Node): string | null {
  const members: string[] = []
  let at = node
  while (at.type === "attribute") {
    const object = at.childForFieldName("object")
    const attribute = at.childForFieldName("attribute")
    if (object === null || attribute === null) return null
    members.push(attribute.text)
    at = object
  }
  const head = at.type === "identifier" ? [at.text] : at.type === "dotted_name" ? partsOf(at) : []
  return head.length === 0 ? null : [...head, ...members.reverse()].join(".")
}

/** What `target` unpacks a value into, through the patterns `patterns` names, or `target` itself. */
export function targetsWithin(target: Node, patterns: ReadonlySet<string>): Node[] {
  const targets: Node[] = []
  const unread = new Unread([target])
  for (const at of unread) {
    const written = throughParentheses(at)
    if (patterns.has(written.type)) unread.add(writtenChildren(written))
    else targets.push(written)
  }
  return targets
}

function partsOf(name: Node): string[] {
  return writtenChildren(name).map((part) => part.text)
}

/** A class as the module binds it, `Outer.Inner` for one a class nests; null inside a function. */
export function qualifiedClassName(classNode: Node): string | null {
  const names: string[] = []
  for (let node: Node | null = classNode; node !== null; node = node.parent) {
    if (node.type === "function_definition" || node.type === "lambda") return null
    if (node.type === "class_definition") {
      const name = node.childForFieldName("name")?.text
      if (name === undefined) return null
      names.unshift(name)
    }
  }
  return names.join(".")
}
