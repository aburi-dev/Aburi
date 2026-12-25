import { compareCodeUnit } from "@aburi/core"
import { parentOf, positionalTypesOf } from "@aburi/tree-sitter-support"
import type { Signature } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import {
  findChild,
  firstNonCommentChild,
  functionBodyOf,
  type ThrownValue,
  thrownValue,
  walkDescendants,
} from "./ast-helpers"
import { canonicalPlacedText } from "./canonical-text"
import { decoratorNodes } from "./decorators"
import { bindingOf } from "./name-binding"
import { collectPatternBindings, isRepairedPattern } from "./pattern-bindings"
import { ownParameterPositions, positionalType } from "./positional-types"

export function buildSignature(declaration: Node, jsDocText: string | null): Signature {
  const async = detectAsync(declaration)
  const generator = detectGenerator(declaration)
  const typeParameters = readTypeParameters(declaration)
  const inputs = readParameters(declaration)
  const outputs = readReturnType(declaration)
  const throws = readThrows(declaration, jsDocText)
  return {
    async,
    generator,
    inputs,
    outputs,
    throws,
    typeParameters,
    ...readPositionalTypes(declaration),
  }
}

function detectAsync(node: Node): boolean {
  for (const child of node.children) {
    if (child !== null && child.type === "async") return true
  }
  return false
}

function detectGenerator(node: Node): boolean {
  for (const child of node.children) {
    if (child !== null && (child.type === "*" || child.type === "generator")) return true
  }
  return false
}

function readPositionalTypes(node: Node): Pick<Signature, "positionalTypes"> {
  const list = parameterListOf(node)
  const own = ownParameterPositions(list)
  const types = [
    ...typeParametersOf(node),
    ...parametersIn(list).map(parameterTypeOf),
    returnTypeOf(node),
  ]
  return positionalTypesOf(
    types.flatMap((type) => (type === null ? [] : [positionalType(type, own)])),
  )
}

function readTypeParameters(node: Node): string[] {
  return typeParametersOf(node).map(typeText)
}

function typeParametersOf(node: Node): Node[] {
  const params = node.childForFieldName("type_parameters") ?? findChild(node, "type_parameters")
  return (params?.namedChildren ?? []).filter(
    (child): child is Node => child !== null && child.type === "type_parameter",
  )
}

function readParameters(node: Node): Signature["inputs"] {
  const list = parameterListOf(node)
  return list === null ? readBareParameter(node) : parametersIn(list).map(readParameter)
}

function parameterListOf(node: Node): Node | null {
  return node.childForFieldName("parameters") ?? findChild(node, "formal_parameters")
}

function parametersIn(list: Node | null): Node[] {
  return (list?.namedChildren ?? []).filter(
    (child): child is Node =>
      child !== null &&
      (child.type === "required_parameter" || child.type === "optional_parameter"),
  )
}

function readBareParameter(node: Node): Signature["inputs"] {
  const parameter = node.childForFieldName("parameter")
  if (parameter === null) return []
  const name = parameter.text.trim()
  if (name.length === 0) return []
  return [{ name, type: "" }]
}

function readParameter(param: Node): Signature["inputs"][number] {
  const pattern = param.childForFieldName("pattern") ?? param.namedChild(0)
  const rest = pattern !== null && pattern.type === "rest_pattern"
  const binding = rest ? pattern.namedChild(0) : pattern
  const input: Signature["inputs"][number] = {
    name: writtenText(binding) ?? writtenText(pattern) ?? param.text,
    type: extractParamType(param),
  }
  if (param.type === "optional_parameter" || param.childForFieldName("value") !== null) {
    input.optional = true
  }
  if (rest) input.rest = true
  const bindings = readPatternBindings(binding)
  if (bindings.length > 0) input.bindings = bindings
  const modifiers = readParameterModifiers(param)
  if (modifiers.length > 0) input.modifiers = modifiers
  const decorators = decoratorNodes(param).flatMap(decoratorText)
  if (decorators.length > 0) input.decorators = decorators
  return input
}

type ParameterModifier = NonNullable<Signature["inputs"][number]["modifiers"]>[number]

function readParameterModifiers(param: Node): ParameterModifier[] {
  const out: ParameterModifier[] = []
  for (const child of param.children) {
    if (child === null) continue
    if (child.type === "accessibility_modifier") {
      if (isAccessibilityModifier(child.text)) out.push(child.text)
    } else if (child.type === "override_modifier") out.push("override")
    else if (child.type === "readonly") out.push("readonly")
  }
  return out
}

const ACCESSIBILITY_MODIFIERS: ReadonlySet<string> = new Set<ParameterModifier>([
  "public",
  "private",
  "protected",
])

function isAccessibilityModifier(text: string): text is ParameterModifier {
  return ACCESSIBILITY_MODIFIERS.has(text)
}

function decoratorText(decorator: Node): string[] {
  const written = firstNonCommentChild(decorator)
  return written === null ? [] : [canonicalPlacedText(written)]
}

function writtenText(node: Node | null): string | null {
  if (node === null || node.isMissing || node.type === "ERROR") return null
  return node.text
}

function readPatternBindings(binding: Node | null): string[] {
  if (binding === null) return []
  const destructures =
    binding.type === "object_pattern" ||
    binding.type === "array_pattern" ||
    isRepairedPattern(binding)
  if (!destructures) return []
  const out: string[] = []
  for (const node of collectPatternBindings(binding, "skip")) {
    const name = writtenText(node)
    if (name !== null) out.push(name)
  }
  return out
}

function extractParamType(param: Node): string {
  return annotationText(parameterAnnotationOf(param))
}

function readReturnType(node: Node): string[] {
  const text = annotationText(returnAnnotationOf(node))
  return text.length > 0 ? [text] : []
}

function annotationText(annotation: Node | null): string {
  if (annotation === null) return ""
  const type = firstNonCommentChild(annotation)
  return type !== null ? typeText(type) : annotation.text.replace(/^:\s*/, "").trim()
}

function parameterTypeOf(param: Node): Node | null {
  const annotation = parameterAnnotationOf(param)
  return annotation === null ? null : firstNonCommentChild(annotation)
}

function returnTypeOf(node: Node): Node | null {
  const annotation = returnAnnotationOf(node)
  return annotation === null ? null : firstNonCommentChild(annotation)
}

function parameterAnnotationOf(param: Node): Node | null {
  return param.childForFieldName("type") ?? findChild(param, "type_annotation")
}

function returnAnnotationOf(node: Node): Node | null {
  return node.childForFieldName("return_type") ?? findChild(node, "type_annotation")
}

function typeText(type: Node): string {
  return canonicalPlacedText(type)
}

function readThrows(node: Node, jsDocText: string | null): string[] {
  const seen = new Set<string>()
  const body = functionBodyOf(node)
  if (body !== null) {
    // The walk ends first, as reading a name climbs from below the `throw`.
    const throwing = [...walkDescendants(body)].filter(({ type }) => type === "throw_statement")
    for (const statement of throwing) {
      const thrown = extractThrownType(statement, node)
      if (thrown !== null) seen.add(thrown)
    }
  }
  if (jsDocText !== null) {
    for (const tag of extractJsDocThrows(jsDocText)) seen.add(tag)
  }
  return [...seen].sort(compareCodeUnit)
}

// A name the Symbol binds itself (a parameter, a `catch` clause, a local) says nothing a caller can
// rely on, and renaming one is no api change.
function extractThrownType(throwNode: Node, declaration: Node): string | null {
  const thrown = thrownValue(throwNode)
  const named = thrown === null ? null : thrownName(thrown)
  const head = named === null ? null : leadingName(named)
  if (named === null || head === null) return null
  if (head.type !== "identifier") return named.text
  const binding = bindingOf(head, head.text)
  return binding === null || !isWithin(binding.scope, declaration) ? named.text : null
}

function thrownName({ node, viaNew }: ThrownValue): Node | null {
  if (viaNew || node.type === "identifier") return node
  return node.type === "call_expression" ? node.childForFieldName("function") : null
}

// `this` and `super` read the class, which the Symbol does not bind. A chain that starts from no
// name, from a literal or `(a || b)`, names nothing a caller could look up.
function leadingName(name: Node): Node | null {
  let head: Node | null = name
  while (head !== null && !CHAIN_STARTS.has(head.type)) head = chainHead(head)
  return head
}

const CHAIN_STARTS: ReadonlySet<string> = new Set(["identifier", "this", "super"])

function chainHead(link: Node): Node | null {
  switch (link.type) {
    case "member_expression":
    case "subscript_expression":
      return link.childForFieldName("object")
    case "call_expression":
      return link.childForFieldName("function")
    case "new_expression":
      return link.childForFieldName("constructor")
    case "non_null_expression":
    case "parenthesized_expression":
      return firstNonCommentChild(link)
    default:
      return null
  }
}

function isWithin(node: Node, ancestor: Node): boolean {
  for (let cursor: Node | null = node; cursor !== null; cursor = parentOf(cursor)) {
    if (cursor.id === ancestor.id) return true
  }
  return false
}

const JSDOC_THROWS_PATTERN =
  /@(?:throws?|exception)(?![\w$])[ \t]*(?:\{([^}\n]+)\})?((?:\*+(?![*/])|(?!\n[ \t]*(?:\*[ \t]*)?@|[ \t]@[a-zA-Z])[^*])*)/g

const INLINE_LINK_PATTERN = /^@link(?:code|plain)?\s+([^\s|]+)/

const DECLARATION_PATH_PATTERN = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/

const BARE_TYPE_PATTERN = /^[A-Z][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/

function extractJsDocThrows(jsDoc: string): string[] {
  const out: string[] = []
  for (const match of jsDoc.matchAll(JSDOC_THROWS_PATTERN)) {
    const braced = match[1]?.trim()
    if (braced !== undefined) {
      const typed = braced.startsWith("@") ? linkTarget(braced) : braced
      if (typed !== null && typed.length > 0) out.push(typed)
      continue
    }
    const text = tagText(match[2] ?? "")
    if (BARE_TYPE_PATTERN.test(text)) out.push(text)
  }
  return out
}

function linkTarget(inline: string): string | null {
  const target = INLINE_LINK_PATTERN.exec(inline)?.[1]
  return target !== undefined && DECLARATION_PATH_PATTERN.test(target) ? target : null
}

function tagText(raw: string): string {
  return raw
    .split("\n")
    .map((line) => line.replace(/^\s*\*/, ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
}
