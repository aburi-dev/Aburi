import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { callsOf, idsOf, normalizedOf, symbolOf, symbolsOf } from "./fixtures/ctx"
import { diffOfEdit } from "./fixtures/scan"

const FILE = "src/a.js"
const id = (name: string) => `ts:${FILE}#${name}`

const namesOf = async (source: string, file: string = FILE): Promise<string[]> =>
  (await idsOf(source, file)).map((each) => each.slice(each.indexOf("#") + 1))

describe("a function or a class assigned to a member at a file's top level is a Symbol", () => {
  it.each([
    ["an object's member", "res.send = function send(body) { q(body) }", ["res.send"]],
    ["an arrow", "res.send = (body) => q(body)", ["res.send"]],
    ["a generator", "res.rows = function* () { yield q() }", ["res.rows"]],
    ["a nested member", "app.locals.format = () => q()", ["app.locals.format"]],
    ["a prototype's member", "Foo.prototype.run = function () { q() }", ["Foo.prototype.run"]],
    ["a quoted member", 'res["send"] = function () { q() }', ["res.send"]],
    ["a wrapped value", "res.send = (function () { q() })", ["res.send"]],
    ["`exports`", "exports.parse = function () { q() }", ["exports.parse"]],
    ["`module.exports`' member", "module.exports.parse = () => q()", ["module.exports.parse"]],
    ["a class", "exports.Repo = class { find() { q() } }", ["exports.Repo", "exports.Repo.find"]],
    [
      "a class's static side",
      "class Foo { bar() { q() } }\nFoo.bar = function () { q() }",
      ["Foo", "Foo.bar", "Foo::bar"],
    ],
    [
      "a class a binding holds",
      "const Foo = class { bar() { q() } }\nFoo.bar = function () { q() }",
      ["Foo", "Foo.bar", "Foo::bar"],
    ],
    [
      "`module.exports`, under the function's name",
      "module.exports = function run() { q() }",
      ["run"],
    ],
    ["`module.exports`, anonymous", "module.exports = () => q()", ["<default>"]],
    [
      "`module.exports`, under a name the file declares",
      "const run = 1\nmodule.exports = function run() { q() }",
      ["<default>", "run"],
    ],
    [
      "`module.exports`, under the class's name",
      "module.exports = class Repo { find() { q() } }",
      ["Repo", "Repo.find"],
    ],
    [
      "`module.exports`, an anonymous class, whose members have no name",
      "module.exports = class { find() { q() } }",
      ["<default>"],
    ],
    ["two members, under the first", "res.set = res.header = function () { q() }", ["res.set"]],
    ["a member and a name", "handler = res.send = function () { q() }", ["res.send"]],
    [
      "the module's value, whichever comes first",
      "exports.run = module.exports = function run() { q() }",
      ["run"],
    ],
  ])("%s", async (_label, source, names) => {
    expect(await namesOf(source)).toEqual(names)
  })

  it("names a member read through a type assertion", async () => {
    expect(await namesOf("(window as any).run = () => q()", "src/a.ts")).toEqual(["window.run"])
  })

  it.each([
    ["an object", "module.exports = { run() { q() } }"],
    ["a call's result", "exports.run = withAuth(function () { q() })"],
    ["a name", "exports.run = run"],
    ["a computed member", "handlers[name] = function () { q() }"],
    ["a member beside a computed one", "handlers[nameOf()] = exports.run = function () { q() }"],
    ["a member of a call's result", "getApp().run = function () { q() }"],
    ["a member of `this`", "this.run = function () { q() }"],
    ["a name nothing declares", "run = function () { q() }"],
    ["a member only where one is missing", "exports.run ??= function () { q() }"],
    ["one of two in a sequence", "exports.a = () => q(), exports.b = () => q()"],
    ["a member in a condition", "if (ok) exports.run = function () { q() }"],
    ["a member in a block", "{ exports.run = function () { q() } }"],
    ["a member in an invoked function", "(function () { exports.run = function () { q() } })()"],
  ])("leaves %s to <module>", async (_label, source) => {
    expect(await namesOf(source)).toEqual(["<module>"])
  })

  it("folds a member assigned twice into one Symbol", async () => {
    const source = "exports.run = () => first()\nexports.run = () => second()"

    expect(await namesOf(source)).toEqual(["exports.run"])
    expect(await callsOf(source, id("exports.run"), FILE)).toEqual(["first", "second"])
  })

  it("puts the body's calls on the member, and leaves the other statements to <module>", async () => {
    const source = "setup()\nres.send = function (body) { this.end(encode(body)) }"

    expect(await callsOf(source, id("res.send"), FILE)).toEqual(["this.end", "encode"])
    expect(await callsOf(source, id("<module>"), FILE)).toEqual(["setup"])
  })

  it("reads the signature with the JSDoc above the statement, and ranges over the statement", async () => {
    const symbol = await symbolOf(
      "/**\n * @throws {RangeError}\n */\nres.set =\nres.header = async function header(field) {\n  q()\n}",
      id("res.set"),
      FILE,
    )

    expect(symbol.signature).toMatchObject({ async: true, throws: ["RangeError"] })
    expect(symbol.signature?.inputs.map((input) => input.name)).toEqual(["field"])
    expect([symbol.source.startLine, symbol.source.endLine]).toEqual([4, 7])
  })
})

describe("what CommonJS exports a member assignment under", () => {
  const MEMBER = "assigned-member"

  it.each([
    ["res.send = () => q()", "res.send", "method", [MEMBER]],
    ["exports.run = () => q()", "exports.run", "function", [MEMBER, "export-clause:run"]],
    [
      "module.exports.run = () => q()",
      "module.exports.run",
      "function",
      [MEMBER, "export-clause:run"],
    ],
    ["exports.default = () => q()", "exports.default", "function", [MEMBER, "export-default"]],
    ["exports.a.b = () => q()", "exports.a.b", "method", [MEMBER]],
    ["module.exports = () => q()", "<default>", "function", [MEMBER, "export-assignment"]],
    [
      "exports.a = exports.b = () => q()",
      "exports.a",
      "function",
      [MEMBER, "export-clause:a", "export-clause:b"],
    ],
    [
      "exports.run = module.exports = function run() { q() }",
      "run",
      "function",
      [MEMBER, "export-clause:run", "export-assignment"],
    ],
    ["res.send = exports.send = () => q()", "res.send", "method", [MEMBER, "export-clause:send"]],
    ["const exports = {}\nexports.run = () => q()", "exports.run", "method", [MEMBER]],
    ["function module() {}\nmodule.exports = () => q()", "module.exports", "method", [MEMBER]],
  ])("%s", async (source, name, kind, derivedBy) => {
    const symbol = await symbolOf(source, id(name), FILE)

    expect([symbol.kind, symbol.visibility, symbol.derivedBy]).toEqual([kind, "public", derivedBy])
  })
})

describe("a binding whose initializer assigns its value on the way", () => {
  it.each([
    [
      "a function",
      "const run = exports.run = function () { q() }",
      [
        [
          "run",
          "function",
          "public",
          ["variable-assigned-function", "assigned-member", "export-clause:run"],
        ],
      ],
    ],
    [
      "a class",
      "var Repo = module.exports = class { find() { q() } }",
      [
        [
          "Repo",
          "class",
          "public",
          ["variable-assigned-class", "assigned-member", "export-assignment"],
        ],
        ["Repo.find", "method", "public", ["class-method"]],
      ],
    ],
    [
      "an object",
      "var app = exports = module.exports = { init() { q() } }",
      [
        [
          "app",
          "const",
          "public",
          ["object-literal-initializer", "assigned-member", "export-assignment"],
        ],
        ["app.init", "method", "public", ["object-method"]],
      ],
    ],
    [
      "a value of a member that is no export",
      "const run = app.run = function () { q() }",
      [["run", "function", "internal", ["variable-assigned-function"]]],
    ],
  ])("holds %s", async (_label, source, expected) => {
    const symbols = await symbolsOf(source, FILE)

    expect(
      symbols.map(({ name, kind, visibility, derivedBy }) => [name, kind, visibility, derivedBy]),
    ).toEqual(expected)
  })

  it("walks the call that builds it", async () => {
    expect(await callsOf("const app = module.exports = express()", id("app"), FILE)).toEqual([
      "express",
    ])
  })
})

describe("the normalized string of an assigned function", () => {
  const normalized = (source: string, name: string) => normalizedOf(source, id(name), FILE)

  it.each([
    ["another target", "a.b = function () { q() }", "a.b = a.c = function () { q() }", "a.b"],
    [
      "the target a binding's initializer assigns to",
      "const f = a.b = () => q()",
      "const f = a.c = () => q()",
      "f",
    ],
    ["the binding's keyword", "const f = a.b = () => q()", "let f = a.b = () => q()", "f"],
  ])("moves with %s", async (_label, before, after, name) => {
    expect(await normalized(after, name)).not.toBe(await normalized(before, name))
  })

  it("does not move with the brackets a member is spelled in", async () => {
    expect(await normalized('a["b"] = (function () { q() })', "a.b")).toBe(
      await normalized("a.b = function () { q() }", "a.b"),
    )
  })
})

describe("diff — a CommonJS file whose methods are assigned", () => {
  const workspace = useScratchWorkspace("assigned-methods")
  const response = (status: string, guard: string) =>
    [
      '"use strict"',
      "",
      "var res = Object.create(null)",
      "module.exports = res",
      "",
      "res.status = function status(code) {",
      `  this.statusCode = ${status}`,
      "  return this",
      "}",
      "",
      "res.send = function send(body) {",
      '  if (typeof body === "string") this.type = "html"',
      "  return this.end(body)",
      "}",
      "",
      "res.json = function json(obj) {",
      `  if (${guard}) return this.send("")`,
      "  return this.send(JSON.stringify(obj))",
      "}",
      "",
    ].join("\n")

  it("names the methods an edit changed, and no other", async () => {
    const diff = await diffOfEdit(
      workspace,
      "lib/response.js",
      response("code", "obj === undefined"),
      response("Number(code)", "obj == null"),
    )

    expect(
      diff.symbols.map((change) =>
        change.status === "changed"
          ? [change.after.id, change.after.source.startLine, change.delta.syntaxChanged]
          : change,
      ),
    ).toEqual([
      ["ts:lib/response.js#res.json", 16, true],
      ["ts:lib/response.js#res.status", 6, true],
    ])
  })
})
