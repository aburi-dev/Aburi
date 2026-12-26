import type { PassedReference } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { Unread } from "./unread"

/** How a language writes a function where a call is handed one. */
export interface PassedReading {
  /** What a value is written around, an array's elements or a choice's; null for any other value. */
  readonly within: (value: Node) => readonly Node[] | null
  /** The name or member path a value is. */
  readonly read: (value: Node) => PassedReference | null
}

/** The names and member paths in the values a call is handed, in the order written. */
export function passedReferencesIn(
  handed: readonly Node[],
  { within, read }: PassedReading,
): PassedReference[] {
  const passed: PassedReference[] = []
  const unread = new Unread(handed)
  for (const value of unread) {
    const inner = within(value)
    if (inner !== null) unread.add(inner)
    else {
      const reference = read(value)
      if (reference !== null) passed.push(reference)
    }
  }
  return passed
}
