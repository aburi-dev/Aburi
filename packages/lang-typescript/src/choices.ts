import { unwrapValue } from "@aburi/core"
import { oncePerNode, Unread } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { constantNamedBy, valueTypeOf } from "./receiver-type"
import { typedTagSplitReading } from "./typed-tag"

/** The operands or the branches a value is chosen from; null for a value that is no such choice. */
export function writtenSides(value: Node): Node[] | null {
  if (value.type === "ternary_expression") return sidesAt(value, ["consequence", "alternative"])
  if (value.type !== "binary_expression" || typedTagSplitReading(value) !== null) return null
  const operands = OPERANDS.get(value.childForFieldName("operator")?.type ?? "")
  return operands === undefined ? null : sidesAt(value, operands)
}

// `ready && save` is `save` wherever it is a function, since `ready` is its value only when falsy.
const OPERANDS: ReadonlyMap<string, readonly string[]> = new Map([
  ["&&", ["right"]],
  ["||", ["left", "right"]],
  ["??", ["left", "right"]],
])

const sidesAt = (value: Node, fields: readonly string[]): Node[] =>
  fields.flatMap((field) => value.childForFieldName(field) ?? [])

/** As many as a call is read on: a longer choice is of data, and each is asked of every plugin. */
const SIDES_READ = 8

/**
 * What a value is chosen from, choices among it included, in the order written: `trx` and `db` for
 * `trx ?? db`, and for the name of a `const` it initializes that nothing annotates. None for any
 * other value.
 */
export function chosenFrom(value: Node): readonly Node[] {
  const choice = choiceOf(value)
  return choice === null ? [] : sidesOfChoice(choice)
}

const sidesOfChoice = oncePerNode((choice): readonly Node[] => {
  const sides: Node[] = []
  // Two that name each other are read once.
  const read = new Set<number>()
  const unread = new Unread([choice])
  for (const each of unread) {
    const within = choiceOf(each)
    if (within === null) sides.push(unwrapValue(each))
    else if (!read.has(within.id)) {
      read.add(within.id)
      unread.add(writtenSides(within) ?? [])
    }
    if (sides.length === SIDES_READ) break
  }
  return sides
})

function choiceOf(value: Node): Node | null {
  const written = unwrapValue(value)
  if (writtenSides(written) !== null) return written
  const held =
    written.type !== "identifier" || valueTypeOf(written) !== null ? null : constantNamedBy(written)
  const chosen = held === null ? null : unwrapValue(held)
  return chosen === null || writtenSides(chosen) === null ? null : chosen
}
