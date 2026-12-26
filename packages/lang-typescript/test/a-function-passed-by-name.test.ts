import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { walkFirstSymbol, walksOf } from "./fixtures/ctx"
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
    ["a member behind a non-null assertion", "xs.map(store!.save)", ["store!.save"]],
    ["a member of what a call gives back", "xs.map(read().save)", ["read.save"]],
    ["a function given its type arguments", "xs.map(read<number>)", ["read"]],
    ["what a `bind` binds", "on('x', this.run.bind(this, 1))", ["this.run"]],
    ["an object's entry", "useQuery({ queryFn: load, n: 1 })", ["load"]],
    ["an object's shorthand", "useQuery({ load })", ["load"]],
    ["an array's element", "Promise.all([a, b])", ["a", "b"]],
    ["an object in an array", "routes([{ handler: list }])", ["list"]],
    ["either side of a choice", "on('x', fast ? quick : slow)", ["quick", "slow"]],
    ["either side of a default", "xs.map(given ?? save)", ["given", "save"]],
    ["either side of an `||`", "xs.map(given || save)", ["given", "save"]],
    ["the right side of an `&&`", "xs.map(given && save)", ["save"]],
    ["the last of a sequence", "xs.map((given, save))", ["save"]],
    ["what an object spreads", "useQuery({ ...(on && { queryFn: load }) })", ["load"]],
    ["what an array and the arguments spread", "pipe(...[a, ...[b]])", ["a", "b"]],
    ["a name behind an assertion", "xs.map(save as Mapper, <Mapper>load)", ["save", "load"]],
    ["the names of a throw's call", "throw wrap(onError)", ["onError"]],
    ["a name that is itself spread", "useQuery({ ...(on ? a : b) }, ...[...run], ...load)", []],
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

  it.each(["off", "removeListener", "removeEventListener", "unsubscribe"])(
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
    ["a child", "return <List>{save}</List>", ["save"]],
    ["what the attributes spread", "return <a {...(on && { onClick: save })} />", ["save"]],
  ])("are read from %s in JSX", async (_, body, targets) => {
    expect(await passedIn(body, "src/a.tsx")).toEqual(targets)
  })
})

describe("the names handed beside a function written in place", () => {
  const HANDED = `import { ${IMPORTED.join(", ")} } from "./handlers"\n`

  async function passedBy(source: string) {
    const walks = await walksOf(`${HANDED}${source}\n`)
    return Object.fromEntries(
      [...walks].map(([id, { passed = [] }]) => [
        id.slice(id.indexOf("#") + 1),
        passed.map(({ target }) => target),
      ]),
    )
  }

  it.each([
    ["the field's", "wrap(async () => { quick() }, save)", { C: [], "C.f": ["save"] }],
    [
      "the class's in an object, as a function there is",
      "wrap(async () => { quick() }, { onError })",
      { C: ["onError"], "C.f": [] },
    ],
    [
      "the class's where the call runs it at once",
      "xs.map(save).wrap(async () => { quick() })",
      { C: ["save"], "C.f": [] },
    ],
  ])("are %s in a class field's call", async (_, value, passed) => {
    expect(await passedBy(`class C { f = ${value} }`)).toEqual(passed)
  })

  it.each([
    ['app.get("/a", read, (r) => save(r))', ["read"]],
    ['app.route("/a").get(load).post(read, async () => { quick() })', ["read", "load"]],
    ['it.each([[read], [write]])("reads", (fn) => { expect(fn(1)) })', ["read", "write"]],
  ])("are the registration's in `%s`", async (statement, targets) => {
    expect(Object.values(await passedBy(statement))).toEqual([targets])
  })

  it.each([
    ["debounce(save)", true],
    ["withAuth(withLog(a), save)", true],
    ["debounce(save.bind(null))", true],
    ["debounce({ run: save })", undefined],
    ["given.map(save)", undefined],
    ["await debounce(save)", undefined],
  ])("say whether `%s` holds the function they name", async (value, wrapped) => {
    const { passed } = await walkFirstSymbol(`${HANDED}const later = ${value}\n`)

    expect(passed?.find(({ target }) => target === "save")?.wrapped).toBe(wrapped)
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

  it.each([
    [
      "two attributes of one element",
      "return <D ok={() => save()} no={() => save()} />",
      "return <D ok={save} no={save} />",
    ],
    [
      "a call beside a call of it",
      "save(1); return xs.map((x) => save(x))",
      "save(1); return xs.map(save)",
    ],
    ["a wrapped function", "return xs.map((x) => wrapped(x))", "return xs.map(wrapped)"],
    ["a wrapper of its name", "return xs.map((x) => later(x))", "return xs.map(later)"],
    ["another name of it", "return xs.map((x) => alias(x))", "return xs.map(alias)"],
    [
      "a method behind a non-null assertion",
      "return xs.map((x) => s!.put(x))",
      "return xs.map(s!.put)",
    ],
    [
      "a method of what a call gives back",
      "return xs.map((x) => open().put(x))",
      "return xs.map(open().put)",
    ],
    [
      "a method of what is constructed",
      "return xs.map((x) => new Store().put(x))",
      "return xs.map(new Store().put)",
    ],
  ])("changes no call of %s", async (_, before, after) => {
    const source = (body: string) =>
      [
        "class Store { put(x: number) { return db.write(x) } }",
        "function open(): Store { return connect() }",
        "function save(x?: number) { return db.write(x) }",
        "const wrapped = wrap((x: number) => { save(x) })",
        "const later = debounce(save)",
        "const alias = save",
        `export function run(xs: number[], s?: Store) { ${body} }`,
        "",
      ].join("\n")

    const [change] = changedSymbols(
      await diffOfEdit(workspace, "src/a.tsx", source(before), source(after)),
    )

    expect(change).toMatchObject({ name: "run", syntaxChanged: true })
    expect(change?.calls).toEqual({ added: [], removed: [], modified: [] })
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
