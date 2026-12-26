import { describe, expect, it } from "vitest"
import { callsOf, callTo, py, walkOf } from "./fixtures/python"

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

  it.each([
    ["the class itself", "cls()", "cls"],
    ["a local", "made.save()", "made.save"],
    ["a member of the class", "cls.shared.save()", "cls.shared.save"],
    ["a name of a function around the call", "(lambda: made.save())()", "made.save"],
  ])("a class method's `cls()` gives %s the class's type", async (_label, call, target) => {
    const source = py(
      "class Outer:",
      "    class Repo:",
      "        @classmethod",
      "        def create(cls):",
      "            made = cls()",
      "            cls.shared = cls()",
      `            return ${call}`,
    )

    expect((await callTo(source, "Outer.Repo.create", target)).receiverType).toBe("Outer.Repo")
  })

  it.each([
    ["an instance's receiver", ["def run(self):", "    self()"], "self"],
    ["a static method's parameter", ["@staticmethod", "def run(cls):", "    cls()"], "cls"],
    [
      "a name bound again",
      ["@classmethod", "def run(cls):", "    cls = pick()", "    cls()"],
      "cls",
    ],
  ])("names no type for a call of %s", async (_label, method, target) => {
    const source = py("class A:", ...method.map((line) => `    ${line}`))

    expect((await callTo(source, "A.run", target)).receiverType).toBeUndefined()
  })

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

describe("a receiver that is a member holding what a call gives back", () => {
  const CALL = "self.repo.save"
  const memberCall = async (...assignments: string[]) => {
    const source = py(
      "class Service:",
      "    def __init__(self, other):",
      ...assignments.map((line) => `        ${line}`),
      "    def run(self):",
      `        ${CALL}()`,
    )
    return callTo(source, "Service.run", CALL)
  }

  it.each([
    ["one assignment", ["self.repo = make()"], 3],
    ["one beside a None", ["self.repo = None", "self.repo = make()"], 4],
    ["one under an annotation naming no type", ["self.repo: Final = make()"], 3],
  ])("carries that call for %s", async (_label, assignments, line) => {
    const call = await memberCall(...assignments)

    expect(call.receiverType).toBeUndefined()
    expect(call.receiverCall).toEqual({ target: "make", line })
  })

  it.each([
    ["two calls", ["self.repo = make()", "self.repo = build()"]],
    ["a call and another value", ["self.repo = make()", "self.repo = other"]],
    ["a part of what the call gives back", ["self.repo, self.log = make()"]],
    ["what a call is added to", ["self.repo += make()"]],
    ["a call and what a `with` enters", ["self.repo = make()", "with build() as self.repo: pass"]],
    ["a call and what a `for` steps over", ["self.repo = make()", "for self.repo in other: pass"]],
    [
      "a constructed value and part of what a `with` enters",
      ["self.repo = Repo()", "with build() as (self.repo, log): pass"],
    ],
  ])("carries none for %s", async (_label, assignments) => {
    const call = await memberCall(...assignments)

    expect(call.receiverType).toBeUndefined()
    expect(call.receiverCall).toBeUndefined()
  })
})

it.each(["for shared in others: pass", "with build() as shared: pass", "import shared"])(
  "names no type for a class attribute that `%s` binds too",
  async (binding) => {
    const source = py(
      "class A:",
      "    shared = Repo()",
      `    ${binding}`,
      "    def run(self):",
      "        self.shared.save()",
    )

    expect((await callTo(source, "A.run", "self.shared.save")).receiverType).toBeUndefined()
  },
)

describe("what binds a call's head", () => {
  it.each([
    ["import os\ndef caller():\n    os.remove('x')", "os.remove", { importedReceiver: true }],
    ["def caller():\n    import os\n    os.remove('x')", "os.remove", { importedReceiver: true }],
    ["from m import make\ndef caller():\n    make().run()", "make.run", {}],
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

describe("the functions a call is handed by name", () => {
  it.each([
    ["an argument", "map(save, xs)", ["save"]],
    ["a keyword argument", "Thread(target=save, args=(1,))", ["save"]],
    ["a member of a module", "map(store.save, xs)", ["store.save"]],
    ["a method of the receiver", "bus.on('x', self.run)", ["self.run"]],
    ["a list's element", "gather([save, load])", ["save", "load"]],
    ["a tuple's and a set's element", "gather((save,), {load})", ["save", "load"]],
    ["a dictionary's value", "routes({'/a': save})", ["save"]],
    ["either side of a choice", "bus.on('x', save if fast else load)", ["save", "load"]],
    ["either side of a default", "bus.on('x', given or save)", ["given", "save"]],
    ["the right side of an `and`", "bus.on('x', given and save)", ["save"]],
    [
      "what `*` and `**` unpack",
      "run(*[save], **{'cb': load, **{'x': given}})",
      ["save", "load", "given"],
    ],
    ["one an expression names", "run((cb := save))", ["save"]],
    ["a member of what a call gives back", "map(store.open().put, xs)", ["store.open.put"]],
    ["a member of an element", "map(store[0].put, xs)", []],
    ["one in parentheses", "map((save), xs)", ["save"]],
    ["a name that is itself unpacked", "run(*save, **load)", []],
    ["a parameter", "map(xs)", []],
    ["a name nothing binds", "map(missing, xs)", []],
    ["what a call gives back", "map(make(1), xs)", []],
    ["a literal", "log('save', 1, None)", []],
  ])("are read from %s", async (_, body, targets) => {
    const source = py(
      "from .handlers import given, load, save, store",
      "class C:",
      "    def caller(self, xs):",
      `        ${body}`,
    )
    const { passed } = await walkOf(source, "C.caller")
    expect((passed ?? []).map(({ target }) => target)).toEqual(targets)
  })

  it.each([
    "atexit.unregister(save)",
    "bus.off('x', save)",
    "bus.remove_listener('x', save)",
    "future.remove_done_callback(save)",
    "handlers.remove(save)",
    "post_save.disconnect(save)",
    "pub.unsubscribe(save, 'x')",
  ])("are none of `%s`, which stops the function running", async (call) => {
    const source = py("from .handlers import save", "def caller():", `    ${call}`)
    expect((await walkOf(source, "caller")).passed ?? []).toEqual([])
  })
})
