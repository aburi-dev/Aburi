import type { MergedDeclaration, SymbolCandidate } from "@aburi/types"
import type { Language, Node, TreeCursor } from "web-tree-sitter"
import {
  asFunctionValue,
  firstNonCommentChild,
  hasLeadingOperator,
  leadingOperatorOperand,
} from "./ast-helpers"
import { redundantlyParenthesized } from "./parentheses"
import { refusedModifierOf } from "./refused-modifiers"
import {
  canonicalNumber,
  cleanJsxText,
  holdsKeys,
  isBareNew,
  JsxTextRun,
  stringValueOf,
  unquotedKey,
} from "./spelling"
import { testsSplitFrom } from "./test-symbols"
import { arrowBodyTop } from "./typed-tag"

export function normalizeAst(symbol: SymbolCandidate<Node>): string {
  // A suite is described without the tests it declares, which describe themselves.
  if (symbol.kind === "call") return serialize(symbol.fullNode, testsSplitFrom(symbol))
  const described: { node: Node; fullNode: Node }[] = []
  for (const declaration of [symbol, ...(symbol.mergedDeclarations ?? [])]) {
    const node = describedNode(declaration)
    if (described.some((seen) => seen.node.id === node.id)) continue
    described.push({ node, fullNode: declaration.fullNode })
  }
  return described
    .flatMap(({ node, fullNode }) => [
      serialize(node),
      classHead(fullNode),
      // A declaration described whole already carries its list, its modifiers and its head.
      ...(node.id === fullNode.id
        ? []
        : [parameterList(fullNode), memberHead(fullNode), parkedInHead(fullNode, node)]),
    ])
    .filter((part) => part.length > 0)
    .join(" ")
}

// The api axis hashes a parameter's type and form, not its name, its pattern or its default's value,
// so a function described by its body alone saw none of those edits.
function parameterList(fullNode: Node): string {
  const list = fullNode.childForFieldName("parameters")
  if (list !== null) return firstNonCommentChild(list) === null ? "" : serialize(list)
  const lone = fullNode.childForFieldName("parameter")
  return lone === null ? "" : wrapLoneParameter(serialize(lone))
}

// The api axis reads a type's tokens and leaves an extra out, so what recovery parked in a return
// type, a function's type parameters or between a head's parts would reach neither axis.
function parkedInHead(fullNode: Node, described: Node): string {
  const isClass = CLASS_TYPES.has(fullNode.type)
  const list = fullNode.childForFieldName("parameters") ?? fullNode.childForFieldName("parameter")
  if (!isClass && list === null) return ""
  const serialized = new Set([described.id, list?.id])
  const parked: string[] = []
  const visit = (node: Node): void => {
    for (const child of node.namedChildren) {
      if (child === null || serialized.has(child.id)) continue
      if (isClass && CLASS_HEAD_TYPES.has(child.type)) continue
      if (child.type === ERROR_TYPE) parked.push(serialize(child))
      else visit(child)
    }
  }
  visit(fullNode)
  return parked.filter((part) => part.length > 0).join(" ")
}

// A formatter adds the parentheses a lone arrow parameter may go without (`x => …` → `(x) => …`),
// so it is described as the parenthesised spelling parses.
function wrapLoneParameter(parameter: string): string {
  return `(formal_parameters (required_parameter ${parameter}))`
}

// The modifiers neither the member's id nor another axis reads: `static` is in the id, an
// accessibility modifier is its `visibility`, and `async` and `*` are on its signature.
const MEMBER_HEAD_MODIFIERS: ReadonlySet<string> = new Set([
  "get",
  "set",
  "override_modifier",
  "?",
  "readonly",
  "accessor",
])

// A field is described by the function it holds, so its annotation, which the function's signature
// does not read, and the `=` that tells it from a method of its name sit outside that string.
const FIELD_HEAD_TYPES: ReadonlySet<string> = new Set(["type_annotation", "="])

function memberHead(fullNode: Node): string {
  const field = fullNode.type === "method_definition" ? null : fieldHolding(fullNode)
  const member = field ?? (fullNode.type === "method_definition" ? fullNode : null)
  if (member === null) return ""
  const parts: string[] = []
  for (const child of member.children) {
    if (child === null) continue
    const read =
      MEMBER_HEAD_MODIFIERS.has(child.type) || (field !== null && FIELD_HEAD_TYPES.has(child.type))
    if (read) parts.push(child.isNamed ? serialize(child) : JSON.stringify(child.type))
  }
  return parts.join(" ")
}

function fieldHolding(fn: Node): Node | null {
  for (let node = fn.parent; node !== null; node = node.parent) {
    if (node.type === "public_field_definition") {
      const value = node.childForFieldName("value")
      return value !== null && asFunctionValue(value)?.id === fn.id ? node : null
    }
    if (FIELD_BOUNDARIES.has(node.type)) return null
  }
  return null
}

const FIELD_BOUNDARIES: ReadonlySet<string> = new Set(["class_body", "statement_block", "program"])

function classHead(fullNode: Node): string {
  if (!CLASS_TYPES.has(fullNode.type)) return ""
  const parts: string[] = []
  if (
    fullNode.type === "abstract_class_declaration" ||
    refusedModifierOf(fullNode) === "abstract"
  ) {
    parts.push(JSON.stringify("abstract"))
  }
  for (const child of fullNode.namedChildren) {
    if (child !== null && CLASS_HEAD_TYPES.has(child.type)) parts.push(serialize(child))
  }
  return parts.join(" ")
}

const CLASS_HEAD_TYPES: ReadonlySet<string> = new Set(["type_parameters", "class_heritage"])

const CLASS_TYPES: ReadonlySet<string> = new Set([
  "class_declaration",
  "abstract_class_declaration",
  "class",
])

function describedNode(declaration: Pick<MergedDeclaration<Node>, "bodyNode" | "fullNode">): Node {
  const { bodyNode, fullNode } = declaration
  if (bodyNode === null) return fullNode
  const own = bodyNode.parent?.id === fullNode.id || arrowBodyTop(fullNode)?.id === bodyNode.id
  return own ? bodyNode : fullNode
}

/** `omitted` names, by id, nodes under `node` that the string leaves out, with all they hold. */
function serialize(node: Node, omitted: ReadonlySet<number> = NOTHING_OMITTED): string {
  const cursor = node.walk()
  try {
    return serializeAt(cursor, node.type, { grammar: grammarOf(node.tree.language), omitted })
  } finally {
    cursor.delete()
  }
}

const NOTHING_OMITTED: ReadonlySet<number> = new Set()

interface Reading {
  readonly grammar: Grammar
  readonly omitted: ReadonlySet<number>
}

// A cursor reads a child's type and flags without allocating a `Node` for it, which `children` does
// for every anonymous token. The cursor has no `isExtra`, so only the types that can be extras are
// materialised to ask.
function serializeAt(cursor: TreeCursor, type: string, reading: Reading): string {
  const { grammar, omitted } = reading
  if (SKIPPED_NODE_TYPES.has(type)) return ""
  if (hasLeadingOperator(type)) {
    const operand = reducibleOperand(cursor.currentNode)
    if (operand !== null) return serialize(operand, omitted)
  }
  if (type === "parenthesized_expression" || type === "parenthesized_type") {
    const held = redundantlyParenthesized(cursor.currentNode)
    if (held !== null) return serialize(held, omitted)
  }

  if (type === "string") {
    const value = stringValueOf(cursor.currentNode)
    if (value !== null) return stringLeaf(value)
  }

  const children: string[] = []
  const jsxText = type === "jsx_element" ? new JsxTextRun() : null
  const flushText = () => {
    const run = jsxText?.flush() ?? ""
    if (run.length > 0) children.push(`(jsx_text ${JSON.stringify(run)})`)
  }
  const hasChildren = cursor.gotoFirstChild()
  if (hasChildren) {
    let previousType: string | null = null
    const parameterField = type === "arrow_function" ? grammar.parameterField : null
    do {
      if (cursor.nodeIsMissing) continue
      if (omitted.size > 0 && omitted.has(cursor.nodeId)) continue
      const typeId = cursor.nodeTypeId
      const childType = grammar.typeName(typeId)
      if (grammar.mayBeExtra.has(childType) && cursor.currentNode.isExtra) continue
      if (jsxText !== null && grammar.isNamed(typeId)) {
        if (jsxText.takes(cursor.currentNode)) continue
        flushText()
      }
      if (grammar.isNamed(typeId)) {
        const lone = parameterField !== null && cursor.currentFieldId === parameterField
        const key =
          childType === "string" && holdsKeys(type) ? unquotedKey(cursor.currentNode) : null
        const rendered =
          key === null
            ? serializeAt(cursor, childType, reading)
            : `(property_identifier ${JSON.stringify(key)})`
        if (lone) children.push(wrapLoneParameter(rendered))
        else if (rendered.length > 0) children.push(rendered)
      } else if (
        childType === "," &&
        ELIDING_TYPES.has(type) &&
        (previousType === "[" || previousType === ",")
      ) {
        children.push(JSON.stringify(childType))
      } else if (!FORMATTING_TOKENS.has(childType)) {
        children.push(JSON.stringify(childType))
      }
      previousType = childType
    } while (cursor.gotoNextSibling())
    cursor.gotoParent()
  }
  flushText()
  if (type === "index_signature" && refusedModifierOf(cursor.currentNode) === "static") {
    children.unshift(JSON.stringify("static"))
  }
  // `new A` calls `A` with no arguments, as `new A()` does.
  if (type === "new_expression" && isBareNew(cursor.currentNode)) children.push("(arguments)")

  // An ERROR whose children are all dropped would leave a bare level: a stray `)` read as an edit.
  if (type === ERROR_TYPE && hasChildren && children.length === 0) return ""
  if (type === ERROR_TYPE && !hasChildren) return unlexedPieces(cursor.nodeText)
  if (type === "jsx_text") {
    const rendered = cleanJsxText(cursor.nodeText)
    return rendered.length === 0 ? "" : `(${type} ${JSON.stringify(rendered)})`
  }
  const text = type === "number" ? canonicalNumber(cursor.nodeText) : cursor.nodeText
  const leafText = LEAF_TEXT_TYPES.has(type) ? leafPayload(text) : null
  if (children.length === 0 && leafText === null) return `(${type})`
  if (children.length === 0 && leafText !== null) return `(${type} ${leafText})`
  return `(${type} ${children.join(" ")})`
}

// A string is read by its value, as a rule's strings are, so the quotes a formatter picks and the
// escapes they take read alike; the shape is the one a string with a single fragment has.
function stringLeaf(value: string): string {
  return value.length === 0 ? "(string)" : `(string (string_fragment ${JSON.stringify(value)}))`
}

// Recovery merges the characters it cannot lex into one leaf, across whitespace and line breaks.
function unlexedPieces(text: string): string {
  return text
    .split(/\s+/)
    .filter((piece) => piece.length > 0)
    .map((piece) => `(${ERROR_TYPE} ${JSON.stringify(piece)})`)
    .join(" ")
}

// Reduced to its operand, the level would lose the text recovery parked beside it.
function reducibleOperand(node: Node): Node | null {
  const parked = node.children.some(
    (child) => child?.isExtra && child.type === ERROR_TYPE && serialize(child).length > 0,
  )
  return parked ? null : leadingOperatorOperand(node)
}

const ERROR_TYPE = "ERROR"

interface Grammar {
  typeName(typeId: number): string
  isNamed(typeId: number): boolean
  readonly parameterField: number | null
  readonly mayBeExtra: ReadonlySet<string>
}

const grammars = new WeakMap<Language, Grammar>()

function grammarOf(language: Language): Grammar {
  const known = grammars.get(language)
  if (known !== undefined) return known
  const named: boolean[] = []
  const grammar: Grammar = {
    // Falls back as `Node.type` does: the grammar has no name for the `ERROR` id.
    typeName: (typeId) => language.types[typeId] || ERROR_TYPE,
    isNamed: (typeId) => (named[typeId] ??= language.nodeTypeIsNamed(typeId)),
    parameterField: language.fieldIdForName("parameter"),
    mayBeExtra: extraTypes(language),
  }
  grammars.set(language, grammar)
  return grammar
}

// An extra may appear in any state and is shifted without leaving it, so the start state's table
// names each one.
function extraTypes(language: Language): ReadonlySet<string> {
  const types = new Set<string>()
  for (let typeId = 0; typeId < language.nodeTypeCount; typeId++) {
    const name = language.types[typeId]
    if (name && language.nextState(START_STATE, typeId) === START_STATE) types.add(name)
  }
  return types
}

const START_STATE = 1

const ELIDING_TYPES: ReadonlySet<string> = new Set(["array", "array_pattern"])

const FORMATTING_TOKENS: ReadonlySet<string> = new Set([
  ";",
  ",",
  '"',
  "'",
  "`",
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
])

const SKIPPED_NODE_TYPES: ReadonlySet<string> = new Set(["comment", "hash_bang_line"])

const LEAF_TEXT_TYPES: ReadonlySet<string> = new Set([
  "identifier",
  "property_identifier",
  "type_identifier",
  "shorthand_property_identifier",
  "shorthand_property_identifier_pattern",
  "private_property_identifier",
  "statement_identifier",
  "number",
  "string_fragment",
  "regex_pattern",
  "regex_flags",
  "escape_sequence",
  "template_chars",
  "true",
  "false",
  "null",
  "undefined",
  "this",
  "super",
])

function leafPayload(text: string): string | null {
  if (text.length === 0) return null
  return JSON.stringify(text)
}
