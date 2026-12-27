import { argumentsOf, isRecordedCall, readReference } from "@aburi/go-support"
import {
  type PassedReading,
  passedReferencesIn,
  throughParentheses,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import type { PassedReference } from "@aburi/types"
import type { Node } from "web-tree-sitter"

/**
 * The names and selectors a call is handed where a function literal could be written in place: an
 * argument, a value of a composite literal in one, what a conversion converts and what `...` spreads.
 */
export function passedReferences(call: Node): PassedReference[] {
  return passedReferencesIn(argumentsOf(call), READING)
}

const READING: PassedReading = {
  elements: (value) => elementsOf(throughParentheses(value)),
  sides: (value) => valuesWithin(throughParentheses(value)),
  unpacked: (value) =>
    value.type === "variadic_argument" ? (writtenChildren(value)[0] ?? null) : null,
  read: (value) => readReference(throughParentheses(value)),
}

function elementsOf(value: Node): readonly Node[] | null {
  switch (value.type) {
    case "composite_literal": {
      const body = value.childForFieldName("body")
      return body === null ? [] : writtenChildren(body)
    }
    // A literal inside another may leave out its type.
    case "literal_value":
      return writtenChildren(value)
    default:
      return null
  }
}

function valuesWithin(value: Node): readonly Node[] | null {
  switch (value.type) {
    case "call_expression":
    case "type_conversion_expression":
      return isRecordedCall(value) ? [] : argumentsOf(value)
    case "unary_expression":
    case "literal_element":
      return writtenChildren(value)
    case "keyed_element":
      return writtenChildren(value).slice(-1)
    default:
      return null
  }
}
