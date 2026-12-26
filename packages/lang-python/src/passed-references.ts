import {
  type PassedReading,
  passedReferencesIn,
  throughParentheses,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import type { PassedReference } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { readCallee, readReference, valuesHanded } from "./calls"

/**
 * The names and attributes a call is handed where a `lambda` could be written in place: an argument,
 * an element of a display in one, and either side of a choice.
 */
export function passedReferences(call: Node): PassedReference[] {
  const name = readCallee(call)?.segments.at(-1)
  return name === undefined || TAKES_BACK.has(name)
    ? []
    : passedReferencesIn(valuesHanded(call), READING)
}

const READING: PassedReading = {
  within: (value) => choicesIn(throughParentheses(value)),
  read: (value) => readReference(throughParentheses(value)),
}

// These are handed a function so that it no longer runs.
const TAKES_BACK: ReadonlySet<string> = new Set(["off", "remove_listener", "unregister"])

function choicesIn(value: Node): readonly Node[] | null {
  switch (value.type) {
    case "list":
    case "set":
    case "tuple":
    case "boolean_operator":
      return writtenChildren(value)
    case "conditional_expression": {
      const [whenTrue, , whenFalse] = writtenChildren(value)
      return [whenTrue, whenFalse].filter((side) => side !== undefined)
    }
    case "dictionary":
      return writtenChildren(value).flatMap((entry) =>
        entry.type === "pair" ? (entry.childForFieldName("value") ?? []) : [],
      )
    default:
      return null
  }
}
