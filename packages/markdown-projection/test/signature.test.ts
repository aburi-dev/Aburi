import { sig } from "@aburi/test-support"
import type { Signature } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { signatureLine } from "../src"
import { formatInput } from "../src/format"

describe("formatInput", () => {
  it.each([
    [{ name: "a", type: "string" }, "a: string"],
    [{ name: "a", type: "string", optional: true }, "a?: string"],
    [{ name: "limit", type: "", optional: true }, "limit?"],
    [{ name: "ids", type: "string[]", rest: true }, "...ids: string[]"],
    [{ name: "args", type: "", rest: true }, "...args"],
    [{ name: "x", type: "" }, "x"],
    [
      { name: "repo", type: "Repo", modifiers: ["private", "readonly"] },
      "private readonly repo: Repo",
    ],
    [
      { name: "id", type: "string", decorators: ['Param("id")'], modifiers: ["public"] },
      '@Param("id") public id: string',
    ],
    [{ name: "dto", type: "", optional: true, decorators: ["Body()"] }, "@Body() dto?"],
  ])("prints %j as %j", (input, expected) => {
    expect(formatInput(input)).toBe(expected)
  })
})

describe("signatureLine", () => {
  it.each<[string, Partial<Signature>, string]>([
    [
      "optional and rest inputs in TypeScript's spelling",
      {
        inputs: [
          { name: "a", type: "string", optional: true },
          { name: "ids", type: "string[]", rest: true },
        ],
      },
      "`(a?: string, ...ids: string[]): void`",
    ],
    ["no outputs as nothing after the inputs, not as void", { outputs: [] }, "`()`"],
    ["several outputs as a union", { outputs: ["A", "B"] }, "`(): A | B`"],
    ["type parameters ahead of the inputs", { typeParameters: ["T", "U"] }, "`<T,U>(): void`"],
    [
      "what it throws after the code span, each type in a span of its own",
      { throws: ["NotFound", "Denied"] },
      "`(): void` throws `NotFound`, `Denied`",
    ],
    [
      "how it takes the value it is called on",
      { receiver: "&mut self", throws: ["Denied"], async: true },
      "`(): void` throws `Denied` receiver `&mut self` ⚡async",
    ],
    [
      "async and generator as badges",
      { async: true, generator: true },
      "`(): void` ⚡async *generator*",
    ],
  ])("writes %s", (_, overrides, line) => {
    expect(signatureLine(sig(overrides))).toBe(line)
  })

  it.each([null, undefined])("writes nothing for a %s signature", (signature) => {
    expect(signatureLine(signature)).toBeNull()
  })
})
