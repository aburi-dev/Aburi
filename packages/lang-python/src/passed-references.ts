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
 * an element of a display in one, a side of a choice that is its value, and what `*` and `**` unpack.
 */
export function passedReferences(call: Node): PassedReference[] {
  const name = readCallee(call)?.segments.at(-1)
  return name === undefined || TAKES_BACK.has(name)
    ? []
    : passedReferencesIn(valuesHanded(call), READING)
}

const READING: PassedReading = {
  elements: (value) => elementsOf(throughParentheses(value)),
  sides: (value) => sidesOf(throughParentheses(value)),
  unpacked: (value) => (UNPACKINGS.has(value.type) ? (writtenChildren(value)[0] ?? null) : null),
  read: (value) => readReference(throughParentheses(value)),
}

const UNPACKINGS: ReadonlySet<string> = new Set(["dictionary_splat", "list_splat"])

// These are handed a function so that it no longer runs.
const TAKES_BACK: ReadonlySet<string> = new Set([
  "disconnect",
  "off",
  "remove",
  "remove_done_callback",
  "remove_listener",
  "unregister",
  "unsubscribe",
])

function elementsOf(value: Node): readonly Node[] | null {
  switch (value.type) {
    case "list":
    case "set":
    case "tuple":
      return writtenChildren(value)
    case "dictionary":
      return writtenChildren(value).flatMap((entry) =>
        entry.type === "pair" ? (entry.childForFieldName("value") ?? []) : [entry],
      )
    default:
      return null
  }
}

function sidesOf(value: Node): readonly Node[] | null {
  switch (value.type) {
    // `ready and save` is `save` wherever it is a function, since `ready` is its value only when falsy.
    case "boolean_operator":
      return writtenChildren(value).slice(
        value.childForFieldName("operator")?.type === "and" ? -1 : 0,
      )
    case "conditional_expression": {
      const [whenTrue, , whenFalse] = writtenChildren(value)
      return [whenTrue, whenFalse].filter((side) => side !== undefined)
    }
    case "named_expression":
      return writtenChildren(value).slice(-1)
    default:
      return null
  }
}
