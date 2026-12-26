import { describe, expect, it } from "vitest"
import { type Signature, typeByPosition } from "../src"

const signature: Signature = {
  inputs: [
    { name: "cb", type: "(x: A) => B" },
    { name: "a", type: "A" },
  ],
  outputs: [],
  throws: [],
  async: false,
  generator: false,
  typeParameters: [],
  positionalTypes: [{ type: "(x: A) => B", positional: "(#1.0: A) => B" }],
}

describe("typeByPosition", () => {
  it("reads a type without its names where the signature says how, and as written elsewhere", () => {
    expect(signature.inputs.map(({ type }) => typeByPosition(signature, type))).toEqual([
      "(#1.0: A) => B",
      "A",
    ])
  })

  it("reads every type as written where the signature names no parameter in one", () => {
    const { positionalTypes: _, ...unnamed } = signature

    expect(typeByPosition(unnamed, "(x: A) => B")).toBe("(x: A) => B")
  })
})
