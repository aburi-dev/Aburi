import type { PassedReference } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { Unread } from "./unread"

/** How a language writes a function where a call is handed one. */
export interface PassedReading {
  /** What a literal holds, an array's elements or an object's values; null for any other value. */
  readonly elements: (value: Node) => readonly Node[] | null
  /** What a value is one of, a choice's sides, or is written around; null for any other value. */
  readonly sides: (value: Node) => readonly Node[] | null
  /** What is unpacked where it is written, `xs` of `...xs`; null for any other value. */
  readonly unpacked: (value: Node) => Node | null
  /** The name or member path a value is. */
  readonly read: (value: Node) => PassedReference | null
}

interface Handed {
  readonly value: Node
  /** Whether the value is itself handed, and not only what it holds. */
  readonly whole: boolean
}

/** The names and member paths in the values a call is handed, in the order written. */
export function passedReferencesIn(
  handed: readonly Node[],
  { elements, sides, unpacked, read }: PassedReading,
): PassedReference[] {
  const passed: PassedReference[] = []
  const each = (values: readonly Node[], whole: boolean): Handed[] =>
    values.map((value) => ({ value, whole }))
  const unread = new Unread(each(handed, true))
  for (const { value, whole } of unread) {
    const held = elements(value)
    if (held !== null) {
      unread.add(each(held, true))
      continue
    }
    const spread = unpacked(value)
    if (spread !== null) {
      unread.add(each([spread], false))
      continue
    }
    const inner = sides(value)
    if (inner !== null) {
      unread.add(each(inner, whole))
      continue
    }
    const reference = whole ? read(value) : null
    if (reference !== null) passed.push(reference)
  }
  return passed
}
