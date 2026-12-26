import { unwrapValue } from "@aburi/core"
import { type PassedReading, passedReferencesIn } from "@aburi/tree-sitter-support"
import type { PassedReference } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { firstNonCommentChild } from "./ast-helpers"
import { handedOver, readReference } from "./callee"

/**
 * The names and member paths a call or an element's attribute is handed where a function could be
 * written in place: an argument, an entry of an object or an array in one, either side of a choice,
 * and what a `bind` binds.
 */
export function passedReferences(node: Node): PassedReference[] {
  return passedReferencesIn(valuesHanded(node), READING)
}

const READING: PassedReading = {
  within: (value) => choicesIn(unwrapValue(value)),
  read: (value) => readReference(unwrapValue(value)),
}

function valuesHanded(node: Node): Node[] {
  if (node.type === "jsx_attribute") {
    const value = node.namedChildren.at(-1)
    const expression = value?.type === "jsx_expression" ? firstNonCommentChild(value) : null
    return expression === null ? [] : [expression]
  }
  const handed = handedOver(node)
  if (handed === null || TAKES_BACK.has(handed.to.slice(handed.to.lastIndexOf(".") + 1))) return []
  return handed.values
}

// These are handed a function so that it no longer runs.
const TAKES_BACK: ReadonlySet<string> = new Set(["off", "removeEventListener", "removeListener"])

function choicesIn(value: Node): Node[] | null {
  const fields = (...names: readonly string[]): Node[] =>
    names.flatMap((name) => value.childForFieldName(name) ?? [])
  switch (value.type) {
    case "object":
      return value.namedChildren.flatMap((entry) => {
        if (entry?.type === "shorthand_property_identifier") return [entry]
        return entry?.type === "pair" ? (entry.childForFieldName("value") ?? []) : []
      })
    case "array":
      return value.namedChildren.filter((element) => element !== null)
    case "ternary_expression":
      return fields("consequence", "alternative")
    case "binary_expression":
      return LOGICAL.has(value.childForFieldName("operator")?.type ?? "")
        ? fields("left", "right")
        : []
    case "call_expression":
      return boundBy(value)
    default:
      return null
  }
}

const LOGICAL: ReadonlySet<string> = new Set(["&&", "||", "??"])

/** `this.run` of `this.run.bind(this)`. */
function boundBy(call: Node): Node[] {
  const callee = call.childForFieldName("function")
  if (callee?.type !== "member_expression") return []
  const object = callee.childForFieldName("object")
  return object !== null && callee.childForFieldName("property")?.text === "bind" ? [object] : []
}
