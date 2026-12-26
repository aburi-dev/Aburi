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
 * The paths a call is handed where a closure could be written in place: an argument, an element of
 * an array or a tuple in one, a field of a struct literal, and what `&` borrows or a variant holds.
 * A macro's arguments are tokens, which name nothing.
 */
export function passedReferences(call: Node): PassedReference[] {
  return call.type === "macro_invocation" ? [] : passedReferencesIn(argumentsOf(call), READING)
}

const READING: PassedReading = {
  within: (value) => valuesWithin(throughParentheses(value)),
  read: (value) => readReference(throughParentheses(value)),
}

function valuesWithin(value: Node): readonly Node[] | null {
  switch (value.type) {
    case "array_expression":
    case "tuple_expression":
    case "reference_expression":
    case "shorthand_field_initializer":
      return writtenChildren(value)
    case "call_expression":
      return isRecordedCall(value) ? [] : argumentsOf(value)
    case "struct_expression":
      return [value.childForFieldName("body")].filter((body) => body !== null)
    case "field_initializer_list":
      return writtenChildren(value)
    case "field_initializer":
      return [value.childForFieldName("value")].filter((held) => held !== null)
    default:
      return null
  }
}
