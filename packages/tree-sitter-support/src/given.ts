import type { Node } from "web-tree-sitter"

/** A name a body binds once, as its binding writes it, and the value it is given. */
export interface GivenName {
  readonly name: string
  readonly value: Node
}

// A value read through two names is as far as a reader follows, and past eight the line says little.
const LEVELS = 2
const MOST_GIVEN = 8

/**
 * What the names read in `parts` were given, each as `name = value`, and then what the names in
 * those values were: naming a condition before testing it says as much of it as writing it inline.
 */
export function givenIn(
  parts: readonly Node[],
  namesIn: (part: Node) => readonly GivenName[],
  textOf: (value: Node) => string,
): string[] {
  const given = new Map<string, string>()
  let reading = parts
  for (let level = 0; level < LEVELS; level++) {
    const values: Node[] = []
    for (const { name, value } of reading.flatMap(namesIn)) {
      const binding = `${value.id} ${name}`
      if (given.has(binding) || given.size === MOST_GIVEN) continue
      given.set(binding, `${name} = ${textOf(value)}`)
      values.push(value)
    }
    reading = values
  }
  return [...given.values()]
}
