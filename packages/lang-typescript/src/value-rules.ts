import { DEFAULT_EXPORT_QNAME, lastQnameSegment, makeRule, unwrapValue } from "@aburi/core"
import { writtenChildren } from "@aburi/tree-sitter-support"
import type { Rule, SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { findChild, walkDescendants } from "./ast-helpers"
import { objectEntryOf, objectLiteralOf } from "./object-members"
import { ruleText } from "./rules"
import { typedTagOf } from "./typed-tag"

export function declaredValueRules(symbol: SymbolCandidate<Node>): Rule[] {
  // An enum merges with a namespace written before or after it, so the declarations are told apart
  // by their own type rather than by the Symbol's kind.
  const declarations = [
    symbol.fullNode,
    ...(symbol.mergedDeclarations ?? []).map((d) => d.fullNode),
  ]
  const enums = declarations.flatMap((declaration) => {
    const found = enumDeclarationOf(declaration)
    return found === null ? [] : [found]
  })
  if (enums.length > 0) return enums.flatMap(enumMemberRules)
  if (symbol.kind !== "const" || symbol.derivedBy.includes("destructured-binding")) return []
  const value = initializerOf(symbol.fullNode, lastQnameSegment(symbol.name))
  // The walk reads an object literal's entries, as it finds the members that are Symbols there.
  return value === null || objectLiteralOf(value) !== null ? [] : initializerRules(value)
}

function initializerRules(initializer: Node): Rule[] {
  const value = unfrozen(initializer)
  const object = objectLiteralOf(value)
  if (object !== null) return entryRules(object)
  const held = collectionLiteralOf(unwrapValue(value))
  if (held?.type === "array") return held.namedChildren.flatMap(dataRule)
  return dataRule(held ?? value)
}

// The entries of an object no binding holds directly, whose functions are no Symbols.
function entryRules(object: Node): Rule[] {
  return object.namedChildren.flatMap((entry) => {
    const read = entry === null ? null : objectEntryOf(entry)
    if (entry === null || read?.fn) return []
    return read === null ? objectEntryValueRules(entry) : entryRules(read.object)
  })
}

export function objectEntryValueRules(entry: Node): Rule[] {
  if (entry.type !== "pair") return dataRule(entry)
  const value = entry.childForFieldName("value")
  if (value === null) return []
  const held = unfrozen(value)
  const object = held === value ? null : objectLiteralOf(held)
  if (object !== null) return entryRules(object)
  return holdsData(value) ? [valueRule(entry)] : []
}

function dataRule(node: Node | null): Rule[] {
  return node === null || node.type === "comment" || !holdsData(node) ? [] : [valueRule(node)]
}

function enumDeclarationOf(declaration: Node): Node | null {
  let node: Node | null = declaration
  while (node?.type === "export_statement" || node?.type === "ambient_declaration") {
    node =
      node.type === "export_statement"
        ? node.childForFieldName("declaration")
        : (node.namedChildren.find((child) => child !== null && child.type !== "comment") ?? null)
  }
  return node?.type === "enum_declaration" ? node : null
}

function enumMemberRules(declaration: Node): Rule[] {
  const body = declaration.childForFieldName("body") ?? findChild(declaration, "enum_body")
  if (body === null) return []
  return body.namedChildren.flatMap((member) =>
    member === null || member.type === "comment" ? [] : [valueRule(member)],
  )
}

function initializerOf(statement: Node, name: string): Node | null {
  if (name === DEFAULT_EXPORT_QNAME) return statement.childForFieldName("value")
  const declaration =
    statement.type === "export_statement" ? statement.childForFieldName("declaration") : statement
  for (const declarator of declaration?.namedChildren ?? []) {
    if (declarator?.type !== "variable_declarator") continue
    if (declarator.childForFieldName("name")?.text !== name) continue
    return declarator.childForFieldName("value")
  }
  return null
}

// A function's body is walked for rules of its own, and which function a call calls, and with what,
// moves `syntax` alone, so a value holding either anywhere would read them twice or read them at all.
const NOT_A_VALUE_TYPES: ReadonlySet<string> = new Set([
  "arrow_function",
  "await_expression",
  "call_expression",
  "class",
  "function_expression",
  "generator_function",
  "method_definition",
  "new_expression",
])

/** Whether `value` is data alone: nothing in it is walked for rules or calls of its own. */
export function holdsValue(value: Node): boolean {
  return isMadeOf(value, () => false)
}

// A call that only holds the literal it is handed is walked as a call, and what it holds is data.
function holdsData(value: Node): boolean {
  return isMadeOf(
    value,
    (node) => collectionLiteralOf(node) !== null || frozenLiteralOf(node) !== null,
  )
}

function isMadeOf(value: Node, holdsLiteral: (node: Node) => boolean): boolean {
  for (const node of walkDescendants(value)) {
    if (typedTagOf(node) !== null) return false
    if (NOT_A_VALUE_TYPES.has(node.type) && !holdsLiteral(node)) return false
  }
  return true
}

const COLLECTIONS: ReadonlySet<string> = new Set(["Map", "Set", "WeakMap", "WeakSet"])

/** The literal `new Set([…])` and its like are built from. */
function collectionLiteralOf(node: Node): Node | null {
  if (node.type !== "new_expression") return null
  if (!COLLECTIONS.has(node.childForFieldName("constructor")?.text ?? "")) return null
  const held = soleArgumentOf(node)
  const literal = held === null ? null : unwrapValue(held)
  return literal?.type === "array" || literal?.type === "string" ? literal : null
}

/** What `Object.freeze` is handed, where that is a literal or a collection built from one. */
function frozenLiteralOf(node: Node): Node | null {
  if (node.type !== "call_expression") return null
  if (node.childForFieldName("function")?.text !== "Object.freeze") return null
  const held = soleArgumentOf(node)
  if (held === null) return null
  const literal = unwrapValue(held)
  const holds =
    literal.type === "array" ||
    literal.type === "object" ||
    collectionLiteralOf(literal) !== null ||
    frozenLiteralOf(literal) !== null
  return holds ? held : null
}

function unfrozen(value: Node): Node {
  let held = value
  for (let inner = frozenLiteralOf(unwrapValue(held)); inner !== null; ) {
    held = inner
    inner = frozenLiteralOf(unwrapValue(held))
  }
  return held
}

function soleArgumentOf(call: Node): Node | null {
  const list = call.childForFieldName("arguments")
  const [only, ...more] = list === null ? [] : writtenChildren(list)
  return only === undefined || more.length > 0 ? null : only
}

function valueRule(node: Node): Rule {
  return makeRule("value", node, { expr: ruleText(node) })
}
