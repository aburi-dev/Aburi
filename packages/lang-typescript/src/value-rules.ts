import { DEFAULT_EXPORT_QNAME, lastQnameSegment, makeRule, unwrapValue } from "@aburi/core"
import { Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { Rule, SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import {
  bodyNodesOf,
  findChild,
  heldValueOf,
  objectLiteralOf,
  walkDescendants,
} from "./ast-helpers"
import { objectEntryOf } from "./object-members"
import {
  collectPatternBindings,
  DESTRUCTURED_BINDING_DERIVED_BY,
  isBindingPattern,
} from "./pattern-bindings"
import { ruleText } from "./rules"
import { schemaRules } from "./schema-rules"
import { typedTagOf } from "./typed-tag"

export function declaredValueRules(symbol: SymbolCandidate<Node>): Rule[] {
  // An enum merges with a namespace written before or after it, so the declarations are told apart
  // by their own type rather than by the Symbol's kind.
  const declarations = declarationsOf(symbol)
  const enums = declarations.flatMap((declaration) => {
    const found = enumDeclarationOf(declaration)
    return found === null ? [] : [found]
  })
  if (enums.length > 0) return enums.flatMap(enumMemberRules)
  const bodies = bodyNodesOf(symbol)
  return valuesHeldBy(symbol).flatMap((value) => initializerRules(value, bodies))
}

/** What a binding is given where that is data alone, which no walk of a body reaches. */
export function dataHeldBy(symbol: SymbolCandidate<Node>): Node[] {
  const name = lastQnameSegment(symbol.name)
  const values = symbol.derivedBy.includes(DESTRUCTURED_BINDING_DERIVED_BY)
    ? declaratorsOf(symbol.fullNode)
        .filter((declarator) => takesApart(declarator, name))
        .flatMap((declarator) => heldValueOf(declarator) ?? [])
    : valuesHeldBy(symbol)
  return values.filter(holdsValue)
}

function takesApart(declarator: Node, name: string): boolean {
  const pattern = declarator.childForFieldName("name")
  if (pattern === null || !isBindingPattern(pattern)) return false
  return collectPatternBindings(pattern, "skip").some((binding) => binding.text === name)
}

function declarationsOf(symbol: SymbolCandidate<Node>): Node[] {
  return [symbol.fullNode, ...(symbol.mergedDeclarations ?? []).map((d) => d.fullNode)]
}

// The walk reads an object literal's entries, as it finds the members that are Symbols there.
function valuesHeldBy(symbol: SymbolCandidate<Node>): Node[] {
  // A `var` declared again holds each value in turn.
  const name = lastQnameSegment(symbol.name)
  const statements = new Map(declarationsOf(symbol).map((node) => [node.id, node]))
  return [...statements.values()]
    .flatMap((statement) => initializersOf(statement, name))
    .filter((value) => objectLiteralOf(value) === null)
}

function initializerRules(initializer: Node, bodies: readonly Node[]): Rule[] {
  const value = unfrozen(initializer)
  const object = objectLiteralOf(value)
  if (object !== null) return entryRules(object)
  const held = collectionLiteralOf(unwrapValue(value))
  if (held?.type === "array") return held.namedChildren.flatMap(entryRule)
  const data = held ?? value
  return holdsData(data) ? [valueRule(data)] : schemaRules(data, bodies)
}

// The entries of an object no binding holds directly, whose functions are no Symbols.
function entryRules(object: Node): Rule[] {
  const rules: Rule[] = []
  const unread = new Unread(writtenChildren(object))
  for (const entry of unread) {
    const held = objectEntryOf(entry)?.object ?? frozenObjectOf(entry)
    if (held === null) rules.push(...entryRule(entry))
    else unread.add(writtenChildren(held))
  }
  return rules
}

export function objectEntryValueRules(entry: Node): Rule[] {
  const held = frozenObjectOf(entry)
  return held === null ? entryRule(entry) : entryRules(held)
}

function entryRule(entry: Node | null): Rule[] {
  if (entry === null || entry.type === "comment") return []
  const value = entry.type === "pair" ? entry.childForFieldName("value") : entry
  if (value === null) return []
  return holdsData(value) ? [valueRule(entry)] : schemaRules(entry)
}

function frozenObjectOf(entry: Node): Node | null {
  const value = entry.type === "pair" ? entry.childForFieldName("value") : null
  if (value === null) return null
  const held = unfrozen(value)
  return held === value ? null : objectLiteralOf(held)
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

function initializersOf(statement: Node, name: string): Node[] {
  if (name === DEFAULT_EXPORT_QNAME) {
    const value = statement.childForFieldName("value")
    return value === null ? [] : [value]
  }
  return declaratorsOf(statement)
    .filter((declarator) => declarator.childForFieldName("name")?.text === name)
    .flatMap((declarator) => heldValueOf(declarator) ?? [])
}

function declaratorsOf(statement: Node): Node[] {
  const declaration =
    statement.type === "export_statement" ? statement.childForFieldName("declaration") : statement
  return (declaration === null ? [] : writtenChildren(declaration)).filter(
    (child) => child.type === "variable_declarator",
  )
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
  return isMadeOf(value, (node) => collectionLiteralOf(node) !== null || unfrozen(node) !== node)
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

/**
 * What the calls of `Object.freeze` around `value` are handed in the end, where that is a literal or
 * a collection built from one; `value` itself otherwise.
 */
export function unfrozen(value: Node): Node {
  let held = value
  for (;;) {
    const written = unwrapValue(held)
    if (LITERALS.has(written.type) || collectionLiteralOf(written) !== null) return held
    const argument = frozenArgumentOf(written)
    if (argument === null) return value
    held = argument
  }
}

const LITERALS: ReadonlySet<string> = new Set(["array", "object"])

function frozenArgumentOf(node: Node): Node | null {
  if (node.type !== "call_expression") return null
  return node.childForFieldName("function")?.text === "Object.freeze" ? soleArgumentOf(node) : null
}

function soleArgumentOf(call: Node): Node | null {
  const list = call.childForFieldName("arguments")
  const [only, ...more] = list === null ? [] : writtenChildren(list)
  return only === undefined || more.length > 0 ? null : only
}

function valueRule(node: Node): Rule {
  return makeRule("value", node, { expr: ruleText(node) })
}
