import { argumentsOf, isRecordedCall, readReference } from "@aburi/rust-support"
import {
  type PassedReading,
  passedReferencesIn,
  throughParentheses,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import type { PassedReference } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { branchTails } from "./branch-tails"

/**
 * The paths a call is handed where a closure could be written in place: an argument, an element of
 * an array or a tuple in one, a field of a struct literal, what `&` borrows, `as` casts or a variant
 * holds, and what each way through a branch gives.
 * A macro's arguments are tokens, which name nothing.
 */
export function passedReferences(call: Node): PassedReference[] {
  return call.type === "macro_invocation" ? [] : passedReferencesIn(argumentsOf(call), READING)
}

const READING: PassedReading = {
  elements: (value) => elementsOf(throughParentheses(value)),
  sides: (value) => valuesWithin(throughParentheses(value)),
  unpacked: () => null,
  read: (value) => readReference(throughParentheses(value)),
}

function elementsOf(value: Node): readonly Node[] | null {
  switch (value.type) {
    case "array_expression":
    case "tuple_expression":
      return writtenChildren(value)
    case "struct_expression": {
      const body = value.childForFieldName("body")
      return body === null ? [] : writtenChildren(body)
    }
    default:
      return null
  }
}

function valuesWithin(value: Node): readonly Node[] | null {
  switch (value.type) {
    case "reference_expression":
    case "shorthand_field_initializer":
      return writtenChildren(value)
    case "call_expression":
      return isRecordedCall(value) ? [] : argumentsOf(value)
    case "field_initializer":
    case "type_cast_expression":
      return [value.childForFieldName("value")].filter((held) => held !== null)
    default:
      return branchTails(value)
  }
}
