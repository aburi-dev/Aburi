import { describe, expect, it } from "vitest"
import { callsOf, callTo, py } from "./fixtures/python"

describe("the target a call is recorded under", () => {
  it.each([
    ["f()", "f"],
    ["a.b.c()", "a.b.c"],
    ["make().run()", "make.run"],
    ["items[0].save()", "items.<computed>.save"],
    ["(lambda: 1)()", "<computed>"],
  ])("%s is %s", async (call, target) => {
    const calls = await callsOf(py("def caller(items, make):", `    ${call}`), "caller")

    expect(calls.map((c) => c.target)).toContain(target)
  })

  it("records a call through a called receiver with the call it was made on", async () => {
    const call = await callTo(py("def caller():", "    return make().run()"), "caller", "make.run")

    expect(call).toMatchObject({
      dynamicReceiver: true,
      receiverCall: { target: "make", line: 2 },
    })
  })

  it.each([
    ["q.filter", ["order", "first"]],
    ["q.filter.order", ["first"]],
    ["q.filter.order.first", undefined],
  ])("records the members called down a chain on %s", async (target, chained) => {
    const source = py("def caller(q):", "    return q.filter(1).order().first()")

    expect((await callTo(source, "caller", target)).chainedCalls).toEqual(chained)
  })
})

describe("what a call's receiver is known to be", () => {
  it.each([
    ["self.save()", "self.save", "A"],
    ["self.repo.save()", "self.repo.save", "Repo"],
    ["self.cache.get()", "self.cache.get", "Cache"],
    ["self.store.get()", "self.store.get", "Store"],
    ["super().save()", "super.save", "Base"],
  ])("%s carries the receiver type %s", async (call, target, type) => {
    const source = py(
      "class A(Base):",
      "    cache = Cache()",
      "    def __init__(self, repo: Repo):",
      "        self.repo = repo",
      "        self.store: Final = Store()",
      "    def run(self):",
      `        ${call}`,
      "    @classmethod",
      "    def build_all(cls):",
      `        ${call.replace("self", "cls")}`,
    )

    expect((await callTo(source, "A.run", target)).receiverType).toBe(type)
    if (call.startsWith("self.")) {
      const throughClass = target.replace("self", "cls")
      expect((await callTo(source, "A.build_all", throughClass)).receiverType).toBe(type)
    }
  })

  it.each([
    ["repo: Repo = load()", "Repo"],
    ["repo = Repo()", "Repo"],
    ["repo: Optional[Repo] = None", "Repo"],
    ["repo: 'Repo | None' = None", "Repo"],
    ["repo: Final = Repo()", "Repo"],
    ["repo: typing.ClassVar = Repo()", "Repo"],
  ])("a local bound by %s calls into %s", async (binding, type) => {
    const source = py("def caller():", `    ${binding}`, "    repo.save()")

    expect((await callTo(source, "caller", "repo.save")).receiverType).toBe(type)
  })

  it.each(["Repo + Base", "Repo & Base", "Optional[Repo & Base]", "Union[Repo + Base, None]"])(
    "names no type for a local annotated %s, which joins its names by no union",
    async (annotation) => {
      const source = py("def caller():", `    repo: ${annotation} = None`, "    repo.save()")

      expect((await callTo(source, "caller", "repo.save")).receiverType).toBeUndefined()
    },
  )

  it("names no type for a local its bindings disagree about", async () => {
    const source = py("def caller(flag):", "    repo = A()", "    repo = B()", "    repo.save()")

    expect((await callTo(source, "caller", "repo.save")).receiverType).toBeUndefined()
  })

  it.each(["*args", "*args, **kw"])(
    "names no type for the parameters of a method written def m(%s), which bind no instance",
    async (parameters) => {
      const source = py("class A:", `    def m(${parameters}):`, "        args.save()")

      expect((await callTo(source, "A.m", "args.save")).receiverType).toBeUndefined()
    },
  )
})

describe("a receiver that is what a call gives back", () => {
  it.each([
    ["self.encoder(x).mean()", "self.encoder.mean", "self.encoder"],
    ["repo().save()", "repo.save", "repo"],
    ["super().build().save()", "super.build.save", "super.build"],
  ])("%s carries the call it was made on, and no type", async (call, target, made) => {
    const source = py(
      "class Model(Base):",
      "    def __init__(self):",
      "        self.encoder = Encoder()",
      "    def forward(self, x):",
      "        repo = Repo()",
      `        return ${call}`,
    )

    const found = await callTo(source, "Model.forward", target)

    expect(found.receiverType).toBeUndefined()
    expect(found.receiverCall).toEqual({ target: made, line: 6 })
  })
})

describe("what binds a call's head", () => {
  it.each([
    ["import os\ndef caller():\n    os.remove('x')", "os.remove", { importedReceiver: true }],
    ["def caller():\n    import os\n    os.remove('x')", "os.remove", { importedReceiver: true }],
    ["def caller(repo):\n    repo.save()", "repo.save", { localHead: true }],
    [
      "def caller():\n    for repo in repos:\n        repo.save()",
      "repo.save",
      { localHead: true },
    ],
    ["def caller():\n    print(1)", "print", { unboundHead: true }],
    ["def helper(): pass\ndef caller():\n    helper()", "helper", {}],
  ])("%j records %s with %j", async (source, target, flags) => {
    const call = await callTo(source, "caller", target)

    expect({
      importedReceiver: call.importedReceiver,
      localHead: call.localHead,
      unboundHead: call.unboundHead,
    }).toEqual({
      importedReceiver: undefined,
      localHead: undefined,
      unboundHead: undefined,
      ...flags,
    })
  })

  it("reads a module-level name a function rebinds with global as the module's", async () => {
    const source = py(
      "def caller():",
      "    global client",
      "    client = make()",
      "    client.send()",
    )

    expect((await callTo(source, "caller", "client.send")).localHead).toBeUndefined()
  })

  it.each([
    ["the function that binds it, after a nested function rebinds it", "outer", "c.mean"],
    ["the nested function that rebinds it", "outer", "c.load"],
  ])("reads a name nonlocal moves as %s does", async (_label, caller, target) => {
    const source = py(
      "def outer():",
      "    c = A()",
      "    def inner():",
      "        nonlocal c",
      "        c = B()",
      "        c.load()",
      "    inner()",
      "    c.mean()",
    )

    const call = await callTo(source, caller, target)

    expect(call.receiverType).toBeUndefined()
    expect(call.localHead).toBe(true)
  })

  it("does not see a class body's names from inside its methods", async () => {
    const source = py(
      "class A:",
      "    helper = make()",
      "    def run(self):",
      "        helper.go()",
    )

    expect((await callTo(source, "A.run", "helper.go")).unboundHead).toBe(true)
  })
})

describe("a call's arguments", () => {
  it("counts the keyword arguments as one trailing mapping and reads its literal values", async () => {
    const call = await callTo(
      py("def caller():", '    send("/users", 3, retries=2, mode="fast", body=data)'),
      "caller",
      "send",
    )

    expect(call).toMatchObject({
      argumentCount: 3,
      literalArgs: ["/users", "3", null],
      objectArgs: [null, null, { retries: "2", mode: "fast", body: null }],
    })
  })

  it("reads no mapping whose keys a ** spreads", async () => {
    const call = await callTo(
      py("def caller(extra):", "    send(mode='a', **extra)"),
      "caller",
      "send",
    )

    expect(call).toMatchObject({ argumentCount: 1, literalArgs: [null] })
    expect(call.objectArgs).toBeUndefined()
  })

  it.each([
    ["None", "None"],
    ["True", "True"],
    ["0x1F", "0x1F"],
    ["'a' 'b'", "ab"],
    ["f'{{id}}'", "{id}"],
    ["rf'\\d{{2}}'", "\\d{2}"],
    ["'{{id}}'", "{{id}}"],
    ["b'a'", null],
  ])("reads the literal %s as %j", async (argument, literal) => {
    const call = await callTo(py("def caller():", `    send(${argument})`), "caller", "send")

    expect(call.literalArgs).toEqual([literal])
  })

  it("reads an f-string's literal pieces around its replacement fields", async () => {
    const call = await callTo(
      py("def caller(id):", '    get(f"/users/{id}/posts")'),
      "caller",
      "get",
    )

    expect(call.templateArgs).toEqual([["/users/", "/posts"]])
  })

  it("reads a brace an f-string writes twice as one", async () => {
    const call = await callTo(
      py("def caller(id):", '    get(f"/{{v1}}/users/{id}")'),
      "caller",
      "get",
    )

    expect(call.templateArgs).toEqual([["/{v1}/users/", ""]])
  })

  it("marks a call it awaits", async () => {
    const call = await callTo(py("async def caller():", "    await fetch()"), "caller", "fetch")

    expect(call.inAwait).toBe(true)
  })
})

describe("the calls a body holds", () => {
  it("holds the calls of a function declared inside it, which is no Symbol of its own", async () => {
    const source = py(
      "def caller():",
      "    def later():",
      "        hidden()",
      "    @wrap",
      "    def decorated():",
      "        also_hidden()",
      "    return later()",
    )

    expect((await callsOf(source, "caller")).map((c) => c.target).sort()).toEqual([
      "also_hidden",
      "hidden",
      "later",
    ])
  })

  it("keeps a parameter default's call, which runs as the function is defined", async () => {
    const calls = await callsOf(py("def f(at=now()):", "    return at"), "f")

    expect(calls.map((c) => c.target)).toEqual(["now"])
  })
})
