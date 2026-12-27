import type { Node } from "web-tree-sitter"
import { oncePerNode } from "./once"

/** A name a body binds once, as its binding writes it, and the value it is given. */
export interface GivenName {
  readonly name: string
  readonly value: Node
}

/** How a language reads what the names of a condition were given. */
export interface GivenReading {
  /** The names `part` reads, in the order written. */
  readonly namesIn: (part: Node) => Iterable<Node>
  readonly textOf: (value: Node) => string
}

// A value read through two names is as far as a reader follows, and past eight the line says little.
const LEVELS = 2
const MOST_GIVEN = 8

// A rule's text is cut at 120 characters, which hold no more names than that.
const MOST_NAMES_READ = 120

/**
 * Reads what the names in `parts` were given, each as `name = value`, and then what the names in
 * those values were: naming a condition before testing it says as much of it as writing it inline.
 * Any number of conditions may rest on one long value, so each value is read once.
 */
export function givenReader({
  namesIn,
  textOf,
}: GivenReading): (parts: readonly Node[], givenTo: (use: Node) => GivenName | null) => string[] {
  const namesOnce = oncePerNode((part) => firstOf(namesIn(part)))
  const textOnce = oncePerNode(textOf)
  return (parts, givenTo) => {
    const given = new Map<string, string>()
    let reading = parts
    for (let level = 0; level < LEVELS; level++) {
      const values: Node[] = []
      for (const use of reading.flatMap(namesOnce)) {
        const read = givenTo(use)
        if (read === null) continue
        const { name, value } = read
        const binding = `${value.id} ${name}`
        if (given.has(binding) || given.size === MOST_GIVEN) continue
        given.set(binding, `${name} = ${textOnce(value)}`)
        values.push(value)
      }
      reading = values
    }
    return [...given.values()]
  }
}

function firstOf(names: Iterable<Node>): readonly Node[] {
  const first: Node[] = []
  for (const name of names) {
    first.push(name)
    if (first.length === MOST_NAMES_READ) break
  }
  return first
}
