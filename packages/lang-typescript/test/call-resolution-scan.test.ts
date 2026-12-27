import type { ScanExtras } from "@aburi/test-harness"
import { recordingLogger, symbolById, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { scanTypeScript } from "./fixtures/scan"

const workspace = useScratchWorkspace("call-resolution")

/** Write `modules` and a `main` in `file` that imports and calls into them, and scan. */
async function callsFromMain(
  modules: Record<string, string>,
  imports: readonly string[],
  calls: readonly string[],
  file = "src/use.ts",
  extras: ScanExtras = {},
) {
  for (const [path, source] of Object.entries(modules)) await workspace.writeSource(path, source)
  const body = calls.map((call) => `  ${call}`)
  const use = [...imports, "", "export function main() {", ...body, "}", ""].join("\n")
  await workspace.writeSource(file, use)

  const { ir, unresolvedCalls } = await scanTypeScript(workspace.root, {}, extras)
  const mainId = `ts:${file}#main`
  const main = ir.symbols.find((s) => s.id === mainId)
  return {
    resolved: main?.calls.map((c) => [c.target, c.resolved]),
    unresolved: unresolvedCalls
      .filter((d) => d.symbolId === mainId)
      .map((d) => [d.target, d.bucket]),
  }
}

describe("scan — calls through a default import", () => {
  it("reaches an anonymous default export, in either spelling of the import", async () => {
    const result = await callsFromMain(
      { "src/anon.ts": "export default (x: number) => x + 1\n" },
      ['import inc from "./anon"', 'import { default as add } from "./anon"'],
      ["inc(1)", "add(2)"],
    )
    expect(result).toEqual({
      resolved: [
        ["inc", "ts:src/anon.ts#<default>"],
        ["add", "ts:src/anon.ts#<default>"],
      ],
      unresolved: [],
    })
  })

  it("reaches an anonymous default export written behind a wrapper", async () => {
    const result = await callsFromMain(
      {
        "src/paren.ts": "export default (() => 1)\n",
        "src/satisfies.ts": "export default (async () => 2) satisfies () => Promise<number>\n",
      },
      ['import one from "./paren"', 'import two from "./satisfies"'],
      ["one()", "two()"],
    )
    expect(result).toEqual({
      resolved: [
        ["one", "ts:src/paren.ts#<default>"],
        ["two", "ts:src/satisfies.ts#<default>"],
      ],
      unresolved: [],
    })
  })

  it("reaches a named default export under another name, declared with, apart from or by a clause", async () => {
    const result = await callsFromMain(
      {
        "src/named.ts": "export default function makeApp() { return 3 }\n",
        "src/promoted.ts": "const f = () => 4\nexport default f\n",
        "src/clause.ts": "function connect() { return 1 }\nexport { connect as default }\n",
      },
      [
        'import createApp from "./named"',
        'import g from "./promoted"',
        'import open from "./clause"',
      ],
      ["createApp()", "g()", "open()"],
    )
    expect(result).toEqual({
      resolved: [
        ["createApp", "ts:src/named.ts#makeApp"],
        ["g", "ts:src/promoted.ts#f"],
        ["open", "ts:src/clause.ts#connect"],
      ],
      unresolved: [],
    })
  })

  it("reaches a default export written as a call, handed a function or not", async () => {
    const result = await callsFromMain(
      {
        "src/handler.ts": "export default withAuth(async (req: unknown) => {\n  save(req)\n})\n",
        "src/wrapped.ts":
          "function Page() { return 2 }\nfunction withAuth<T>(c: T): T { return c }\nexport default withAuth(Page)\n",
      },
      ['import handler from "./handler"', 'import Page from "./wrapped"'],
      ["handler({})", "Page()"],
    )
    expect(result).toEqual({
      resolved: [
        ["handler", "ts:src/handler.ts#<default>"],
        ["Page", "ts:src/wrapped.ts#<default>"],
      ],
      unresolved: [],
    })
  })

  it("reaches a static member through a default-imported class", async () => {
    const result = await callsFromMain(
      { "src/svc.ts": "export default class Svc {\n  static run() { return 5 }\n}\n" },
      ['import S from "./svc"'],
      ["S.run()"],
    )
    expect(result).toEqual({ resolved: [["S.run", "ts:src/svc.ts#Svc::run"]], unresolved: [] })
  })

  it("never takes the named export that shares the local name", async () => {
    const result = await callsFromMain(
      {
        "src/client.ts":
          "export default function createClient() { return 1 }\nexport function connect() { return 2 }\n",
        "src/plain.ts": "export function open() { return 3 }\n",
      },
      ['import connect from "./client"', 'import open from "./plain"'],
      ["connect()", "open()"],
    )
    expect(result).toEqual({
      resolved: [
        ["connect", "ts:src/client.ts#createClient"],
        ["open", null],
      ],
      unresolved: [["open", "no-match"]],
    })
  })

  it("resolves both bindings of `import Foo, * as Bar`", async () => {
    const result = await callsFromMain(
      {
        "src/mixed.ts":
          "export default function make() { return 1 }\nexport function helper() { return 2 }\n",
      },
      ['import build, * as m from "./mixed"'],
      ["build()", "m.helper()"],
    )
    expect(result).toEqual({
      resolved: [
        ["build", "ts:src/mixed.ts#make"],
        ["m.helper", "ts:src/mixed.ts#helper"],
      ],
      unresolved: [],
    })
  })

  it("leaves a static member of an anonymous default class unresolved, over a namesake", async () => {
    const result = await callsFromMain(
      {
        "src/anon-class.ts": "export default class {\n  static run() { return 3 }\n}\n",
        "src/namesake.ts": "export class Anon {\n  run() { return 5 }\n}\n",
      },
      ['import Anon from "./anon-class"'],
      ["Anon.run()"],
    )
    expect(result).toEqual({
      resolved: [["Anon.run", null]],
      unresolved: [["Anon.run", "no-match"]],
    })
  })

  it("leaves an entry of a default export written as an object unresolved, over a namesake", async () => {
    const result = await callsFromMain(
      {
        "src/worker.ts": "export default {\n  fetch() { return 1 }\n}\n",
        "src/namesake.ts": "export class Client {\n  fetch() { return 5 }\n}\n",
      },
      ['import worker from "./worker"'],
      ["worker.fetch()"],
    )
    expect(result).toEqual({
      resolved: [["worker.fetch", null]],
      unresolved: [["worker.fetch", "no-match"]],
    })
  })

  it("reaches a default export a barrel re-exports, as its default or by name", async () => {
    const result = await callsFromMain(
      {
        "src/impl.ts": "export default function impl() { return 4 }\n",
        "src/barrel.ts": 'export { default } from "./impl"\n',
        "src/renamed-barrel.ts": 'export { default as impl } from "./impl"\n',
      },
      ['import viaBarrel from "./barrel"', 'import { impl } from "./renamed-barrel"'],
      ["viaBarrel()", "impl()"],
    )
    expect(result).toEqual({
      resolved: [
        ["viaBarrel", "ts:src/impl.ts#impl"],
        ["impl", "ts:src/impl.ts#impl"],
      ],
      unresolved: [],
    })
  })
})

describe("scan — a call of a member a CommonJS module assigns", () => {
  const PARSER = {
    "src/parser.js": [
      "exports = module.exports = function parser() { return 1 }",
      "module.exports.parse = function () { return exports.trim() }",
      "exports.trim = () => 2",
      "exports.Reader = class { read() { return 3 } static open() { return 4 } }",
      "const slug = exports.slugify = () => 5",
      "",
    ].join("\n"),
  }

  it.each([
    ["the module's value", 'const parser = require("./parser")', "parser", "parser"],
    ["a member beside it", 'const p = require("./parser")', "p.parse", "module.exports.parse"],
    ["a destructured member", 'const { trim } = require("./parser")', "trim", "exports.trim"],
    ["a named import", 'import { trim } from "./parser"', "trim", "exports.trim"],
    [
      "a static member of an assigned class",
      'const p = require("./parser")',
      "p.Reader.open",
      "exports.Reader::open",
    ],
    ["a binding's assigned name", 'const p = require("./parser")', "p.slugify", "slug"],
  ])("reaches %s", async (_label, head, target, name) => {
    expect(await callsFromMain(PARSER, [head], [`${target}()`], "src/use.js")).toEqual({
      resolved: [[target, `ts:src/parser.js#${name}`]],
      unresolved: [],
    })
  })

  it.each([
    [
      "a function's own",
      "function create() { return 1 }\nmodule.exports = create",
      "m()",
      "create",
    ],
    [
      "a class's static member",
      "class Repo { static open() { return 1 } }\nmodule.exports = Repo",
      "m.open()",
      "Repo::open",
    ],
    [
      "a member a statement hangs on the value",
      "function create() { return 1 }\ncreate.open = () => 2\nmodule.exports = create",
      "m.open()",
      "create.open",
    ],
    [
      "a declaration a statement hangs on the value by its name",
      "function open() { return 2 }\nfunction create() { return 1 }\ncreate.open = open\nmodule.exports = create",
      "m.open()",
      "open",
    ],
    [
      "a declaration the exported object holds by its name",
      "function list() { return 1 }\nconst api = { list }\nmodule.exports = api",
      "m.list()",
      "list",
    ],
    [
      "a declaration the exported object holds under another name",
      "function list() { return 1 }\nconst api = { all: list }\nmodule.exports = api",
      "m.all()",
      "list",
    ],
    [
      "a declaration a binding is given with the export",
      "function create() { return 1 }\nconst app = module.exports = create",
      "m()",
      "create",
    ],
    [
      "a declaration a binding is given with a member of the exports",
      "function run() { return 1 }\nconst go = exports.go = run",
      "m.go()",
      "run",
    ],
    [
      "the function that replaces a declaration",
      "function noop() { return 1 }\nexports.run = noop\nexports.run = function (x) { return x }",
      "m.run()",
      "exports.run",
    ],
    [
      "a declaration exported under another name",
      "function list() { return 1 }\nexports.all = list",
      "m.all()",
      "list",
    ],
    [
      "a declaration beside the value",
      "function list() { return 1 }\nfunction create() { return 1 }\nmodule.exports = create\nmodule.exports.list = list",
      "m.list()",
      "list",
    ],
  ])(
    "reaches %s, assigned by the name it is declared under",
    async (_label, source, call, name) => {
      const result = await callsFromMain(
        { "src/m.js": `${source}\n` },
        ['const m = require("./m")'],
        [call],
        "src/use.js",
      )

      expect(result.resolved).toEqual([[call.slice(0, -2), `ts:src/m.js#${name}`]])
    },
  )

  it.each([
    [
      "a call's result",
      "const app = module.exports = express()\nfunction listen() { return 1 }",
      "m.listen()",
    ],
    [
      "a name bound to a call's result",
      "const app = express()\nmodule.exports = app\nfunction listen() { return 1 }",
      "m.listen()",
    ],
    [
      "a class that inherits it",
      "module.exports = class Repo extends Base {}\nfunction create() { return 1 }",
      "m.create()",
    ],
  ])(
    "leaves a member of %s alone, though the module declares a function of its name",
    async (_label, source, call) => {
      const result = await callsFromMain(
        { "src/m.js": `${source}\n` },
        ['const m = require("./m")'],
        [call],
        "src/use.js",
      )

      expect(result.resolved).toEqual([[call.slice(0, -2), null]])
    },
  )

  it("reaches a member of a module that exports nothing else", async () => {
    const result = await callsFromMain(
      { "src/p.js": "exports.trim = () => 2\n" },
      ['const p = require("./p")'],
      ["p.trim()"],
      "src/use.js",
    )

    expect(result.resolved).toEqual([["p.trim", "ts:src/p.js#exports.trim"]])
  })

  it("reaches no member `require()` does not give", async () => {
    const result = await callsFromMain(
      { "src/p.js": "module.exports = function p() { return 1 }\nexports.trim = () => 2\n" },
      ['const p = require("./p")'],
      ["p()", "p.trim()"],
      "src/use.js",
    )

    expect(result).toEqual({
      resolved: [
        ["p", "ts:src/p.js#p"],
        ["p.trim", null],
      ],
      unresolved: [["p.trim", "no-match"]],
    })
  })

  it.each([
    ["through `exports`", "exports.trim = () => 1", "exports.trim", "exports.trim"],
    [
      "through `exports`, on a class's static side",
      "exports.Reader = class { static open() { return 1 } }",
      "exports.Reader.open",
      "exports.Reader::open",
    ],
    ["through a receiver", "window.track = () => 1", "window.track", "window.track"],
    [
      "through the export of a chain another target names",
      "res.send = exports.send = () => 1",
      "exports.send",
      "res.send",
    ],
    [
      "through the export of a chain named by its other export",
      "exports.a = exports.b = () => 1",
      "module.exports.b",
      "exports.a",
    ],
    [
      "through the export a binding is assigned to",
      "const parse = exports.parse = () => 1",
      "exports.parse",
      "parse",
    ],
    [
      "through a class's own class",
      "class Foo {}\nFoo.Inner = class { static open() { return 1 } }",
      "Foo.Inner.open",
      "Foo::Inner::open",
    ],
    [
      "through a class the file declares",
      "class Reader {}\nReader.open = () => 1",
      "Reader.open",
      "Reader::open",
    ],
    [
      "through an object another module makes",
      "const res = Object.create(null)\nres.send = () => 1",
      "res.send",
      "res.send",
    ],
  ])("reaches one of the caller's file %s", async (_label, head, target, name) => {
    expect(await callsFromMain({}, [head], [`${target}()`], "src/use.js")).toEqual({
      resolved: [[target, `ts:src/use.js#${name}`]],
      unresolved: [],
    })
  })

  it("reaches no `exports` of another file, which its own path does not name", async () => {
    const result = await callsFromMain(
      { ...PARSER, "src/nested.js": "exports.a = {}\nexports.a.b = () => 1\n" },
      [],
      ["exports.trim()", "exports.Reader.open()", "exports.a.b()"],
      "src/use.js",
    )

    expect(result.resolved).toEqual([
      ["exports.trim", null],
      ["exports.Reader.open", null],
      ["exports.a.b", null],
    ])
  })

  it("reaches another file's member of a named receiver that is an export as well", async () => {
    const result = await callsFromMain(
      { "src/res.js": "res.send = exports.send = () => 1\n" },
      [],
      ["res.send()"],
      "src/use.js",
    )

    expect(result.resolved).toEqual([["res.send", "ts:src/res.js#res.send"]])
  })
})

describe("scan — a call through a declaration that writes an import", () => {
  const USERS = {
    "src/users.js":
      "function createUser(email) {\n  return email\n}\nmodule.exports = { createUser }\n",
  }

  it.each([
    ["a destructuring", 'const { createUser } = require("./users")', "createUser"],
    ["a destructuring that renames", 'const { createUser: make } = require("./users")', "make"],
    ["the module object", 'const users = require("./users")', "users.createUser"],
    ["a property read off it", 'const createUser = require("./users").createUser', "createUser"],
    [
      "a destructuring written over lines",
      'const {\n  createUser,\n} = require("./users")',
      "createUser",
    ],
    ["an exported destructuring", 'export const { createUser } = require("./users")', "createUser"],
  ])("reaches the function the module declares, through %s", async (_label, head, target) => {
    expect(await callsFromMain(USERS, [head], [`${target}("a@b.c")`], "src/use.js")).toEqual({
      resolved: [[target, "ts:src/users.js#createUser"]],
      unresolved: [],
    })
  })

  it.each([
    ["a name taken from it", 'const { create } = require("./index")', "create"],
    ["the barrel's object", 'const index = require("./index")', "index.create"],
    [
      "the module the barrel holds whole",
      'const { users } = require("./index")',
      "users.createUser",
    ],
  ])("follows a barrel that requires what it exports, through %s", async (_label, head, target) => {
    const barrel = {
      "src/index.js":
        'const { createUser } = require("./users")\nconst users = require("./users")\nmodule.exports = { create: createUser, users }\n',
    }

    const { resolved } = await callsFromMain(
      { ...USERS, ...barrel },
      [head],
      [`${target}("a@b.c")`],
      "src/use.js",
    )

    expect(resolved).toEqual([[target, "ts:src/users.js#createUser"]])
  })

  it.each([
    [
      "taken off an imported module object",
      ['import * as users from "./users"', "const { createUser } = users"],
    ],
    [
      "read off an imported module object",
      ['import * as users from "./users"', "const createUser = users.createUser"],
    ],
    [
      "taken off a module the file awaits",
      ['const { createUser } = await import("./users")', "export {}"],
    ],
  ])("reaches the function the module declares through a name %s", async (_label, head) => {
    const modules = { "src/users.ts": "export const createUser = (email: string) => email\n" }
    expect(await callsFromMain(modules, head, ['createUser("a@b.c")'])).toEqual({
      resolved: [["createUser", "ts:src/users.ts#createUser"]],
      unresolved: [],
    })
  })

  it.each<[string, Record<string, string>, string, string, [string, string | null][]]>([
    [
      "a member of the object the module exports, which it declares on no top-level name",
      { "src/svc.js": "const svc = {\n  find() {\n    return 1\n  },\n}\nmodule.exports = svc\n" },
      'const svc = require("./svc")',
      "svc.find()",
      [["svc.find", "ts:src/svc.js#svc.find"]],
    ],
    [
      "a member of an object the module exports through a call",
      {
        "src/svc.js":
          "const svc = {\n  find() {\n    return 1\n  },\n}\nmodule.exports = Object.freeze(svc)\n",
      },
      'const svc = require("./svc")',
      "svc.find()",
      [["svc.find", "ts:src/svc.js#svc.find"]],
    ],
    [
      "a member another module gives the object it takes",
      {
        "src/kit.js": "const kit = {}\nmodule.exports = { kit }\n",
        "src/find.js":
          'const { kit } = require("./kit")\nkit.find = function () {\n  return 1\n}\n',
      },
      'const { kit } = require("./kit")',
      "kit.find()",
      [["kit.find", "ts:src/find.js#kit.find"]],
    ],
    [
      "a method of a class it takes from the module",
      {
        "src/repo.js":
          "class Repo {\n  find() {\n    return 1\n  }\n}\nmodule.exports = { Repo }\n",
      },
      'const { Repo } = require("./repo")',
      "new Repo().find()",
      [
        ["<computed>.find", "ts:src/repo.js#Repo.find"],
        ["Repo", "ts:src/repo.js#Repo"],
      ],
    ],
  ])("resolves %s", async (_label, modules, head, call, resolved) => {
    expect(await callsFromMain(modules, [head], [call], "src/use.js")).toEqual({
      resolved,
      unresolved: [],
    })
  })

  it.each([
    [
      "a name taken from it",
      'const { PrismaClient } = require("@prisma/client")',
      "new PrismaClient()",
    ],
    ["the module itself", 'const express = require("express")', "express()"],
    ["an import of it", 'import express from "express"', "express()"],
  ])("leaves a call of a package's export unresolved, through %s", async (_label, head, call) => {
    const { resolved, unresolved } = await callsFromMain({}, [head], [call], "src/use.js")

    expect(resolved?.map(([, target]) => target)).toEqual([null])
    expect(unresolved.map(([, bucket]) => bucket)).toEqual(["external"])
  })

  it.each([
    ["an `import type`", 'import type { Format } from "./fmt"'],
    ["a `type` specifier", 'import { type Format } from "./fmt"'],
  ])(
    "leaves a call of a `const` to the `const`, beside %s of the same name",
    async (_label, typeImport) => {
      const modules = { "src/fmt.ts": "export type Format = (value: string) => string\n" }
      const head = [typeImport, "const Format = (value: string) => value.trim()"]
      expect(await callsFromMain(modules, head, ['Format(" a ")'])).toEqual({
        resolved: [["Format", "ts:src/use.ts#Format"]],
        unresolved: [],
      })
    },
  )
})

describe("scan — a call through a type-only import", () => {
  const MODULES = {
    "src/h.ts":
      'export function helper() {\n  return fetch("x")\n}\nexport function other() {\n  return fetch("y")\n}\n',
  }

  it("binds the name to no value, so neither the import nor another scope resolves it", async () => {
    const result = await callsFromMain(
      {
        ...MODULES,
        "src/repo.ts": "export interface Repo {\n  save(): void\n}\n",
        "src/z.ts": "export class Repo {\n  save() {\n    return 1\n  }\n}\n",
      },
      [
        'import type { helper } from "./h"',
        'import { type other } from "./h"',
        'import type { Repo } from "./repo"',
      ],
      ["helper()", "other()", "Repo.save()"],
    )

    expect(result).toEqual({
      resolved: [
        ["helper", null],
        ["other", null],
        ["Repo.save", null],
      ],
      unresolved: [
        ["helper", "no-match"],
        ["other", "no-match"],
        ["Repo.save", "no-match"],
      ],
    })
  })

  it.each([
    [
      "a `const` annotated with it",
      'export const repo: Repo = JSON.parse("{}")',
      "repo.save()",
      "repo.save",
    ],
    [
      "a function that returns it",
      'export function getRepo(): Repo {\n  return JSON.parse("{}")\n}',
      "getRepo().save()",
      "getRepo.save",
    ],
  ])(
    "gives %s its class, read where the module imports it as a type",
    async (_label, declaration, call, target) => {
      const store = ['import type { Repo } from "./repo"', declaration, ""].join("\n")
      const result = await callsFromMain(
        {
          "src/repo.ts": "export class Repo {\n  save() {\n    return 1\n  }\n}\n",
          "src/store.ts": store,
        },
        ['import { getRepo, repo } from "./store"'],
        [call],
      )

      expect(result.resolved).toContainEqual([target, "ts:src/repo.ts#Repo.save"])
    },
  )

  it.each([
    ["the module", {}],
    [
      "a barrel that imports it as a type",
      { "src/repo.ts": 'import type { Repo } from "./store"\nexport { Repo }\n' },
    ],
  ])("still gives a declared type its class through %s", async (_label, barrel) => {
    const store = "export class Repo {\n  save() {\n    return 1\n  }\n}\n"
    const declaring = "src/repo.ts" in barrel ? "src/store.ts" : "src/repo.ts"
    for (const [path, source] of Object.entries({ [declaring]: store, ...barrel })) {
      await workspace.writeSource(path, source)
    }
    await workspace.writeSource(
      "src/svc.ts",
      'import type { Repo } from "./repo"\nexport class Svc {\n  constructor(private readonly repo: Repo) {}\n  run() {\n    this.repo.save()\n  }\n}\n',
    )
    const { ir } = await scanTypeScript(workspace.root)

    expect(symbolById({ ir }, "ts:src/svc.ts#Svc.run").calls.map((c) => c.resolved)).toEqual([
      `ts:${declaring}#Repo.save`,
    ])
  })
})

describe("scan — a call through a non-null assertion", () => {
  it("resolves as it does without the assertion", async () => {
    await workspace.writeSource(
      "src/repo.ts",
      'export class Repo {\n  save() {\n    return fetch("s")\n  }\n}\n',
    )
    await workspace.writeSource(
      "src/manager.ts",
      "class Manager {\n  stop() {\n    return 1\n  }\n}\nexport const manager = new Manager()\n",
    )
    await workspace.writeSource(
      "src/x.ts",
      [
        'import { Repo } from "./repo"',
        'import { manager } from "./manager"',
        'export const api = { ping: () => fetch("p") }',
        'export function helper() {\n  return fetch("h")\n}',
        "export class Svc {",
        "  constructor(private readonly repo?: Repo) {}",
        "  go(other?: Repo) {",
        "    this.repo!.save()",
        "    api!.ping()",
        "    helper!()",
        "    other!.save()",
        "    manager!.stop()",
        "    this.stop!()",
        "    this!.stop()",
        "    other!.save!()",
        "  }",
        "  stop() {",
        '    return fetch("t")',
        "  }",
        "}",
        "",
      ].join("\n"),
    )
    const { ir } = await scanTypeScript(workspace.root)

    expect(
      symbolById({ ir }, "ts:src/x.ts#Svc.go").calls.map((c) => [c.target, c.resolved]),
    ).toEqual([
      ["this.repo!.save", "ts:src/repo.ts#Repo.save"],
      ["api!.ping", "ts:src/x.ts#api.ping"],
      ["helper!", "ts:src/x.ts#helper"],
      ["other!.save", "ts:src/repo.ts#Repo.save"],
      ["manager!.stop", "ts:src/manager.ts#Manager.stop"],
      ["this.stop!", "ts:src/x.ts#Svc.stop"],
      ["this!.stop", "ts:src/x.ts#Svc.stop"],
      ["other!.save!", "ts:src/repo.ts#Repo.save"],
    ])
  })
})

describe("scan — a call into a module `export =` makes a value", () => {
  const MODULES = {
    "src/handler.ts": "export = function handler(req: string) {\n  return req\n}\n",
    "src/svc.ts": "export = class UserService {\n  static of() {\n    return 1\n  }\n}\n",
    "src/ns.ts": "namespace N {\n  export function b() {\n    return 1\n  }\n}\nexport = N\n",
    "src/barrel.ts": 'import h = require("./handler")\nexport = h\n',
    "src/plain.ts": "export function run() {\n  return 1\n}\n",
    "src/object.ts": "function find() {\n  return 1\n}\nexport = { find: lookup }\n",
    "src/dropped.ts": "function noop() {}\nfunction of() {\n  return work()\n}\nexport = noop\n",
    "src/reassigned.ts":
      'import impl = require("./handler")\nfunction run() {\n  return 1\n}\nexport = impl\n',
  }

  it.each<[string, string, string[], [string, string][]]>([
    [
      "`import x = require()`, the value called",
      'import handler = require("./handler")',
      ['handler("a")'],
      [["handler", "ts:src/handler.ts#handler"]],
    ],
    [
      "`import x = require()`, a static member called and the class constructed",
      'import Svc = require("./svc")',
      ["Svc.of()", "new Svc()"],
      [
        ["Svc.of", "ts:src/svc.ts#UserService::of"],
        ["Svc", "ts:src/svc.ts#UserService"],
      ],
    ],
    [
      "`const x = require()`",
      'const handler = require("./handler")',
      ['handler("a")'],
      [["handler", "ts:src/handler.ts#handler"]],
    ],
    [
      "`import * as x`",
      'import * as Svc from "./svc"',
      ["Svc.of()"],
      [["Svc.of", "ts:src/svc.ts#UserService::of"]],
    ],
    [
      "a default import",
      'import h from "./handler"',
      ['h("a")'],
      [["h", "ts:src/handler.ts#handler"]],
    ],
    [
      "`import x = require()` of a namespace, its function called",
      'import N = require("./ns")',
      ["N.b()"],
      [["N.b", "ts:src/ns.ts#N.b"]],
    ],
    [
      "a module whose `export =` names the module it binds whole",
      'import b = require("./barrel")',
      ['b("a")'],
      [["b", "ts:src/handler.ts#handler"]],
    ],
    [
      "a default import of a module whose `export =` names the module it binds whole",
      'import d from "./barrel"',
      ['d("a")'],
      [["d", "ts:src/handler.ts#handler"]],
    ],
  ])("reaches it through %s", async (_label, head, calls, resolved) => {
    expect(await callsFromMain(MODULES, [head], calls)).toEqual({ resolved, unresolved: [] })
  })

  it.each([
    ["a module with no `export =`, bound whole and called", 'import P = require("./plain")', "P"],
    ["a property of an object literal", 'import m = require("./object")', "m.find"],
    ["a member of a value a drop rule removed", 'import m = require("./dropped")', "m.of"],
    [
      "a member of a module it binds whole, against a declaration of the member's name",
      'import m = require("./reassigned")',
      "m.run",
    ],
  ])("finds no declaration by name for %s", async (_label, head, target) => {
    expect(await callsFromMain(MODULES, [head], [`${target}()`])).toEqual({
      resolved: [[target, null]],
      unresolved: [[target, "no-match"]],
    })
  })
})

describe("scan — a call through the name of a class a namespace merged into", () => {
  it("reaches the namespace's export, the member TypeScript calls", async () => {
    await workspace.writeSource(
      "src/c.ts",
      [
        "export class C {",
        "  m(n: number) {",
        "    return n",
        "  }",
        "}",
        "export namespace C {",
        "  export function m(n: number) {",
        "    return helper(n)",
        "  }",
        "}",
        "export function f() {",
        "  return C.m(1)",
        "}",
        "",
      ].join("\n"),
    )
    await workspace.writeSource(
      "src/g.ts",
      ["import { C } from './c'", "export function g() {", "  return C.m(2)", "}", ""].join("\n"),
    )

    const result = await scanTypeScript(workspace.root)
    const resolved = (id: string) =>
      result.ir.symbols.find((symbol) => symbol.id === id)?.calls.map((call) => call.resolved)

    expect(resolved("ts:src/c.ts#f")).toEqual(["ts:src/c.ts#C::m"])
    expect(resolved("ts:src/g.ts#g")).toEqual(["ts:src/c.ts#C::m"])
  })
})

describe("scan — a call through a value of an enum a namespace merged into", () => {
  it("leaves the namespace's function to calls through the enum's name", async () => {
    await workspace.writeSource(
      "src/color.ts",
      [
        'export enum Color { Red = "red" }',
        "export namespace Color {",
        "  export function toString(c: Color): string { return String(c) }",
        "}",
        "export function paint(c: Color): string { return c.toString() }",
        "function pick(): Color { return Color.Red }",
        "export function shade(): string {",
        "  const c = pick()",
        "  return c.toString()",
        "}",
        "export function named(): string { return Color.toString(Color.Red) }",
        "",
      ].join("\n"),
    )

    const { ir } = await scanTypeScript(workspace.root)
    const calls = (name: string) =>
      symbolById({ ir }, `ts:src/color.ts#${name}`).calls.map((call) => [
        call.target,
        call.resolved,
      ])

    expect(calls("paint")).toEqual([["c.toString", null]])
    expect(calls("shade")).toEqual([
      ["pick", "ts:src/color.ts#pick"],
      ["c.toString", null],
    ])
    expect(calls("named")).toEqual([["Color.toString", "ts:src/color.ts#Color.toString"]])
  })
})

describe("scan — a call through the name of a class that lacks the member", () => {
  const MODULES = {
    "src/audit-log.ts":
      "export class Logger {\n  log(message: string) {\n    return message\n  }\n}\n",
    "src/base-logger.ts": "export class Logger {}\n",
    "src/barrel.ts":
      'export { Logger } from "./audit-log"\nexport function other() {\n  return 1\n}\n',
  }

  it.each([
    ["a class the caller's file declares", "class Logger {}"],
    ["a class of fields the caller's file declares, dropped", "class Logger {\n  level = 1\n}"],
    ["a named import of a class its module declares", 'import { Logger } from "./base-logger"'],
  ])("stops at %s, bucketed `no-match`", async (_label, head) => {
    expect(await callsFromMain(MODULES, [head], ['Logger.log("x")'])).toEqual({
      resolved: [["Logger.log", null]],
      unresolved: [["Logger.log", "no-match"]],
    })
  })

  // Built output the scan does not read is all its manifest names.
  const LOGGING_PACKAGE: ScanExtras = {
    workspacePackages: [
      { name: "@acme/logging", root: "packages/logging", entry: { main: "./dist/index.js" } },
    ],
  }

  it.each([
    ["a barrel that re-exports it", "src/use.ts", 'import { Logger } from "./barrel"'],
    ["a workspace package", "src/use.ts", 'import { Logger } from "@acme/logging"'],
    ["a `require` in JavaScript", "src/use.js", 'const { Logger } = require("./audit-log")'],
    ["an ambient declaration", "src/use.ts", "declare const Logger: { log(m: string): string }"],
  ])("searches on past %s to the class that declares the member", async (_label, file, head) => {
    const calls = await callsFromMain(MODULES, [head], ['Logger.log("x")'], file, LOGGING_PACKAGE)
    expect(calls).toEqual({
      resolved: [["Logger.log", "ts:src/audit-log.ts#Logger.log"]],
      unresolved: [],
    })
  })

  it.each([
    ["an import", "src/use.ts", "@nestjs/common", 'import { Logger } from "@nestjs/common"'],
    [
      "an alias no tsconfig maps",
      "src/use.ts",
      "@app/logging",
      'import { Logger } from "@app/logging"',
    ],
    ["a `require` in JavaScript", "src/use.js", "winston", 'const { Logger } = require("winston")'],
  ])(
    "stops at a package outside the workspace through %s, bucketed `external`, and warns that the workspace declares the name",
    async (_label, file, specifier, head) => {
      const logger = recordingLogger()
      const extras = { ...LOGGING_PACKAGE, logger }
      const calls = await callsFromMain(MODULES, [head], ['Logger.log("x")'], file, extras)
      expect(calls).toEqual({
        resolved: [["Logger.log", null]],
        unresolved: [["Logger.log", "external"]],
      })
      expect(logger.warnings).toEqual([
        `${specifier} maps to no file the scan read and names no workspace package, so 1 call through it ends unresolved, though a workspace Symbol shares the name. If it is a path alias, map it in a tsconfig the scan reads.`,
      ])
    },
  )

  it.each([
    [
      "a package its package.json declares",
      { "package.json": '{ "dependencies": { "@nestjs/common": "^11.0.0" } }' },
      "@nestjs/common",
    ],
    [
      "a subpath of a package a package.json above it declares",
      {
        "package.json": '{ "devDependencies": { "winston": "^3.0.0" } }',
        "src/package.json": "{}",
      },
      "winston/lib/winston/logger",
    ],
    ["a builtin of Node's", {}, "node:console"],
  ])(
    "does not warn of the namesake of an export of %s, which is no path alias",
    async (_label, manifests, specifier) => {
      const logger = recordingLogger()
      const calls = await callsFromMain(
        { ...MODULES, ...manifests },
        [`import { Logger } from "${specifier}"`],
        ['Logger.log("x")'],
        "src/use.ts",
        { ...LOGGING_PACKAGE, logger },
      )
      expect(calls.unresolved).toEqual([["Logger.log", "external"]])
      expect(logger.warnings).toEqual([])
    },
  )

  it("stops at a package outside the workspace without a warning where the workspace declares no namesake", async () => {
    const logger = recordingLogger()
    const calls = await callsFromMain(
      MODULES,
      ['import { Logger } from "@nestjs/common"'],
      ['Logger.warn("x")'],
      "src/use.ts",
      { ...LOGGING_PACKAGE, logger },
    )
    expect(calls).toEqual({
      resolved: [["Logger.warn", null]],
      unresolved: [["Logger.warn", "external"]],
    })
    expect(logger.warnings).toEqual([])
  })
})

describe("scan — a call through the name of a dropped class", () => {
  it("reaches a member a namespace merged into the class keeps", async () => {
    const head = [
      "class Config {",
      "  static readonly A = 1",
      "}",
      "namespace Config {",
      "  export function load() {",
      "    return 2",
      "  }",
      "}",
    ]
    expect(await callsFromMain({}, head, ["Config.load()"])).toEqual({
      resolved: [["Config.load", "ts:src/use.ts#Config::load"]],
      unresolved: [],
    })
  })
})

describe("scan — a call through a field of a declared type", () => {
  it("reaches the member of the class the field is declared with, and only of a class", async () => {
    await workspace.writeSource(
      "src/repo.ts",
      [
        "export class UserRepository {",
        "  find(id: string) { return id }",
        "}",
        "export interface Store { find(id: string): string }",
        "",
      ].join("\n"),
    )
    await workspace.writeSource(
      "src/service.ts",
      [
        'import { type Store, UserRepository } from "./repo"',
        "export class Base { protected inherited: UserRepository = new UserRepository() }",
        "export class UserService extends Base {",
        "  private untyped",
        "  private either: UserRepository | null = null",
        "  private both: UserRepository | Store",
        "  private readonly made = new UserRepository()",
        "  private reassignable = new UserRepository()",
        "  constructor(private readonly repo: UserRepository, private store: Store) {",
        "    super()",
        "    this.untyped = repo",
        "  }",
        "  byId(id: string) {",
        "    this.repo.find(id)",
        "    this.untyped.find(id)",
        "    this.either.find(id)",
        "    this.both.find(id)",
        "    this.inherited.find(id)",
        "    this.store.find(id)",
        "    this.made.find(id)",
        "    this.reassignable.find(id)",
        "  }",
        "}",
        "",
      ].join("\n"),
    )

    const { ir } = await scanTypeScript(workspace.root)
    const byId = ir.symbols.find((s) => s.id === "ts:src/service.ts#UserService.byId")
    expect(byId?.calls.map((call) => [call.target, call.resolved])).toEqual([
      ["this.repo.find", "ts:src/repo.ts#UserRepository.find"],
      ["this.untyped.find", null],
      ["this.either.find", "ts:src/repo.ts#UserRepository.find"],
      ["this.both.find", null],
      ["this.inherited.find", null],
      ["this.store.find", null],
      ["this.made.find", "ts:src/repo.ts#UserRepository.find"],
      ["this.reassignable.find", "ts:src/repo.ts#UserRepository.find"],
    ])
  })

  /**
   * Write two repositories and an interface, and `service`, which imports them through
   * `specifier`, and scan: each calling Symbol's calls, and how the unresolved ones are bucketed.
   */
  async function scanService(service: readonly string[], specifier = "./repo") {
    await workspace.writeSource(
      "src/repo.ts",
      [
        "export class UserRepository { find(id: string) { return id } }",
        "export class AdminRepository { find(id: string) { return id } }",
        "export interface Finder { find(id: string): string }",
        "",
      ].join("\n"),
    )
    const imports = `import { AdminRepository, type Finder, UserRepository } from "${specifier}"`
    await workspace.writeSource("src/service.ts", [imports, ...service, ""].join("\n"))
    const { ir, unresolvedCalls } = await scanTypeScript(workspace.root)
    const nameOf = (id: string) => id.slice(id.indexOf("#") + 1)
    return {
      calls: Object.fromEntries(
        ir.symbols
          .filter((s) => s.source.file === "src/service.ts" && s.calls.length > 0)
          .map((s) => [nameOf(s.id), s.calls.map((call) => call.resolved)]),
      ),
      buckets: unresolvedCalls.map((d) => [nameOf(d.symbolId), d.target, d.bucket]),
    }
  }

  async function callsByMember(service: readonly string[], specifier = "./repo") {
    return (await scanService(service, specifier)).calls
  }

  const USER_FIND = "ts:src/repo.ts#UserRepository.find"
  const ADMIN_FIND = "ts:src/repo.ts#AdminRepository.find"

  it("resolves the calls one line holds alike, and none where their types differ", async () => {
    const calls = await callsByMember([
      "export class S {",
      "  constructor(private readonly repo: UserRepository) {}",
      '  twice() { return this.repo.find("a") ?? this.repo.find("b") }',
      '  nested() { return [this.repo.find("a"), class { repo!: AdminRepository; n() { this.repo.find("b") } }] }',
      '  untyped() { return [this.repo.find("a"), function (this: any) { this.repo.find("b") }] }',
      "}",
    ])
    expect(calls).toEqual({
      "S.twice": [USER_FIND, USER_FIND],
      "S.nested": [null, null],
      "S.untyped": [null, null],
    })
  })

  it("keeps apart two classes written on one line", async () => {
    const calls = await callsByMember([
      'export class A { constructor(private r: UserRepository) {} m() { this.r.find("a") } }; export class B { constructor(private r: AdminRepository) {} m() { this.r.find("b") } }',
    ])
    expect(calls).toEqual({ "A.m": [USER_FIND], "B.m": [ADMIN_FIND] })
  })

  it("leaves a type parameter to its class, though a class of its name is imported", async () => {
    const calls = await callsByMember([
      "export class Box<UserRepository> {",
      "  constructor(private readonly item: UserRepository) {}",
      '  put() { this.item.find("a") }',
      "}",
    ])
    expect(calls).toEqual({ "Box.put": [null] })
  })

  it("reaches the member of the class a name is declared or constructed with", async () => {
    const { calls, buckets } = await scanService([
      "const shared = new UserRepository()",
      'export function byParameter(repo: UserRepository) { repo.find("a") }',
      'export function byConst() { const repo = new AdminRepository(); repo.find("a") }',
      'export function byModule() { shared.find("a") }',
      'export function shadowed(repo: UserRepository) { { const repo = make(); repo.find("a") } }',
      'export function byInterface(repo: Finder) { repo.find("a") }',
    ])
    expect(calls).toEqual({
      byParameter: [USER_FIND],
      byConst: ["ts:src/repo.ts#AdminRepository", ADMIN_FIND],
      byModule: [USER_FIND],
      shadowed: [null, null],
      byInterface: [null],
    })
    // What the declared type leaves keeps the bucket the earlier steps gave it.
    expect(buckets).toEqual([
      ["byInterface", "repo.find", "local-scope"],
      ["shadowed", "make", "external"],
      ["shadowed", "repo.find", "local-scope"],
    ])
  })

  it("reaches a class imported through a tsconfig path alias", async () => {
    await workspace.writeSource(
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { paths: { "@repo/*": ["src/*"] } } }),
    )
    const calls = await callsByMember(
      [
        "export class S {",
        "  constructor(private readonly repo: UserRepository) {}",
        '  m() { this.repo.find("a") }',
        "}",
      ],
      "@repo/repo",
    )
    expect(calls).toEqual({ "S.m": [USER_FIND] })
  })
})

describe("scan — a call through a receiver an interface or a type alias types", () => {
  it("reaches the member every class that implements the type reaches, and only that", async () => {
    const sources: Record<string, readonly string[]> = {
      "src/repo.ts": [
        "export interface UserRepository { find(id: string): string }",
        "export interface Reader { read(): string }",
        "export interface Auditor extends Reader { audit(): void }",
        "export type Clock = { now(): number }",
        "export interface Notifier { send(): number }",
        "export class MailNotifier implements Notifier { send() { return 1 } }",
      ],
      "src/pg.ts": [
        'import type { UserRepository } from "./repo"',
        "export class PgRepository implements UserRepository { find(id: string) { return id } }",
        "export class CachedRepository extends PgRepository {}",
      ],
      "src/pg.test.ts": [
        'import type { UserRepository } from "./repo"',
        'export class FakeRepository implements UserRepository { find(id: string) { return "fake" } }',
        'export function check(repo: UserRepository) { repo.find("a") }',
      ],
      "src/audit.ts": [
        'import type { Auditor } from "./repo"',
        "export abstract class BaseAuditor implements Auditor {",
        "  abstract read(): string",
        "  audit() { return this.read().length }",
        "}",
        'export class FileAuditor extends BaseAuditor { read() { return "file" } }',
      ],
      "src/clock.ts": [
        'import type { Clock } from "./repo"',
        "export class SystemClock implements Clock { now() { return 1 } }",
      ],
      "src/notify.ts": [
        'import type { Notifier } from "./repo"',
        "export class ChatNotifier implements Notifier { send() { return 2 } }",
      ],
      "src/shared.ts": [
        'import { PgRepository } from "./pg"',
        'import type { UserRepository } from "./repo"',
        "export const shared: UserRepository = new PgRepository()",
        "export function makeRepo(): UserRepository { return shared }",
      ],
      "src/service.ts": [
        'import type { Auditor, Clock, Notifier, UserRepository } from "./repo"',
        'import { makeRepo, shared } from "./shared"',
        "export class UserService {",
        "  constructor(",
        "    private readonly repo: UserRepository,",
        "    private readonly auditor: Auditor,",
        "    private readonly clock: Clock,",
        "    private readonly notifier: Notifier,",
        "  ) {}",
        "  byId(id: string) {",
        "    this.repo.find(id)",
        "    this.auditor.read()",
        "    this.auditor.audit()",
        "    this.clock.now()",
        "    this.notifier.send()",
        "    shared.find(id)",
        "    makeRepo().find(id)",
        "  }",
        "}",
      ],
    }
    for (const [path, lines] of Object.entries(sources)) {
      await workspace.writeSource(path, [...lines, ""].join("\n"))
    }

    const scan = await scanTypeScript(workspace.root)
    const callsOf = (id: string) =>
      symbolById(scan, id).calls.map((call) => [call.target, call.resolved])
    expect(callsOf("ts:src/service.ts#UserService.byId")).toEqual([
      ["this.repo.find", "ts:src/pg.ts#PgRepository.find"],
      ["this.auditor.read", "ts:src/audit.ts#FileAuditor.read"],
      ["this.auditor.audit", "ts:src/audit.ts#BaseAuditor.audit"],
      ["this.clock.now", "ts:src/clock.ts#SystemClock.now"],
      ["this.notifier.send", null],
      ["shared.find", "ts:src/pg.ts#PgRepository.find"],
      ["makeRepo.find", "ts:src/pg.ts#PgRepository.find"],
      ["makeRepo", "ts:src/shared.ts#makeRepo"],
    ])
    expect(callsOf("ts:src/pg.test.ts#check")).toEqual([["repo.find", null]])
    expect(scan.unresolvedCalls.map((d) => [d.target, d.bucket])).toEqual([
      ["repo.find", "local-scope"],
      ["this.notifier.send", "dynamic"],
    ])
  })
})

describe("scan — a call of a member of `this`", () => {
  it("reaches the member the class declares or inherits, and leaves a rebound `this`", async () => {
    await workspace.writeSource(
      "src/service.ts",
      [
        "export class Base { load() { return 1 } }",
        "export class UserService extends Base {",
        "  byId(id: string) {",
        "    this.find(id)",
        "    this.helper(id)",
        "    this.load()",
        "    const later = () => this.find(id)",
        "    return [later, function () { this.find(id) }]",
        "  }",
        "  find(id: string) { return id }",
        "  helper = (id: string) => id",
        "}",
        "",
      ].join("\n"),
    )

    const { ir } = await scanTypeScript(workspace.root)
    const byId = ir.symbols.find((s) => s.id === "ts:src/service.ts#UserService.byId")
    expect(byId?.calls.map((call) => [call.target, call.resolved])).toEqual([
      ["this.find", "ts:src/service.ts#UserService.find"],
      ["this.helper", "ts:src/service.ts#UserService.helper"],
      ["this.load", "ts:src/service.ts#Base.load"],
      ["this.find", "ts:src/service.ts#UserService.find"],
      ["this.find", null],
    ])
  })
})

describe("scan — a call of a function or method declared with no body", () => {
  it("reaches an abstract member, through `this` and through a value of its class", async () => {
    await workspace.writeSource(
      "src/repo.ts",
      [
        "export abstract class Repo {",
        "  abstract find(id: string): string",
        "  load(id: string) { return this.find(id) }",
        "}",
        'export function use(repo: Repo) { return repo.find("1") }',
        "",
      ].join("\n"),
    )

    const { ir, unresolvedCalls } = await scanTypeScript(workspace.root)
    const callsOf = (id: string) =>
      ir.symbols.find((s) => s.id === id)?.calls.map((call) => [call.target, call.resolved])
    expect(callsOf("ts:src/repo.ts#Repo.load")).toEqual([["this.find", "ts:src/repo.ts#Repo.find"]])
    expect(callsOf("ts:src/repo.ts#use")).toEqual([["repo.find", "ts:src/repo.ts#Repo.find"]])
    expect(unresolvedCalls).toEqual([])
  })

  it("passes over one written under `declare`, to the implementation or to no Symbol", async () => {
    await workspace.writeSource(
      "src/a.ts",
      [
        "declare namespace Analytics { function track(e: string): void }",
        "declare class Logger { log(m: string): void }",
        'export function here(l: Logger) { Analytics.track("x"); l.log("m") }',
        "",
      ].join("\n"),
    )
    await workspace.writeSource(
      "src/b.ts",
      "export const Analytics = { track(e: string) { return e } }\n",
    )
    await workspace.writeSource("src/c.ts", 'export function there() { Analytics.track("x") }\n')
    await workspace.writeSource("src/g.ts", "export declare function load(id: string): string\n")
    await workspace.writeSource(
      "src/use.ts",
      'import { load } from "./g"\nexport function loads() { return load("1") }\n',
    )

    const { ir, unresolvedCalls } = await scanTypeScript(workspace.root)
    const callsOf = (id: string) =>
      ir.symbols.find((s) => s.id === id)?.calls.map((call) => [call.target, call.resolved])
    expect(callsOf("ts:src/a.ts#here")).toEqual([
      ["Analytics.track", "ts:src/b.ts#Analytics.track"],
      ["l.log", null],
    ])
    expect(callsOf("ts:src/c.ts#there")).toEqual([
      ["Analytics.track", "ts:src/b.ts#Analytics.track"],
    ])
    expect(callsOf("ts:src/use.ts#loads")).toEqual([["load", null]])
    expect(unresolvedCalls.map((d) => [d.symbolId, d.target, d.bucket])).toEqual([
      ["ts:src/a.ts#here", "l.log", "local-scope"],
      ["ts:src/use.ts#loads", "load", "no-match"],
    ])
    expect(
      ["ts:src/a.ts#Analytics.track", "ts:src/a.ts#Logger.log", "ts:src/g.ts#load"].map(
        (id) => ir.symbols.find((s) => s.id === id)?.dropped,
      ),
    ).toEqual([false, false, false])
  })
})

describe("scan — a call of a member a class inherits", () => {
  it("reaches the nearest class up the chain that declares it, each bound where its class is", async () => {
    const result = await callsFromMain(
      {
        "src/base.ts": [
          "export class Repository {",
          "  find(id: string) { return id }",
          "  save(id: string) { return id }",
          "}",
          "",
        ].join("\n"),
        "src/admin.ts": [
          'import { Repository } from "./base"',
          "export class AdminRepository extends Repository {",
          "  save(id: string) { return id }",
          "}",
          "",
        ].join("\n"),
      },
      ['import { AdminRepository } from "./admin"'],
      ["const repo = new AdminRepository()", 'repo.find("a")', 'repo.save("a")'],
    )
    expect(result).toEqual({
      resolved: [
        ["AdminRepository", "ts:src/admin.ts#AdminRepository"],
        ["repo.find", "ts:src/base.ts#Repository.find"],
        ["repo.save", "ts:src/admin.ts#AdminRepository.save"],
      ],
      unresolved: [],
    })
  })

  const BASE = [
    "export class Repository {",
    "  find(id: string) { return id }",
    "}",
    "export default Repository",
    "",
  ].join("\n")
  const FIND = "ts:src/base.ts#Repository.find"

  /** Each Symbol of `src/kinds.ts` that calls, by qualified name, with where each call resolved. */
  async function callsOfKinds(kinds: readonly string[]) {
    await workspace.writeSource("src/base.ts", BASE)
    await workspace.writeSource("src/kinds.ts", [...kinds, ""].join("\n"))
    const { ir } = await scanTypeScript(workspace.root)
    return Object.fromEntries(
      ir.symbols
        .filter((s) => s.source.file === "src/kinds.ts" && s.calls.length > 0)
        .map((s) => [s.name, s.calls.map((call) => [call.target, call.resolved])]),
    )
  }

  it("reaches it through a default or a namespace import, a class a binding holds, a field, a class a drop rule removed, and a field that only narrows its type", async () => {
    const calls = await callsOfKinds([
      'import Base from "./base"',
      'import * as b from "./base"',
      "export class ByDefault extends Base {}",
      "export class ByNamespace extends b.Repository {}",
      "export const Held = class extends Base {}",
      "export class Dto extends Base { table = 'users' }",
      'export class Narrowed extends Base { find!: Base["find"] }',
      "export function main(d: ByDefault, n: ByNamespace, o: Dto, t: Narrowed) {",
      "  const h = new Held()",
      '  d.find("a")',
      '  n.find("a")',
      '  h.find("a")',
      '  o.find("a")',
      '  t.find("a")',
      "}",
      "export class Service {",
      "  constructor(private readonly repo: ByDefault) {}",
      '  m() { return this.repo.find("a") }',
      "}",
    ])
    expect(calls).toEqual({
      main: [
        ["Held", "ts:src/kinds.ts#Held"],
        ["d.find", FIND],
        ["n.find", FIND],
        ["h.find", FIND],
        ["o.find", FIND],
        ["t.find", FIND],
      ],
      "Service.m": [["this.repo.find", FIND]],
    })
  })

  it("reaches the class `super(…)` constructs and the member `super.<member>` reads", async () => {
    const calls = await callsOfKinds([
      'import { Repository } from "./base"',
      "export class Admin extends Repository {",
      "  constructor() { super() }",
      "  find(id: string) { return super.find(id) }",
      "}",
    ])
    const constructs = [["super", "ts:src/base.ts#Repository"]]
    expect(calls).toEqual({
      Admin: constructs,
      "Admin.constructor": constructs,
      "Admin.find": [["super.find", FIND]],
    })
  })

  it("leaves it where the class's own member hides it, a Symbol or not", async () => {
    const calls = await callsOfKinds([
      'import { Repository } from "./base"',
      "export class WithField extends Repository {",
      "  find = make()",
      "  m() { return this.find() }",
      "}",
      "export class WithProperty extends Repository {",
      "  constructor(public find: () => string) { super() }",
      "}",
      "export class WithAssigned extends Repository {",
      "  constructor() { super(); this.find = () => 'x' }",
      "}",
      "export class WithGetter extends Repository {",
      "  get find() { return () => 'y' }",
      "}",
      "export class WithInit extends Repository {",
      "  find!: () => string",
      "  init() { this.find = () => 'z' }",
      "}",
      "export function main(f: WithField, p: WithProperty, a: WithAssigned, g: WithGetter, i: WithInit) {",
      "  f.find()",
      "  p.find()",
      "  a.find()",
      "  g.find()",
      "  i.find()",
      "}",
    ])
    expect({ "WithField.m": calls["WithField.m"], main: calls.main }).toEqual({
      "WithField.m": [["this.find", null]],
      main: [
        ["f.find", null],
        ["p.find", null],
        ["a.find", null],
        ["g.find", "ts:src/kinds.ts#WithGetter.find"],
        ["i.find", null],
      ],
    })
  })
})

describe("scan — a call through a variable another module declares", () => {
  it("reaches the member of the class its module declares it with, the type bound there, unless a local hides the import", async () => {
    const result = await callsFromMain(
      {
        "src/manager.ts": [
          'import { Manager } from "./classes"',
          "export const manager = new Manager()",
          "export let current: Manager | null = null",
          "export const made = make()",
          "",
        ].join("\n"),
        "src/classes.ts": [
          "export class Base {",
          "  start(id: string) { return id }",
          "}",
          "export class Manager extends Base {",
          "  stop(id: string) { return id }",
          "}",
          "",
        ].join("\n"),
      },
      [
        'import { current, made, manager } from "./manager"',
        'import * as managers from "./manager"',
      ],
      [
        'manager.stop("a")',
        'manager.start("a")',
        'current.stop("a")',
        'managers.manager.stop("a")',
        'made.stop("a")',
        '{ let manager; manager.stop("b") }',
        'for (const manager of []) manager.stop("c")',
      ],
    )
    const STOP = "ts:src/classes.ts#Manager.stop"
    expect(result).toEqual({
      resolved: [
        ["manager.stop", STOP],
        ["manager.start", "ts:src/classes.ts#Base.start"],
        ["current.stop", STOP],
        ["managers.manager.stop", STOP],
        ["made.stop", null],
        ["manager.stop", null],
        ["manager.stop", null],
      ],
      unresolved: [
        ["made.stop", "no-match"],
        ["manager.stop", "local-scope"],
        ["manager.stop", "local-scope"],
      ],
    })
  })
})

describe("scan — a call through a name an export clause gives", () => {
  it("reaches the declaration the clause exports under that name", async () => {
    const result = await callsFromMain(
      {
        "src/lib.ts": [
          "function stringType() { return 1 }",
          "class Impl { static make() { return 2 } }",
          "export { stringType as string, Impl as Service }",
          "",
        ].join("\n"),
      },
      ['import { Service, string } from "./lib"', 'import * as lib from "./lib"'],
      ["string()", "Service.make()", "lib.string()"],
    )
    expect(result).toEqual({
      resolved: [
        ["string", "ts:src/lib.ts#stringType"],
        ["Service.make", "ts:src/lib.ts#Impl::make"],
        ["lib.string", "ts:src/lib.ts#stringType"],
      ],
      unresolved: [],
    })
  })

  it("reaches it where the clause, an import or a barrel between them writes a string", async () => {
    const result = await callsFromMain(
      {
        "src/lib.ts": [
          "export function parse() { return 1 }",
          "function check() { return 2 }",
          'export { check as "is-ok" }',
          "",
        ].join("\n"),
        "src/barrel.ts": 'export { "is-ok" as ok, parse as "parse-it" } from "./lib"\n',
      },
      [
        'import { "is-ok" as isOk } from "./lib"',
        'import { ok, "parse-it" as parse } from "./barrel"',
      ],
      ["isOk()", "ok()", "parse()"],
    )
    expect(result).toEqual({
      resolved: [
        ["isOk", "ts:src/lib.ts#check"],
        ["ok", "ts:src/lib.ts#check"],
        ["parse", "ts:src/lib.ts#parse"],
      ],
      unresolved: [],
    })
  })
})

describe("scan — a call through a tsconfig path alias", () => {
  it("reaches the Symbol the alias names, and buckets what it cannot reach by where it led", async () => {
    const result = await callsFromMain(
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: {
            paths: { "@app/billing": ["libs/billing/src/index.ts"], "@lib/*": ["libs/*/src"] },
          },
        }),
        "libs/billing/src/index.ts": "export function formatInvoice() { return 1 }\n",
        "libs/tax/src/index.ts": "export class Tax { static rate() { return 2 } }\n",
      },
      [
        'import { formatInvoice, missing as gone } from "@app/billing"',
        'import * as tax from "@lib/tax"',
        'import { sortBy } from "lodash"',
      ],
      ["formatInvoice()", "tax.Tax.rate()", "gone()", "sortBy()"],
    )
    expect(result).toEqual({
      resolved: [
        ["formatInvoice", "ts:libs/billing/src/index.ts#formatInvoice"],
        ["tax.Tax.rate", "ts:libs/tax/src/index.ts#Tax::rate"],
        ["gone", null],
        ["sortBy", null],
      ],
      unresolved: [
        ["gone", "no-match"],
        ["sortBy", "external"],
      ],
    })
  })
})

describe("scan — a call through a barrel", () => {
  it("reaches the declaration the barrel's re-exports lead to, and buckets a package's `external`", async () => {
    const result = await callsFromMain(
      {
        "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@lib/*": ["libs/*"] } } }),
        "src/lib/index.ts": [
          'export * from "./format"',
          'export { total as sum } from "./math"',
          'export { Tax } from "@lib/tax"',
          'export { sortBy } from "lodash"',
          'export type * from "./types"',
          "",
        ].join("\n"),
        "src/lib/format.ts": "export function format() { return 1 }\n",
        "src/lib/math.ts": "export function total() { return 2 }\n",
        "src/lib/types.ts": "export function typed() { return 3 }\n",
        "libs/tax.ts": "export class Tax { static rate() { return 4 } }\n",
      },
      ['import { format, sum, Tax, sortBy, typed } from "./lib"'],
      ["format()", "sum()", "Tax.rate()", "sortBy()", "typed()"],
    )
    expect(result).toEqual({
      resolved: [
        ["format", "ts:src/lib/format.ts#format"],
        ["sum", "ts:src/lib/math.ts#total"],
        ["Tax.rate", "ts:libs/tax.ts#Tax::rate"],
        ["sortBy", null],
        ["typed", null],
      ],
      unresolved: [
        ["sortBy", "external"],
        ["typed", "no-match"],
      ],
    })
  })
})

describe("scan — a call into a workspace package by its name", () => {
  it("reaches the file the package's manifest names, past its built ones, and none for a name two manifests share", async () => {
    const sources: Record<string, string> = {
      "packages/kit/src/index.ts": 'export * from "./sort"\n',
      "packages/kit/src/sort.ts": "export function sortBy() { return 1 }\n",
      "packages/legacy/index.ts": "export function legacy() { return 2 }\n",
      "packages/twin-a/index.ts": "export function twin() { return 3 }\n",
      "packages/twin-b/index.ts": "export function twin() { return 4 }\n",
      "apps/web/use.ts": [
        'import { sortBy, missing } from "@acme/kit"',
        'import { legacy } from "@acme/legacy"',
        'import { other } from "@acme/kit-extra"',
        'import { twin } from "@acme/twin"',
        "export function main() {",
        "  sortBy()",
        "  legacy()",
        "  missing()",
        "  other()",
        "  twin()",
        "}",
        "",
      ].join("\n"),
    }
    for (const [path, source] of Object.entries(sources)) await workspace.writeSource(path, source)
    const { ir, unresolvedCalls } = await scanTypeScript(
      workspace.root,
      {},
      {
        workspacePackages: [
          {
            name: "@acme/kit",
            root: "packages/kit",
            entry: { exports: { ".": { import: "./dist/index.js", source: "./src/index.ts" } } },
          },
          { name: "@acme/legacy", root: "packages/legacy", entry: { main: "./index.js" } },
          { name: "@acme/twin", root: "packages/twin-a" },
          { name: "@acme/twin", root: "packages/twin-b" },
        ],
      },
    )
    const main = ir.symbols.find((symbol) => symbol.id === "ts:apps/web/use.ts#main")
    expect(main?.calls.map((call) => [call.target, call.resolved])).toEqual([
      ["sortBy", "ts:packages/kit/src/sort.ts#sortBy"],
      ["legacy", "ts:packages/legacy/index.ts#legacy"],
      ["missing", null],
      ["other", null],
      ["twin", null],
    ])
    expect(unresolvedCalls.map((d) => [d.target, d.bucket])).toEqual([
      ["missing", "no-match"],
      ["other", "external"],
      ["twin", "no-match"],
    ])
  })

  it("reaches the sources of the built output the manifest names, by the package's tsconfig or where they are commonly kept", async () => {
    const sources: Record<string, string> = {
      "packages/bundled/src/index.ts": 'export { sortBy } from "./sort"\n',
      "packages/bundled/src/sort.ts": "export function sortBy() { return 1 }\n",
      "packages/compiled/tsconfig.json": JSON.stringify({
        compilerOptions: { outDir: "out", rootDir: "lib" },
      }),
      "packages/compiled/lib/index.ts": "export function compile() { return 2 }\n",
      "packages/formats/src/index.ts": "export function format() { return 3 }\n",
      "apps/web/use.ts": [
        'import { sortBy, missing } from "@acme/bundled"',
        'import { compile } from "@acme/compiled"',
        'import * as formats from "@acme/formats/esm"',
        "export function main() {",
        "  sortBy()",
        "  compile()",
        "  formats.format()",
        "  missing()",
        "}",
        "",
      ].join("\n"),
    }
    for (const [path, source] of Object.entries(sources)) await workspace.writeSource(path, source)
    const { ir, unresolvedCalls } = await scanTypeScript(
      workspace.root,
      {},
      {
        workspacePackages: [
          {
            name: "@acme/bundled",
            root: "packages/bundled",
            entry: {
              exports: { ".": { types: "./dist/index.d.mts", default: "./dist/index.mjs" } },
            },
          },
          { name: "@acme/compiled", root: "packages/compiled", entry: { main: "./out/index.js" } },
          {
            name: "@acme/formats",
            root: "packages/formats",
            entry: { exports: { "./esm": "./build/esm/index.js" } },
          },
        ],
      },
    )
    const main = ir.symbols.find((symbol) => symbol.id === "ts:apps/web/use.ts#main")
    expect(main?.calls.map((call) => [call.target, call.resolved])).toEqual([
      ["sortBy", "ts:packages/bundled/src/sort.ts#sortBy"],
      ["compile", "ts:packages/compiled/lib/index.ts#compile"],
      ["formats.format", "ts:packages/formats/src/index.ts#format"],
      ["missing", null],
    ])
    expect(unresolvedCalls.map((d) => [d.target, d.bucket])).toEqual([["missing", "no-match"]])
  })
})

describe("scan — a call through what another call gave back", () => {
  it("reaches the member of the class the callee gives back, each callee read where it is declared", async () => {
    const result = await callsFromMain(
      {
        "src/box.ts": [
          "export class Box {",
          "  #n = 0",
          "  run(id: string) { return id + this.#n }",
          "  with(n: number): this {",
          "    this.#n = n",
          "    return this",
          "  }",
          "  static create() { return new Box() }",
          "}",
          "",
        ].join("\n"),
        "src/make.ts": [
          'import { Box } from "./box"',
          "export function make() { return new Box() }",
          "export function build() { return make() }",
          "export const create = make",
          "export async function load() { return new Box() }",
          "",
        ].join("\n"),
      },
      ['import { Box } from "./box"', 'import { build, create, load, make } from "./make"'],
      [
        'make().run("a")',
        'build().run("a")',
        'create().run("a")',
        'make().with(1).run("a")',
        'Box.create().run("a")',
        "const made = make()",
        'made.run("a")',
        'load().run("a")',
        '{ let held = make(); held.run("a") }',
        'class Holder { box = make(); go() { return this.box.run("a") } }',
      ],
    )
    const RUN = "ts:src/box.ts#Box.run"
    expect(result.resolved?.filter(([target]) => target?.endsWith(".run"))).toEqual([
      ["make.run", RUN],
      ["build.run", RUN],
      ["create.run", RUN],
      ["make.with.run", RUN],
      ["Box.create.run", RUN],
      ["made.run", RUN],
      ["load.run", null],
      ["held.run", null],
      ["this.box.run", RUN],
    ])
  })
})

describe("scan — a call through a method that gives back `this`", () => {
  it("reaches the member of the receiver's own class, an override included", async () => {
    const result = await callsFromMain(
      {
        "src/base.ts": [
          "export class Base {",
          "  with(n: number): this { return this }",
          "  chain(n: number) { return this }",
          "  save() { return 1 }",
          "}",
          "export class Sub extends Base {",
          "  save() { return 2 }",
          "  only() { return 3 }",
          "}",
          "export function makeSub() { return new Sub() }",
          "export const sub: Sub = new Sub()",
          "",
        ].join("\n"),
      },
      ['import { Base, makeSub, Sub, sub } from "./base"'],
      [
        "sub.chain(1).save()",
        "new Sub().with(1).save()",
        "makeSub().with(1).save()",
        "makeSub().with(1).only()",
        "new Base().with(1).chain(2).save()",
      ],
    )
    const SUB_SAVE = "ts:src/base.ts#Sub.save"
    expect(result.resolved?.filter(([target]) => /\.(save|only)$/.test(target ?? ""))).toEqual([
      ["sub.chain.save", SUB_SAVE],
      ["<computed>.with.save", SUB_SAVE],
      ["makeSub.with.save", SUB_SAVE],
      ["makeSub.with.only", "ts:src/base.ts#Sub.only"],
      ["<computed>.with.chain.save", "ts:src/base.ts#Base.save"],
    ])
  })

  it("reaches the override from a member of the subclass that calls through `this`", async () => {
    await workspace.writeSource(
      "src/base.ts",
      [
        "export class Base {",
        "  with(n: number): this { return this }",
        "  save() { return 1 }",
        "}",
        "export class Sub extends Base {",
        "  save() { return 2 }",
        "  again() { return this.with(1).save() }",
        "}",
        "",
      ].join("\n"),
    )
    const { ir } = await scanTypeScript(workspace.root)
    const again = ir.symbols.find((s) => s.id === "ts:src/base.ts#Sub.again")
    expect(again?.calls.map((c) => [c.target, c.resolved])).toEqual([
      ["this.with.save", "ts:src/base.ts#Sub.save"],
      ["this.with", "ts:src/base.ts#Base.with"],
    ])
  })
})

describe("scan — a call no declaration the scan read can be the callee of", () => {
  it("buckets a global's call and a member nothing in the workspace names `external`, and a local's member `local-scope`", async () => {
    const result = await callsFromMain(
      {
        "src/store.ts": [
          'import { EventEmitter } from "node:events"',
          "export class Store extends EventEmitter {",
          '  save() { this.emit("saved") }',
          "}",
          "",
        ].join("\n"),
      },
      ['import { Store } from "./store"', "const items = [1, 2]", "const store = new Store()"],
      [
        "setTimeout(() => {}, 1)",
        "expect(1).toBe(1)",
        "items.map(String)",
        "items.save()",
        "store.flush()",
        "localHelper()",
        "const list = [3]",
        "list.map(String)",
      ],
    )
    expect(result.unresolved).toEqual([
      ["setTimeout", "external"],
      ["expect", "external"],
      ["expect.toBe", "external"],
      ["items.map", "external"],
      ["items.save", "no-match"],
      ["store.flush", "external"],
      ["localHelper", "external"],
      ["list.map", "local-scope"],
    ])
  })

  const HEAP_CLASS = ["class Heap {", "  push(value: number) { return value }", "}"]
  const HEAP = [...HEAP_CLASS, "export function makeHeap() { return new Heap() }", ""].join("\n")
  const heapWith = (...lines: string[]) => [...HEAP_CLASS, ...lines, ""].join("\n")

  it.each<[string, Record<string, string>, string[], string]>([
    ["a module that imports nothing of it", {}, [], "external"],
    ["a named import", {}, ['import { makeHeap } from "./heap"'], "no-match"],
    ["a namespace import", {}, ['import * as heap from "./heap"'], "no-match"],
    ["a default import", {}, ['import heap from "./heap"'], "no-match"],
    ["an import for its effects", {}, ['import "./heap"'], "no-match"],
    ["a dynamic import", {}, ['const load = () => import("./heap")'], "no-match"],
    ["a type-only import", {}, ['import type { makeHeap } from "./heap"'], "no-match"],
    ["a `require`", {}, ['const heap = require("./heap")'], "no-match"],
    [
      "a barrel's `export *`",
      { "src/lib.ts": 'export * from "./heap"\n' },
      ['import { makeHeap } from "./lib"'],
      "no-match",
    ],
    [
      "a barrel's `export * as`",
      { "src/lib.ts": 'export * as heap from "./heap"\n' },
      ['import { heap } from "./lib"'],
      "no-match",
    ],
    [
      "a barrel of a barrel",
      {
        "src/lib.ts": 'export { makeHeap } from "./lib2"\n',
        "src/lib2.ts": 'export { makeHeap } from "./heap"\n',
      },
      ['import { makeHeap } from "./lib"'],
      "no-match",
    ],
    [
      "barrels that re-export each other",
      {
        "src/lib.ts": 'export * from "./lib2"\n',
        "src/lib2.ts": 'export * from "./lib"\nexport { makeHeap } from "./heap"\n',
      },
      ['import { makeHeap } from "./lib"'],
      "no-match",
    ],
    [
      "a module that imports it and re-exports nothing from it",
      { "src/lib.ts": 'import { makeHeap } from "./heap"\nexport const heap = makeHeap()\n' },
      ['import { heap } from "./lib"'],
      "external",
    ],
  ])(
    "buckets a member only a class another module keeps to itself declares, through %s",
    async (_label, modules, imports, bucket) => {
      const result = await callsFromMain(
        { "src/heap.ts": HEAP, ...modules },
        [...imports, "const items = [1, 2]"],
        ["items.push(3)"],
      )
      expect(result.unresolved).toEqual([["items.push", bucket]])
    },
  )

  it.each<[string, Record<string, string>, string]>([
    ["`export default Heap`", { "src/heap.ts": heapWith("export default Heap") }, "no-match"],
    ["`export { Heap as H }`", { "src/heap.ts": heapWith("export { Heap as H }") }, "no-match"],
    [
      "`module.exports`, which marks no export the scan reads",
      {
        "src/heap.js":
          "class Heap {\n  push(value) { return value }\n}\nmodule.exports = { Heap }\n",
      },
      "no-match",
    ],
    [
      "`module.exports`, beside a member it assigns",
      {
        "src/heap.js":
          "class Heap {\n  push(value) { return value }\n}\nmodule.exports = { Heap }\nmodule.exports.size = () => 1\n",
      },
      "no-match",
    ],
    [
      "`export type { Heap }`, which exports no value of it",
      {
        "src/heap.ts": heapWith(
          "export type { Heap }",
          "export function makeHeap() { return new Heap() }",
        ),
      },
      "external",
    ],
  ])(
    "buckets a member of a class its module publishes with %s, in a module that imports nothing of it",
    async (_label, modules, bucket) => {
      const result = await callsFromMain(modules, ["const items = [1, 2]"], ["items.push(3)"])
      expect(result.unresolved).toEqual([["items.push", bucket]])
    },
  )
})

describe("scan — a call through a name a scope inside the module declares", () => {
  it("leaves the call to the local, bucketed `local-scope`, over the module's and an import's namesakes", async () => {
    await workspace.writeSource("src/fmt.ts", "export function helper() { return 1 }\n")
    await workspace.writeSource(
      "src/use.ts",
      [
        'import { helper } from "./fmt"',
        "function save(x: number) { return x }",
        "function remove(id: string) { return id }",
        "export function local(id: string, jobs: Array<(n: number) => void>) {",
        "  function remove(x: string) { return x }",
        "  remove(id)",
        "  const save = (x: number) => x * 2",
        "  save(1)",
        "  { const helper = () => 3; helper() }",
        "  jobs.forEach((save) => save(2))",
        "  try {} catch (helper) { helper() }",
        "}",
        'export function outer() { return [save(3), remove("a"), helper()] }',
        "",
      ].join("\n"),
    )
    const { ir, unresolvedCalls } = await scanTypeScript(workspace.root)
    const callsOf = (name: string) =>
      ir.symbols
        .find((symbol) => symbol.id === `ts:src/use.ts#${name}`)
        ?.calls.map((call) => [call.target, call.resolved])
    expect(callsOf("local")).toEqual([
      ["remove", null],
      ["save", null],
      ["helper", null],
      ["jobs.forEach", null],
      ["save", null],
      ["helper", null],
    ])
    expect(
      unresolvedCalls.filter((d) => d.symbolId === "ts:src/use.ts#local").map((d) => d.bucket),
    ).toEqual(Array(6).fill("local-scope"))
    expect(callsOf("outer")).toEqual([
      ["save", "ts:src/use.ts#save"],
      ["remove", "ts:src/use.ts#remove"],
      ["helper", "ts:src/fmt.ts#helper"],
    ])
  })
})

describe("scan — a type a module names through a path alias, in a file that makes no call", () => {
  it("binds the class an `extends`, a variable's type and a function's return name", async () => {
    const result = await callsFromMain(
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { baseUrl: ".", paths: { "@/*": ["src/*"] } },
        }),
        "src/repository.ts": [
          "export class Repository { find(id: string) { return id } }",
          "export class Manager { setOnline(v: boolean) { return v } }",
          "",
        ].join("\n"),
        "src/admin.ts": [
          'import { Repository } from "@/repository"',
          "export class AdminRepository extends Repository {",
          '  label = "admin"',
          "}",
          "",
        ].join("\n"),
        "src/manager.ts": [
          'import { Manager } from "@/repository"',
          "export let manager: Manager | null = null",
          "",
        ].join("\n"),
        "src/get-repo.ts": [
          'import { Repository } from "@/repository"',
          "let repo: Repository",
          "export function getRepo(): Repository {",
          "  return repo",
          "}",
          "",
        ].join("\n"),
      },
      [
        'import type { AdminRepository } from "./admin"',
        'import { manager } from "./manager"',
        'import { getRepo } from "./get-repo"',
        "declare const admin: AdminRepository",
      ],
      ['admin.find("1")', "manager.setOnline(true)", 'getRepo().find("2")'],
    )
    expect(result.resolved).toEqual([
      ["admin.find", "ts:src/repository.ts#Repository.find"],
      ["manager.setOnline", "ts:src/repository.ts#Manager.setOnline"],
      ["getRepo.find", "ts:src/repository.ts#Repository.find"],
      ["getRepo", "ts:src/get-repo.ts#getRepo"],
    ])
  })
})

describe("scan — calls through a tagged template with type arguments", () => {
  it("reaches the tag through comparisons, a completed `!`, a union, a sequence and a shift", async () => {
    const shapes = [
      "sql<number>`count(*)`",
      "sql<Row[]>`select 1`",
      "sql<number | null>`select 1`",
      "sql<A, B>`select 1`",
      "sql<Array<Row>>`select 1`",
    ]
    const result = await callsFromMain(
      {
        "src/sql.ts":
          "export function sql(parts: TemplateStringsArray) {\n  return parts.join('')\n}\n",
      },
      ['import { sql } from "./sql"'],
      shapes,
    )
    expect(result).toEqual({
      resolved: shapes.map(() => ["sql", "ts:src/sql.ts#sql"]),
      unresolved: [],
    })
  })
})
