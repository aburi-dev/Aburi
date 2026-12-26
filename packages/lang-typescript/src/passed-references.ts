import { chainCalls } from "@aburi/core"
import { type PassedReading, passedReferencesIn } from "@aburi/tree-sitter-support"
import type { PassedReference, SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { bodyNodesOf, firstNonCommentChild } from "./ast-helpers"
import { wrappedArguments } from "./call-symbols"
import { handedOver, isReference, readReference } from "./callee"
import { valuePastAssertions } from "./typed-tag"

/**
 * The names and member paths a call or an element is handed where a function could be written in
 * place: an argument, an entry of an object or an array in one, a side of a choice that is its
 * value, what one of these spreads and what a `bind` binds. Those of the arguments in `leftOut` are
 * not read.
 */
export function passedReferences(
  node: Node,
  leftOut: ReadonlySet<number> = NONE,
): PassedReference[] {
  return referencesIn(valuesHanded(node).filter((value) => !leftOut.has(value.id)))
}

const NONE: ReadonlySet<number> = new Set()

/**
 * The names handed directly to the calls that make a value of the functions they are handed, where
 * a function written in place would be a body of the value.
 */
export function wrappedNames(value: Node): Node[] {
  return wrappedArguments(value).filter((argument) => {
    const held = heldValue(argument)
    return isReference(held) || boundBy(held).length > 0
  })
}

/** The references the calls around a Symbol's bodies are handed, where the walk reads the bodies alone. */
export function referencesBeside(symbol: SymbolCandidate<Node>): PassedReference[] {
  const { kind, fullNode } = symbol
  if (kind === "method") {
    const value =
      fullNode.type === "public_field_definition" ? fullNode.childForFieldName("value") : null
    return value === null ? [] : referencesIn(wrappedNames(value))
  }
  const walked = kind !== "call" || bodyNodesOf(symbol).some(({ id }) => id === fullNode.id)
  return walked ? [] : chainCalls(fullNode).flatMap((call) => passedReferences(call))
}

/** `passed` with each reference marked whose function a variable holds the wrapper of. */
export function markWrapped(
  passed: readonly PassedReference[],
  { kind, bodyNode }: SymbolCandidate<Node>,
): PassedReference[] {
  const names = kind === "const" && bodyNode !== null ? wrappedNames(heldBy(bodyNode)) : []
  const wrapped = new Set(referencesIn(names).map(writtenAt))
  return passed.map((reference) =>
    wrapped.has(writtenAt(reference)) ? { ...reference, wrapped: true } : reference,
  )
}

function writtenAt({ line, target }: PassedReference): string {
  return `${line} ${target}`
}

// The value of a default export is held by the statement that exports it.
function heldBy(body: Node): Node {
  if (body.type === "assignment_expression") return body.childForFieldName("right") ?? body
  return body.type === "export_statement"
    ? (body.childForFieldName("value") ?? firstNonCommentChild(body) ?? body)
    : body
}

function referencesIn(values: readonly Node[]): PassedReference[] {
  return passedReferencesIn(values, READING)
}

const READING: PassedReading = {
  elements: (value) => elementsOf(heldValue(value)),
  sides: (value) => sidesOf(heldValue(value)),
  unpacked: (value) => (value.type === "spread_element" ? firstNonCommentChild(value) : null),
  read: (value) => readReference(heldValue(value)),
}

// `parse<number>` is `parse`, as a call of it is.
function heldValue(value: Node): Node {
  let held = valuePastAssertions(value)
  while (held.type === "instantiation_expression") {
    const instantiated = firstNonCommentChild(held)
    if (instantiated === null) break
    held = valuePastAssertions(instantiated)
  }
  return held
}

function valuesHanded(node: Node): Node[] {
  if (node.type === "jsx_expression") {
    const expression = firstNonCommentChild(node)
    return expression === null ? [] : [expression]
  }
  const handed = handedOver(node)
  if (handed === null || TAKES_BACK.has(handed.to.slice(handed.to.lastIndexOf(".") + 1))) return []
  return handed.values
}

// These are handed a function so that it no longer runs.
const TAKES_BACK: ReadonlySet<string> = new Set([
  "off",
  "removeEventListener",
  "removeListener",
  "unsubscribe",
])

function elementsOf(value: Node): Node[] | null {
  if (value.type === "array") return value.namedChildren.filter((element) => element !== null)
  if (value.type !== "object") return null
  return value.namedChildren.flatMap((entry) => {
    if (entry?.type === "pair") return entry.childForFieldName("value") ?? []
    return entry?.type === "shorthand_property_identifier" || entry?.type === "spread_element"
      ? [entry]
      : []
  })
}

function sidesOf(value: Node): Node[] | null {
  const fields = (...names: readonly string[]): Node[] =>
    names.flatMap((name) => value.childForFieldName(name) ?? [])
  switch (value.type) {
    case "ternary_expression":
      return fields("consequence", "alternative")
    case "binary_expression":
      return fields(...(VALUE_SIDES.get(value.childForFieldName("operator")?.type ?? "") ?? []))
    case "sequence_expression":
      return value.namedChildren.filter((written) => written !== null).slice(-1)
    case "call_expression":
      return boundBy(value)
    default:
      return null
  }
}

// `ready && save` is `save` wherever it is a function, since `ready` is its value only when falsy.
const VALUE_SIDES: ReadonlyMap<string, readonly string[]> = new Map([
  ["&&", ["right"]],
  ["||", ["left", "right"]],
  ["??", ["left", "right"]],
])

/** `this.run` of `this.run.bind(this)`. */
function boundBy(value: Node): Node[] {
  const callee = value.type === "call_expression" ? value.childForFieldName("function") : null
  if (callee?.type !== "member_expression") return []
  const object = callee.childForFieldName("object")
  return object !== null && callee.childForFieldName("property")?.text === "bind" ? [object] : []
}
