import { VALUE_WRAPPER_TYPES } from "@aburi/core"
import { unlexedPieces } from "@aburi/tree-sitter-support"
import type { MergedDeclaration, SymbolCandidate } from "@aburi/types"
import type { Language, Node, TreeCursor } from "web-tree-sitter"
import {
  asFunctionValue,
  firstNonCommentChild,
  hasLeadingOperator,
  heldValueOf,
  isIdleStatement,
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
import { firstOperand, misreadOperand } from "./type-parentheses"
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
        : [
            parameterList(fullNode),
            ownHead(fullNode),
            assignedTargets(fullNode),
            parkedInHead(fullNode, node),
          ]),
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

// The function's signature does not read a field's annotation, and the `=` tells a field from a
// method of its name.
const FIELD_HEAD_TYPES: ReadonlySet<string> = new Set([
  ...MEMBER_HEAD_MODIFIERS,
  "type_annotation",
  "=",
])

// A field, a variable or an object entry is described by the function it holds, whose signature
// reads none of what that holder is declared with or the assertions its value is read through.
function ownHead(fullNode: Node): string {
  if (fullNode.type === "method_definition") return headParts(fullNode, MEMBER_HEAD_MODIFIERS)
  const holding = holderOf(fullNode)
  if (holding === null) return ""
  const { holder, wrappers } = holding
  const head =
    holder.type === "public_field_definition"
      ? headParts(holder, FIELD_HEAD_TYPES)
      : holder.type === "variable_declarator"
        ? declaratorHead(holder)
        : ""
  return [head, ...wrappers.map(assertionOf)].filter((part) => part.length > 0).join(" ")
}

function headParts(member: Node, read: ReadonlySet<string>): string {
  const parts: string[] = []
  for (const child of member.children) {
    if (child === null || !read.has(child.type)) continue
    parts.push(child.isNamed ? serialize(child) : JSON.stringify(child.type))
  }
  return parts.join(" ")
}

function declaratorHead(declarator: Node): string {
  const declaration = declarator.parent
  const keyword = declaration?.children.find((child) => child !== null && !child.isNamed) ?? null
  const annotation = declarator.childForFieldName("type")
  return [
    keyword === null ? "" : JSON.stringify(keyword.type),
    annotation === null ? "" : serialize(annotation),
  ]
    .filter((part) => part.length > 0)
    .join(" ")
}

// What a wrapper holds is described on its own, as the next wrapper or as the function; its brackets
// are formatting.
function assertionOf(wrapper: Node): string {
  const wrapped = firstNonCommentChild(wrapper)
  return wrapper.children
    .flatMap((child) => {
      if (child === null || child.id === wrapped?.id) return []
      if (child.isNamed) return [serialize(child)]
      return FORMATTING_TOKENS.has(child.type) ? [] : [JSON.stringify(child.type)]
    })
    .filter((part) => part.length > 0)
    .join(" ")
}

const HOLDER_TYPES: ReadonlySet<string> = new Set([
  "public_field_definition",
  "variable_declarator",
  "pair",
])

/** The field, variable or object entry whose value is `fn`, and the wrappers between, outermost first. */
function holderOf(fn: Node): { holder: Node; wrappers: Node[] } | null {
  const wrappers: Node[] = []
  for (let node = fn.parent; node !== null; node = node.parent) {
    if (HOLDER_TYPES.has(node.type)) {
      const value = heldValueOf(node)
      return value !== null && asFunctionValue(value)?.id === fn.id
        ? { holder: node, wrappers }
        : null
    }
    if (HOLDER_BOUNDARIES.has(node.type)) return null
    if (VALUE_WRAPPER_TYPES.has(node.type)) wrappers.unshift(node)
  }
  return null
}

// The one target a statement assigns to names what it holds, so its id already reads it.
function assignedTargets(value: Node): string {
  const targets: Node[] = []
  let node = value.parent
  for (; node !== null; node = node.parent) {
    if (node.type === "assignment_expression") {
      const target = node.childForFieldName("left")
      if (target !== null) targets.unshift(target)
    } else if (!VALUE_WRAPPER_TYPES.has(node.type)) break
  }
  if (targets.length === 1 && node?.type === "expression_statement") return ""
  return targets.map((target) => `(assigned_to ${serialize(target)})`).join(" ")
}

const HOLDER_BOUNDARIES: ReadonlySet<string> = new Set([
  "class_body",
  "statement_block",
  "program",
  "object",
])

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

/**
 * `omitted` names, by id, nodes under `node` that the string leaves out, with all they hold, and
 * `readonly` the one a `readonly` applies to that the grammar places above `node`.
 */
function serialize(
  node: Node,
  omitted: ReadonlySet<number> = NOTHING_OMITTED,
  readonly: number | null = null,
): string {
  const cursor = node.walk()
  try {
    return serializeAt(cursor, node.type, {
      grammar: grammarOf(node.tree.language),
      omitted,
      readonly,
    })
  } finally {
    cursor.delete()
  }
}

const NOTHING_OMITTED: ReadonlySet<number> = new Set()

interface Reading {
  readonly grammar: Grammar
  readonly omitted: ReadonlySet<number>
  readonly readonly: number | null
}

// A cursor reads a child's type and flags without allocating a `Node` for it, which `children` does
// for every anonymous token. The cursor has no `isExtra`, so only the types that can be extras are
// materialised to ask.
function serializeAt(cursor: TreeCursor, type: string, reading: Reading): string {
  const { grammar, omitted } = reading
  if (SKIPPED_NODE_TYPES.has(type)) return ""
  if (cursor.nodeId === reading.readonly) {
    return `(readonly_type "readonly" ${serializeAt(cursor, type, { ...reading, readonly: null })})`
  }
  if (type === "readonly_type") {
    const composite = misreadOperand(cursor.currentNode)
    if (composite !== null) return serialize(composite, omitted, firstOperand(composite).id)
  }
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
      if (childType === "empty_statement" && isIdleStatement(cursor.currentNode)) continue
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
