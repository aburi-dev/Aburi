import { GENERATED_DEPTH } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { type Descent, descend, resultOf } from "../src/index"

interface Nested {
  readonly name: string
  readonly below: readonly Nested[]
}

const leaf = (name: string): Nested => ({ name, below: [] })

function* namesOf(at: Nested, names: string[]): Descent {
  names.push(at.name)
  for (const below of at.below) yield namesOf(below, names)
  names.push(`/${at.name}`)
}

function* depthOf(at: Nested): Descent<number> {
  let deepest = 0
  for (const below of at.below) deepest = Math.max(deepest, yield* resultOf(depthOf(below)))
  return deepest + 1
}

describe("descend", () => {
  it("runs each walk a walk yields to its end before the walk goes on", () => {
    const names: string[] = []
    descend(namesOf({ name: "a", below: [{ name: "b", below: [leaf("c")] }, leaf("d")] }, names))

    expect(names).toEqual(["a", "b", "c", "/c", "/b", "d", "/d", "/a"])
  })

  it("gives what a walk returns, and a walk what the one it yields returns", () => {
    expect(
      descend(depthOf({ name: "a", below: [leaf("b"), { name: "c", below: [leaf("d")] }] })),
    ).toBe(3)
  })

  it("goes as deep as generated code nests", () => {
    let nested = leaf("innermost")
    for (let depth = 1; depth < GENERATED_DEPTH; depth++)
      nested = { name: "around", below: [nested] }

    expect(descend(depthOf(nested))).toBe(GENERATED_DEPTH)
  })

  it("throws what a walk below throws", () => {
    function* around(depth: number): Descent {
      if (depth === 0) throw new Error("unreadable")
      yield around(depth - 1)
    }

    expect(() => descend(around(2))).toThrow("unreadable")
  })
})
