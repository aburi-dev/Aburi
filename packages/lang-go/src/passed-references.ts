import {
  type PassedReading,
  passedReferencesIn,
  throughParentheses,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import type { PassedReference } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { argumentsOf, isRecordedCall, readReference } from "./calls"

/**
 * The names and selectors a call is handed where a function literal could be written in place: an
 * argument, a value of a composite literal in one, and what a conversion converts.
 */
export function passedReferences(call: Node): PassedReference[] {
  return passedReferencesIn(argumentsOf(call), READING)
}

const READING: PassedReading = {
  within: (value) => valuesWithin(throughParentheses(value)),
  read: (value) => readReference(throughParentheses(value)),
}

function valuesWithin(value: Node): readonly Node[] | null {
  switch (value.type) {
    case "call_expression":
    case "type_conversion_expression":
      return isRecordedCall(value) ? [] : argumentsOf(value)
    case "unary_expression":
    case "literal_element":
      return writtenChildren(value)
    case "composite_literal":
      return [value.childForFieldName("body")].filter((body) => body !== null)
    case "literal_value":
      return writtenChildren(value)
    case "keyed_element":
      return writtenChildren(value).slice(-1)
    default:
      return null
  }
}
