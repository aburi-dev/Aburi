import { delta, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { symbolOf, walkOf } from "./fixtures/ctx"
import { changedSymbols, diffOfEdit } from "./fixtures/scan"

const DEFAULT = "ts:src/a.ts#<default>"

const targetsAndRules = async (source: string) => {
  const { calls, rules } = await walkOf(source, DEFAULT)
  return {
    calls: calls.map(({ target }) => target),
    rules: rules.map(({ type, line }) => `${type}@${line}`),
  }
}

describe("a default export written as an array", () => {
  it("is a const named for the default export, with no signature", async () => {
    const source = 'import { index } from "./routes"\n\nexport default [\n  index("home.tsx"),\n]\n'

    expect(await symbolOf(source, DEFAULT)).toMatchObject({
      kind: "const",
      visibility: "public",
      signature: null,
      derivedBy: ["export-default"],
      source: { startLine: 3, endLine: 5 },
    })
  })

  it.each([
    ["written bare", "export default [a(), () => b()]"],
    ["behind `satisfies`", "export default [a(), () => b()] satisfies unknown[]"],
    ["behind `as` and parentheses", "export default ([a(), () => b()] as unknown[])"],
  ])("walks what it holds and each function that is an element, %s", async (_label, source) => {
    expect(await targetsAndRules(source)).toEqual({ calls: ["a", "b"], rules: [] })
  })

  it("declares the value it holds where that is data alone, as a binding does", async () => {
    expect(await targetsAndRules('export default ["admin", "user"]')).toEqual({
      calls: [],
      rules: ["value@1"],
    })
  })
})

describe("diff — a default export written as an array", () => {
  const workspace = useScratchWorkspace("default-array")

  it.each([
    [
      "a guard added to a function it holds",
      "export default [(user) => {\n  greet(user)\n}]\n",
      "export default [(user) => {\n  if (!user) throw new Error()\n  greet(user)\n}]\n",
      { logicChanged: true, syntaxChanged: true },
    ],
    [
      "an argument of a call it holds",
      'export default [route("a", "x.ts")]\n',
      'export default [route("b", "x.ts")]\n',
      { syntaxChanged: true },
    ],
  ])("reports %s as a change of the default export", async (_label, before, after, axes) => {
    const diff = await diffOfEdit(workspace, "src/a.ts", before, after)

    expect(diff.summary).toMatchObject({ added: 0, removed: 0, changed: 1 })
    expect(changedSymbols(diff)).toMatchObject([{ name: "<default>", ...delta(axes) }])
  })
})
