import { describe, expect, it } from "vitest"
import { callsOf, callTo, go, walkOf } from "./fixtures/go"

function caller(...body: string[]): string {
  return go(
    'import "example.com/store"',
    "",
    "type Repo struct{ db *DB }",
    "type Status int",
    "type List[T any] []T",
    "",
    "func Map[T any](xs []T) []T { return xs }",
    "",
    "func caller(items []*Repo, open func() *Repo, x any, p *Repo, n int, fp *func(int)) {",
    ...body.map((line) => `\t${line}`),
    "}",
  )
}

async function targetsOf(...body: string[]): Promise<string[]> {
  return (await callsOf(caller(...body), "caller")).map((call) => call.target)
}

describe("the target a call is recorded under", () => {
  it.each([
    ["f()", "f"],
    ["p.db.Exec()", "p.db.Exec"],
    ["open().Save()", "open.Save"],
    ["items[0].Save()", "items.<computed>.Save"],
    ["func() {}()", "<computed>"],
    ["Repo{}.Save()", "Repo.Save"],
    ["(&Repo{}).Save()", "Repo.Save"],
    ["store.Repo{}.Save()", "store.Repo.Save"],
    ["x.(Saver).Save()", "x.Save"],
    ["Map[int](nil)", "Map"],
    ["store.Map[int](nil)", "store.Map"],
    ["new(Repo).Save()", "Repo.Save"],
    ["new(store.Repo).Save()", "store.Repo.Save"],
    ["(*fp)(n)", "<computed>"],
    ["new(items[n]).Save()", "items.<computed>.Save"],
    ["new(p.repos[n]).Save()", "p.repos.<computed>.Save"],
    ["new(List[int]).Len()", "List.Len"],
    ["new(store.List[int]).Len()", "store.List.Len"],
  ])("%s is %s", async (call, target) => {
    expect(await targetsOf(call)).toContain(target)
  })

  it.each([
    "_ = int(n)",
    '_ = []byte("a")',
    "_ = (*Repo)(p)",
    "_ = Status(n)",
    "_ = List[int](nil)",
    "_ = map[string]int(nil)",
    "_ = (*store.Repo)(p)",
    "_ = (*Other)(p)",
  ])("records no call for the conversion %s", async (conversion) => {
    expect(await targetsOf(conversion)).toEqual([])
  })

  it("records a call through a called receiver with the call it was made on", async () => {
    const call = await callTo(caller("open().Save()"), "caller", "open.Save")

    expect(call).toMatchObject({
      dynamicReceiver: true,
      receiverCall: { target: "open", line: 12 },
    })
  })

  it.each([
    ["q.Where", ["Order", "First"]],
    ["q.Where.Order", ["First"]],
    ["q.Where.Order.First", undefined],
  ])("records the members called down a chain on %s", async (target, chained) => {
    const source = caller("q := store.Query()", "q.Where(1).Order().First()")

    expect((await callTo(source, "caller", target)).chainedCalls).toEqual(chained)
  })
})

describe("a call through an element the grammar reads as an instantiation", () => {
  const dispatcher = (call: string): string =>
    go(
      'import "example.com/store"',
      "",
      "var handlers = map[string]func(int, int){}",
      "",
      "type Router struct{ fns []func(int) }",
      "",
      "func Map[T any](xs []T) []T { return xs }",
      "",
      "func caller(fns []func(int), r *Router, i int, k string) {",
      `\t${call}`,
      "}",
    )

  it.each([
    ["fns[i](1)", "fns.<computed>"],
    ["fns[i](1, 2)", "fns.<computed>"],
    ["handlers[r.Method](i, i)", "handlers.<computed>"],
    ["handlers[k](i, i)", "handlers.<computed>"],
    ["r.fns[i](1)", "r.fns.<computed>"],
    ["fns[i](1).Close()", "fns.<computed>.Close"],
    ["r.fns[Kind](1)", "r.fns.<computed>"],
    ["r.fns[store.Kind](1, 2)", "r.fns.<computed>"],
    ["r.Get[i](1)", "r.Get.<computed>"],
    ["fns[true](1)", "fns.<computed>"],
    ["fns[0]()", "fns.<computed>"],
    ["Others[i](1)", "Others.<computed>"],
    ["Others[i](1, 2)", "Others.<computed>"],
    ["Others[r.Method]()", "Others.<computed>"],
    ['Others["get"]()', "Others.<computed>"],
    ["Others[i+1]()", "Others.<computed>"],
    ["Others[*r.kind](1)", "Others.<computed>"],
    ["Others[*r.kind]()", "Others.<computed>"],
    ["Others[Key{}.kind]()", "Others.<computed>"],
    ["store.Handlers[k](1)", "store.Handlers.<computed>"],
    ["store.Handlers[-i]()", "store.Handlers.<computed>"],
  ])("%s is %s, through a receiver no name spells", async (call, target) => {
    const [recorded] = await callsOf(dispatcher(call), "caller")

    expect(recorded).toMatchObject({ target, dynamicReceiver: true })
  })

  it.each([
    ["Map[int](nil)", "Map"],
    ["store.Map[int](nil)", "store.Map"],
    ["Other[int](nil)", "Other"],
    ["Map[int]()", "Map"],
    ["Map[int](i, i)", "Map"],
    ["Map[*Router]()", "Map"],
    ["(Map[int])()", "Map"],
    ["store.New[int]()", "store.New"],
    ["store.Of[store.Key](i, i)", "store.Of"],
    ["store.Of[*store.Key]()", "store.Of"],
    ["Other[int]()", "Other"],
    ["Map[int, string]()", "Map"],
    ["Map[int, string](i)", "Map"],
    ["Map[int, string](i, i)", "Map"],
    ["store.Pair[store.Key, int]()", "store.Pair"],
    ["r.Get[int]()", "r.Get"],
    ["r.Get[int](1)", "r.Get"],
    ["r.Get[store.Key](1)", "r.Get"],
    ["r.Get[int](1, 2)", "r.Get"],
    ["r.Get[int, string](1)", "r.Get"],
    // Another file may declare both as values, which one file cannot tell from a function and a type.
    ["Other[Another]()", "Other"],
    ["Other[Another](i, i)", "Other"],
    // An import can bind a package under another name than its path gives.
    ["Other[uuid.UUID](1)", "Other"],
    ["Other[*uuid.UUID](1)", "Other"],
    ["Other[uuid.UUID]()", "Other"],
    ["Other[*uuid.UUID]()", "Other"],
  ])("%s instantiates the function %s", async (call, target) => {
    const [recorded] = await callsOf(dispatcher(call), "caller")

    expect(recorded?.target).toBe(target)
    expect(recorded?.dynamicReceiver).toBeUndefined()
  })
})

describe("a selection off a value before type arguments or an index", () => {
  const registry = (call: string): string =>
    go(
      'import "example.com/store"',
      "",
      "type Handlers map[Kind]func(int)",
      "type Reg struct{ handlers Handlers }",
      "type Alias = Reg",
      "type Base struct{ *Reg }",
      "type Cyclic struct{ *Cyclic }",
      "type Loop Loop",
      "type Service struct {",
      "\tBase",
      "\tstore.Mixin",
      "\treg *Reg",
      "\talias Alias",
      "\tregs map[string][]*Reg",
      "\tinline struct{ handlers Handlers }",
      "}",
      "type Shadowing struct{ Base }",
      "",
      "func (s *Shadowing) handlers[K any](n int) {}",
      "",
      "var shared struct{ handlers Handlers }",
      "var made = &Reg{}",
      "var first, second = second.reg, first.reg",
      "",
      "func caller(s *Service, own *Shadowing, c *Cyclic, l Loop, rest ...Reg) {",
      "\ttype local struct{ Reg }",
      "\theld, copied := s.reg, new(*s.reg)",
      "\tvar nested local",
      `\t${call}`,
      "}",
    )

  it.each([
    ["a field of a field", "s.reg.handlers"],
    ["a field an alias's struct declares", "s.alias.handlers"],
    ["a promoted field", "s.handlers"],
    ["a field of an embedded struct", "s.Base.Reg.handlers"],
    ["a field of an inline struct", "s.inline.handlers"],
    ["a variable's inline struct", "shared.handlers"],
    ["a variable the file constructs", "made.handlers"],
    ["a type the function declares", "nested.handlers"],
    ["a local that holds a field", "held.handlers"],
    ["a local that holds a copy", "copied.handlers"],
  ])("calls an element of %s", async (_what, selection) => {
    const calls = await Promise.all(
      ["(1)", "()", "(1, 2)"].map((args) =>
        callsOf(registry(`${selection}[Create]${args}`), "caller"),
      ),
    )

    for (const recorded of calls) {
      expect(recorded).toContainEqual(
        expect.objectContaining({ target: `${selection}.<computed>`, dynamicReceiver: true }),
      )
    }
  })

  it.each([
    ["s.regs[name][0].handlers[Create](1)", "s.regs.<computed>.<computed>.handlers.<computed>"],
    ["(*s.reg).handlers[Create](1)", "<computed>.handlers.<computed>"],
    ["Reg{}.handlers[Create](1)", "Reg.handlers.<computed>"],
    ["s.any.(*Reg).handlers[Create](1)", "s.any.handlers.<computed>"],
  ])("calls an element of the field %s reads", async (call, target) => {
    expect((await callsOf(registry(call), "caller")).map((made) => made.target)).toContain(target)
  })

  it.each([
    ["a field's type does not declare", "s.reg.Get"],
    ["a method declares over a promoted field", "own.handlers"],
    ["a struct that embeds itself does not declare", "c.handlers"],
    ["a type declared as itself does not say", "l.handlers"],
    ["another package's type may declare", "s.Mixin.handlers"],
    ["a variadic parameter has none of", "rest.handlers"],
    ["variables declared by each other do not say", "first.handlers"],
  ])("instantiates a generic method where the name is one %s", async (_what, selection) => {
    const calls = await callsOf(registry(`${selection}[Create](1)`), "caller")

    expect(calls.map((made) => made.target)).toContain(selection)
  })
})

describe("a method called on what new allocates", () => {
  it("reads new(T).M() as T{}.M() reads, with no call for its receiver", async () => {
    const call = await callTo(caller("new(Repo).Save()"), "caller", "Repo.Save")

    expect(call.dynamicReceiver).toBeUndefined()
    expect(call.receiverCall).toBeUndefined()
  })

  it.each([
    ["new(Repo{db: nil}).Save()", "Repo.Save"],
    ["new(store.Repo{}).Save()", "store.Repo.Save"],
    ["new(new(Repo{})).Save()", "Repo.Save"],
    ["new(p.db).Save()", "p.db.Save"],
  ])("reads the receiver of %s as the value new copies", async (call, target) => {
    const recorded = await callTo(caller(call), "caller", target)

    expect(recorded.receiverCall).toBeUndefined()
  })

  it("reads the call whose result new copies as the receiver's", async () => {
    expect(await callTo(caller("new(open()).Save()"), "caller", "open.Save")).toMatchObject({
      dynamicReceiver: true,
      receiverCall: { target: "open", line: 12 },
    })
  })

  it("reads a new the function declares as any call", async () => {
    const source = go("func caller(new func(int) *Repo) {", "\tnew(1).Save()", "}")

    expect(await callTo(source, "caller", "new.Save")).toMatchObject({
      dynamicReceiver: true,
      receiverCall: { target: "new", line: 4 },
    })
  })
})

describe("what a call's receiver is known to be", () => {
  it.each([
    ["p.Save()", "p.Save", "Repo"],
    ["r := &Repo{}\n\tr.Save()", "r.Save", "Repo"],
    ["r := Repo{db: nil}\n\tr.Save()", "r.Save", "Repo"],
    ["r := new(Repo)\n\tr.Save()", "r.Save", "Repo"],
    ["r := new(Repo{db: nil})\n\tr.Save()", "r.Save", "Repo"],
    ["var r *Repo\n\tr.Save()", "r.Save", "Repo"],
    ["var r store.Repo\n\tr.Save()", "r.Save", "store.Repo"],
    ["r := List[int]{}\n\tr.Len()", "r.Len", "List"],
    ["p.db.Exec()", "p.db.Exec", "DB"],
    ["r := new(store.List[int])\n\tr.Len()", "r.Len", "store.List"],
    ["x.(*Repo).Save()", "x.Save", "Repo"],
    ["switch s := x.(type) {\n\tcase *Repo:\n\t\ts.Save()\n\t}", "s.Save", "Repo"],
  ])("%j carries the receiver type of %s, %s", async (body, target, type) => {
    expect((await callTo(caller(body), "caller", target)).receiverType).toBe(type)
  })

  it("reads the type of the receiver a method is declared on", async () => {
    const source = go(
      "type Service struct {",
      "\t*Base",
      "\trepo Repo",
      "}",
      "func (s *Service) Run() {",
      "\ts.Close()",
      "\ts.repo.Save()",
      "\ts.Base.Close()",
      "}",
    )

    expect((await callTo(source, "Service.Run", "s.Close")).receiverType).toBe("Service")
    expect((await callTo(source, "Service.Run", "s.repo.Save")).receiverType).toBe("Repo")
    expect((await callTo(source, "Service.Run", "s.Base.Close")).receiverType).toBe("Base")
  })

  it.each([
    ["an embedded struct promotes", "s Service"],
    ["a struct written in place declares", "s struct{ repo *Repo }"],
    ["the struct an alias names declares", "s Alias"],
  ])("reads the type of a field %s", async (_what, parameter) => {
    const source = go(
      "type Base struct{ repo *Repo }",
      "type Service struct{ *Base }",
      "type Alias = Base",
      `func caller(${parameter}) { s.repo.Save() }`,
    )

    expect((await callTo(source, "caller", "s.repo.Save")).receiverType).toBe("Repo")
  })

  it("reads a package-level variable's type where the file declares it once", async () => {
    const source = go(
      "var defaultRepo = &Repo{}",
      "var a, b = NewA(), NewB()",
      "func caller() {",
      "\tdefaultRepo.Save()",
      "\ta.Run()",
      "}",
    )

    expect(await callTo(source, "caller", "defaultRepo.Save")).toMatchObject({
      receiverType: "Repo",
    })
    expect((await callTo(source, "caller", "a.Run")).receiverType).toBeUndefined()
  })

  it.each([
    ["r, err := Open()", { target: "Open", line: 12 }],
    ["r := Open()", { target: "Open", line: 12 }],
    ["r := new(Open())", { target: "Open", line: 12 }],
    ["err, r := Open()", undefined],
  ])("a local bound by %s carries the call it holds", async (binding, site) => {
    const source = caller(binding, "r.Save()")

    expect((await callTo(source, "caller", "r.Save")).receiverCall).toEqual(site)
  })

  it.each([
    "new(n)",
    "new(items[0])",
    "new(items[n])",
    "new(store.items[n])",
    "new(store.Default)",
    "new(true)",
    "new(p.db)",
    "new(*p)",
    "new((*p))",
    "new(*items[n])",
    "new(*store.db)",
  ])("names no type for a local holding %s", async (value) => {
    const source = go(
      "func caller(items []*Repo, p *Repo, n int) {",
      "\tstore := p",
      `\tr := ${value}`,
      "\tr.Save()",
      "}",
    )

    expect((await callTo(source, "caller", "r.Save")).receiverType).toBeUndefined()
  })

  it("names no type for a type parameter or a variadic parameter", async () => {
    const source = go(
      "func caller[T Saver](t T, rest ...*Repo) {",
      "\tt.Save()",
      "\trest.Save()",
      "}",
    )

    expect((await callTo(source, "caller", "t.Save")).receiverType).toBeUndefined()
    expect((await callTo(source, "caller", "rest.Save")).receiverType).toBeUndefined()
  })
})

describe("what binds a call's head", () => {
  it.each([
    ["store.Open()", "store.Open", { importedReceiver: true }],
    ["store.Open().Save()", "store.Open.Save", {}],
    ["p.Save()", "p.Save", { localHead: true }],
    ["for _, r := range items {\n\t\tr.Save()\n\t}", "r.Save", { localHead: true }],
    ["const helper = 1\n\t_ = helper.String()", "helper.String", { localHead: true }],
    ["type helper struct{}\n\thelper{}.Run()", "helper.Run", { localHead: true }],
    ["_ = len(items)", "len", { unboundHead: true }],
    ["panic(1)", "panic", { unboundHead: true }],
    ["helper()", "helper", {}],
    ["Map(items)", "Map", {}],
  ])("%j records %s with %j", async (body, target, flags) => {
    const call = await callTo(caller(body), "caller", target)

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

  it("reads a name a local declares after the call as the package's", async () => {
    const source = caller("helper()", "helper := func() {}", "helper()")
    const calls = (await callsOf(source, "caller")).filter((call) => call.target === "helper")

    expect(calls.map((call) => call.localHead)).toEqual([undefined, true])
  })
})

describe("a call's arguments", () => {
  it("reads each literal argument's value", async () => {
    const call = await callTo(
      caller("send(\"/users\", `raw`, 3, 0x1F, true, nil, 'a', n)"),
      "caller",
      "send",
    )

    expect(call).toMatchObject({
      argumentCount: 8,
      literalArgs: ["/users", "raw", "3", "0x1F", "true", "nil", "'a'", null],
    })
  })

  it("tells apart strings that differ in a byte no UTF-8 sequence takes", async () => {
    const call = await callTo(
      caller(
        'send("\\x89PNG", "\\x8aPNG", "\\\\x89PNG", "\\xe2\\x82\\xac", "\\xef\\xbb\\xbfa", "\\xc0\\xaf", "\\xe0\\x80\\xaf", "\\xed\\xa0\\x80")',
      ),
      "caller",
      "send",
    )

    expect(call.literalArgs).toEqual([
      "\udc89PNG",
      "\udc8aPNG",
      "\\x89PNG",
      "€",
      "\ufeffa",
      "\udcc0\udcaf",
      "\udce0\udc80\udcaf",
      "\udced\udca0\udc80",
    ])
  })

  it("reads a keyed struct or map literal argument by each key's name", async () => {
    const call = await callTo(
      caller('send(&Options{Path: "/users", Retries: 2, Body: n}, map[string]any{"mode": "fast"})'),
      "caller",
      "send",
    )

    expect(call.objectArgs).toEqual([
      { Path: "/users", Retries: "2", Body: null },
      { mode: "fast" },
    ])
  })

  it("reads no object from a literal written with an element without a key", async () => {
    const call = await callTo(caller('send(Options{"/users", 2}, n)'), "caller", "send")

    expect(call.objectArgs).toBeUndefined()
  })
})

describe("the calls a body holds", () => {
  it("holds the calls of a function literal written inside it", async () => {
    const source = caller("go func() {", "\thidden()", "}()", "defer cleanup()")

    expect((await callsOf(source, "caller")).map((call) => call.target).sort()).toEqual([
      "<computed>",
      "cleanup",
      "hidden",
    ])
  })
})

describe("the functions a call is handed by name", () => {
  it.each([
    ["a function", "each(helper)", ["helper"]],
    ["a package's function", 'mux.HandleFunc("/a", store.List)', ["store.List"]],
    ["a method value", "each(p.db.Exec)", ["p.db.Exec"]],
    ["what a conversion converts", "mux.Handle(store.Handler(helper))", ["helper"]],
    ["a composite literal's field", "run(Options{OnErr: helper, Retries: n})", ["helper"]],
    ["one behind an address", "run(&Options{OnErr: helper})", ["helper"]],
    [
      "a composite literal's element",
      "run([]func(){helper, store.List})",
      ["helper", "store.List"],
    ],
    ["what `...` spreads", "each([]func(){helper}...)", ["helper"]],
    ["one given its type argument", "each(helper[int], store.Conv[int])", ["helper", "store.Conv"]],
    [
      "one given several",
      "each(helper[int, string], store.Conv[int, []string])",
      ["helper", "store.Conv"],
    ],
    ["a member of what a call gives back", "each(store.Open().Put)", ["store.Open.Put"]],
    ["a parameter", "each(open)", []],
    ["what a call gives back", "each(open())", []],
    ["an element", "each(items[0], items[n])", []],
    ["a literal", 'log("helper", 1)', []],
  ])("are read from %s", async (_, body, targets) => {
    const { passed } = await walkOf(caller(body), "caller")
    expect((passed ?? []).map(({ target }) => target)).toEqual(targets)
  })
})
