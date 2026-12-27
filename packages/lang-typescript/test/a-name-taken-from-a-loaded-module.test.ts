import { describe, expect, it } from "vitest"
import { importsOf, namesOf, walkOf } from "./fixtures/ctx"

const PATH = "src/a.js"

describe("a name a module takes from one it loads", () => {
  it.each([
    ["the module object", 'const m = require("./m")'],
    ["a property of it", 'const R = require("./m").Router'],
    ["a destructured name", 'const { a, b: c } = require("./m")'],
    ["an awaited `import()`", 'const { a } = await import("./m")'],
    ["one of a `var`'s declarators", 'var m = require("./m"), n = require("./n")'],
  ])("is an import and no Symbol — %s", async (_label, source) => {
    expect(await namesOf(source, PATH)).toEqual([])
    expect((await importsOf(source, PATH)).imports).not.toEqual([])
  })

  it.each([
    ["exported in front", 'export const { a } = require("./m")', ["a"]],
    ["exported by a clause", 'const { a, b } = require("./m")\nexport { a }', ["a"]],
    ["exported by default", 'const m = require("./m")\nexport default m', ["m"]],
    ["assigned to an export", 'const { a, b } = require("./m")\nexports.a = a', ["a"]],
    ["assigned to `module.exports`", 'const m = require("./m")\nmodule.exports = m', ["m"]],
    ["given a default", 'const { a = 1, b: { c } = {} } = require("./m")', ["a", "c"]],
    ["given a type", 'const m: Strict = require("./m")', ["m"]],
    ["left by the others", 'const { a, ...rest } = require("./m")', ["rest"]],
    ["read off what the module gives", 'const app = require("./m")()', ["app"]],
    ["taken in a function", 'function f() { const m = require("./m"); m() }', ["f"]],
    ["declared beside one", 'const m = require("./m"), limit = 5', ["limit"]],
  ])("keeps its Symbol where it is %s", async (_label, source, names) => {
    const own = (await namesOf(source, PATH)).filter((name) => name !== "<module>")

    expect(own).toEqual(names)
  })

  it("is no result of a call to what is called on it, where the module takes it", async () => {
    const source = [
      'const m = require("./m")',
      'const made = require("./m")()',
      "export function f() {",
      "  m.run()",
      "  m()",
      "  made.run()",
      '  const own = require("./m")',
      "  own.run()",
      "}",
    ].join("\n")
    const { calls } = await walkOf(source, "ts:src/a.ts#f")
    const makers = calls.map(({ target, receiverCall, calleeCall }) => [
      target,
      (receiverCall ?? calleeCall)?.target,
    ])

    expect(makers).toEqual([
      ["m.run", undefined],
      ["m", undefined],
      ["made.run", "require"],
      ["require", undefined],
      ["own.run", "require"],
    ])
  })
})
