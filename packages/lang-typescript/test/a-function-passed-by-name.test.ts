import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { walkFirstSymbol } from "./fixtures/ctx"
import { changedSymbols, diffOfEdit, scanTypeScript } from "./fixtures/scan"

const workspace = useScratchWorkspace("passed-by-name")

const IMPORTED = [
  ...["a", "b", "create", "given", "handlers", "list", "load", "onError", "quick", "read", "run"],
  ...["save", "slow", "store", "tax", "total", "write"],
]

async function passedIn(body: string, path?: string) {
  const { passed } = await walkFirstSymbol(
    `import { ${IMPORTED.join(", ")} } from "./handlers"\nexport function f(x: any) {\n${body}\n}\n`,
    path,
  )
  return (passed ?? []).map(({ target }) => target)
}

describe("the names a body hands to a call", () => {
  it.each([
    ["an argument", "xs.map(save)", ["save"]],
    ["each argument", "pipe(read, write)", ["read", "write"]],
    ["a constructor's argument", "new Worker(run)", ["run"]],
    ["a member path", "xs.map(store.save)", ["store.save"]],
    ["a method of the receiver", "on('x', this.run)", ["this.run"]],
    ["what a `bind` binds", "on('x', this.run.bind(this, 1))", ["this.run"]],
    ["an object's entry", "useQuery({ queryFn: load, n: 1 })", ["load"]],
    ["an object's shorthand", "useQuery({ load })", ["load"]],
    ["an array's element", "Promise.all([a, b])", ["a", "b"]],
    ["an object in an array", "routes([{ handler: list }])", ["list"]],
    ["either side of a choice", "on('x', fast ? quick : slow)", ["quick", "slow"]],
    ["either side of a default", "xs.map(given ?? save)", ["given", "save"]],
    ["a name behind an assertion", "xs.map(save as Mapper)", ["save"]],
    ["the names of a throw's call", "throw wrap(onError)", ["onError"]],
    ["a member of a parameter", "xs.map(x.save)", []],
    ["a parameter", "xs.map(x)", []],
    ["a name nothing binds", "xs.map(undefined, missing)", []],
    ["a local", "const g = make(); xs.map(g)", []],
    ["a computed member", "xs.map(handlers[key])", []],
    ["what a call gives back", "xs.map(make(1))", []],
    ["a sum's operands", "log(total + tax)", []],
    ["a literal", "log('save', 1, null)", []],
  ])("are read from %s", async (_, body, targets) => {
    expect(await passedIn(body)).toEqual(targets)
  })

  it.each(["off", "removeListener", "removeEventListener"])(
    "are none of a call to `%s`, which stops the function running",
    async (method) => {
      expect(await passedIn(`bus.${method}("x", run)`)).toEqual([])
    },
  )

  it.each([
    ["an attribute's value", "return <form action={create} />", ["create"]],
    ["a component's attribute", "return <Button onClick={store.save} />", ["store.save"]],
    ["either side of a choice", "return <a onClick={on ? save : undefined} />", ["save"]],
    ["an attribute's text", 'return <a href="save" />', []],
    ["an element's children", "return <a>{save}</a>", []],
  ])("are read from %s in JSX", async (_, body, targets) => {
    expect(await passedIn(body, "src/a.tsx")).toEqual(targets)
  })
})

describe("scan — a function passed by name", () => {
  const STORE = [
    "export function save(x: number) { return db.write(x) }",
    "export const LIMIT = 5",
    "export class Store {",
    "  get size() { return count(this) }",
    "  put(x: number) { return db.write(x) }",
    "}",
    "",
  ].join("\n")

  it.each([
    ["an imported function", 'import { save } from "./store"', "xs.map(save)", "save"],
    ["a function of a namespace", 'import * as store from "./store"', "xs.map(store.save)", "save"],
    [
      "a method of a typed local",
      'import { Store } from "./store"',
      "const s = new Store(); xs.map(s.put)",
      "Store.put",
    ],
  ])("is a call to %s", async (_, imports, body, name) => {
    await workspace.writeSource("src/store.ts", STORE)
    await workspace.writeSource(
      "src/a.ts",
      `${imports}\nexport function run(xs: number[]) { ${body} }\n`,
    )

    const result = await scanTypeScript(workspace.root)
    const to = `ts:src/store.ts#${name}`

    expect(symbolById(result, "ts:src/a.ts#run").calls.filter((call) => call.passed)).toMatchObject(
      [{ resolved: to, passed: true }],
    )
    expect(result.ir.dependencies).toContainEqual(
      expect.objectContaining({ from: "ts:src/a.ts#run", to, via: "call" }),
    )
  })

  it("is no call to a value or an accessor, nor reported unresolved", async () => {
    await workspace.writeSource("src/store.ts", STORE)
    await workspace.writeSource(
      "src/a.ts",
      [
        'import { LIMIT, Store } from "./store"',
        'import { outside } from "elsewhere"',
        "export function run() { const s = new Store(); take(LIMIT, s.size, outside, unknown) }",
        "",
      ].join("\n"),
    )

    const result = await scanTypeScript(workspace.root)

    expect(symbolById(result, "ts:src/a.ts#run").calls.map((call) => call.target)).toEqual([
      "Store",
      "take",
    ])
    const unresolved = result.unresolvedCalls.filter(({ symbolId }) => symbolId.endsWith("#run"))
    expect(unresolved.map(({ target }) => target)).toEqual(["take"])
  })

  it("leaves an arrow that only calls the function no logic to differ by", async () => {
    const source = (mapper: string) =>
      [
        "function save(x: number) { return db.write(x) }",
        `export function run(xs: number[]) { return xs.map(${mapper}) }`,
        "",
      ].join("\n")

    const diff = await diffOfEdit(workspace, "src/a.ts", source("(x) => save(x)"), source("save"))

    expect(changedSymbols(diff)).toMatchObject([
      { name: "run", apiChanged: false, logicChanged: false, syntaxChanged: true },
    ])
  })

  it("is a call added where another function takes its place", async () => {
    const source = (mapper: string) =>
      [
        "function save(x: number) { return db.write(x) }",
        "function drop(x: number) { return db.remove(x) }",
        `export function run(xs: number[]) { return xs.map(${mapper}) }`,
        "",
      ].join("\n")

    const [change] = changedSymbols(
      await diffOfEdit(workspace, "src/a.ts", source("save"), source("drop")),
    )

    expect(change?.calls).toMatchObject({
      added: [{ target: "drop", passed: true }],
      removed: [{ target: "save", passed: true }],
    })
  })
})
