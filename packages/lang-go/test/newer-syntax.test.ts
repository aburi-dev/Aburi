import { reportedChanges, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { callsOf, editOf, go, parseSource, rulesOf, symbolNamed, symbolsOf } from "./fixtures/go"

const workspace = useScratchWorkspace("go-newer-syntax")

async function errorsOf(source: string): Promise<string[]> {
  return (await parseSource(source)).errors.map(({ line, message }) => `${line}: ${message}`)
}

async function targetsOf(source: string, qname: string): Promise<string[]> {
  return (await callsOf(source, qname)).map((call) => call.target)
}

const inside = (...body: string[]) => go("func f() {", ...body.map((line) => `\t${line}`), "}")

describe("the syntax each Go release added", () => {
  it.each([
    ["1.9", "a type alias", go("type ID = string")],
    ["1.13", "number literals", go("var n = 0b1010 + 0o17 + 1_000 + 0x1p-2 + 3i")],
    ["1.17", "a slice as an array's pointer", inside("_ = (*[4]int)(xs)")],
    [
      "1.18",
      "a generic function",
      go("func Map[T, U any](xs []T, f func(T) U) []U { return nil }"),
    ],
    [
      "1.18",
      "a generic type and its methods",
      go("type List[T any] []T", "func (l List[T]) Len() int { return len(l) }"),
    ],
    [
      "1.18",
      "a constraint's union",
      go("type Number interface{ ~int | ~float64 }", "func Sum[N ~int | ~uint](ns ...N) {}"),
    ],
    [
      "1.18",
      "an instantiation",
      inside("_ = Map[int, string]", "Map[int, string](xs, f)", "var _ List[List[int]]"),
    ],
    ["1.20", "a slice as an array", inside("_ = [4]int(xs)")],
    ["1.21", "min, max and clear", inside("clear(m)", "_ = min(1, max(a, b), 3)")],
    ["1.22", "a range over an integer", inside("for i := range 10 { use(i) }", "for range n {}")],
    ["1.23", "a range over a function", inside("for k, v := range maps.All(m) { use(k, v) }")],
    ["1.24", "a generic type alias", go("type Set[T comparable] = map[T]struct{}")],
    ["1.26", "`new` given a value", inside("p := new(n + 1)", "use(p)")],
    [
      "1.26",
      "a type parameter's constraint naming its own type",
      go("type Adder[A Adder[A]] interface{ Add(A) A }"),
    ],
    [
      "1.27",
      "a method's type parameters",
      go("func (c *Command) WithBytes[T string | []byte](v T) *Command { return c }"),
    ],
    ["1.27", "a promoted field as a literal's key", inside("_ = Admin{User.Name: name}")],
  ])("Go %s: %s", async (_release, _what, source) => {
    expect(await errorsOf(source)).toEqual([])
  })
})

describe("`new` given a value", () => {
  it.each([
    ["n + 1", []],
    ["-1", []],
    ['"text"', []],
    ["!ok", []],
    ["&n", []],
    ["items[0]", []],
    ["x.(Saver)", []],
    ["Options{Retries: new(3)}", ["new"]],
    ["new(new(1))", ["new", "new"]],
    ["open()", ["open"]],
    ["new(open(new(2)))", ["new", "open", "new"]],
    ["func() int { return read(1) }()", ["<computed>", "read"]],
    ["\n\t\tn + // new(1)\n\t\t\tparse(`new(1)`),\n\t", ["parse"]],
  ])("reads new(%s), and the function around it whole", async (value, targets) => {
    const source = inside(`p := new(${value})`, "after(p)")

    expect(await errorsOf(source)).toEqual([])
    expect(await targetsOf(source, "f")).toEqual(["new", ...targets, "after"])
  })

  it.each([
    ["Repo", "Repo.Reset"],
    ["store.Repo", "store.Repo.Reset"],
    ["List[int]", "List.Reset"],
    ["[]int", "<computed>.Reset"],
    ["map[string]int", "<computed>.Reset"],
    ["func(int) error", "<computed>.Reset"],
    ["struct{ N int }", "<computed>.Reset"],
  ])("leaves %s the type it allocates beside a call given a value", async (type, target) => {
    const source = inside(`new(${type}).Reset()`, "use(new(1))")

    expect(await errorsOf(source)).toEqual([])
    expect(await targetsOf(source, "f")).toEqual([target, "new", "use", "new"])
  })

  it("keeps the source's own text", async () => {
    const [rule] = await rulesOf(inside("if *new(n + 1) > 2 {", "\treturn", "}"), "f")

    expect(rule).toMatchObject({ type: "guard", condition: "*new(n + 1) > 2" })
  })

  it("reads the call of a `make` the file declares itself", async () => {
    const source = go("func make(n int) int { return n }", "func f() { use(make(100)) }")

    expect(await errorsOf(source)).toEqual([])
    expect(await targetsOf(source, "f")).toEqual(["use", "make"])
  })
})

describe("a method's type parameters", () => {
  const signatureOf = async (source: string, qname: string) =>
    (await symbolNamed(source, qname)).signature

  it("are in its signature, as a function's are", async () => {
    const written = "[K comparable, V, W any, F func(k K) V](key K, f F) (V, error)"
    const method = await signatureOf(go(`func (c *Cache) Load${written} { return }`), "Cache.Load")

    expect(method?.typeParameters).toEqual(["K comparable", "V any", "W any", "F func(k K) V"])
    const load = await signatureOf(go(`func Load${written} { return }`), "Load")
    expect(method).toEqual({ ...load, receiver: "pointer", receiverName: "c" })
  })

  it("stand beside its receiver's", async () => {
    const source = go(
      "type List[T any] []T",
      "func (l List[T]) Map[U any](f func(T) U) List[U] {",
      "\tvar zero U",
      "\tzero.Reset()",
      "\treturn List[U]{f(l[0])}",
      "}",
    )

    expect(await errorsOf(source)).toEqual([])
    expect((await signatureOf(source, "List.Map"))?.typeParameters).toEqual(["U any"])
    expect(await targetsOf(source, "List.Map")).toEqual(["zero.Reset", "f"])
  })

  it.each([
    ["on several lines", "[\n\tK comparable, // the key\n\tV any,\n]", ["K comparable", "V any"]],
    [
      "constrained by a method of `new`'s name",
      "[T interface{ new() T }]",
      ["T interface{ new() T }"],
    ],
    ["constrained by an array sized by a call", '[T [len("ab")]int]', ['T [len("ab")]int']],
  ])("are read %s", async (_how, list, typeParameters) => {
    const source = go(`func (r *Repo) Get${list}(v any) *int { return new(1) }`, "func after() {}")

    expect(await errorsOf(source)).toEqual([])
    expect((await symbolsOf(source)).map((symbol) => symbol.name)).toEqual(["Repo.Get", "after"])
    expect((await signatureOf(source, "Repo.Get"))?.typeParameters).toEqual(typeParameters)
  })
})

describe("an edit to a function that uses newer syntax", () => {
  it.each([
    [
      "`new` given a value",
      "Store",
      (guard: string) =>
        go("func Store(n int) *int {", guard, "\tp := new(n + 1)", "\tsave(p)", "\treturn p", "}"),
    ],
    [
      "type parameters on a method",
      "Command.WithBytes",
      (guard: string) =>
        go(
          "func (c *Command) WithBytes[T string | []byte](v T) *Command {",
          guard,
          "\tc.body = append(c.body, v...)",
          "\treturn c",
          "}",
        ),
    ],
  ])("reports the guard lost beside %s as a logic change", async (_what, name, source) => {
    const { diff } = await editOf(
      workspace,
      "pkg/a.go",
      source('\tif blocked { panic("blocked") }'),
      source(""),
    )

    expect(reportedChanges(diff)).toEqual([`changed ${name}: logic syntax`])
  })

  it("reports a changed constraint of a method as an api change", async () => {
    const source = (constraint: string) =>
      go(`func (c *Cache) Get[T ${constraint}](v T) { c.put(v) }`)
    const { diff } = await editOf(workspace, "pkg/a.go", source("any"), source("comparable"))

    expect(reportedChanges(diff)).toEqual(["changed Cache.Get: api"])
  })
})

describe("what newer syntax does not explain", () => {
  it("stays an error where it is, beside newer syntax that is read", async () => {
    const source = go(
      "func f() *int { return new(1) }",
      "func (r *Repo) Get[T any](v T) {}",
      "func broken() { x := }",
      "func after() {}",
    )

    expect(await errorsOf(source)).toEqual(["5: missing token"])
    expect((await symbolsOf(source)).map((symbol) => symbol.name)).toEqual(
      expect.arrayContaining(["f", "Repo.Get", "after"]),
    )
  })

  it.each([
    "func f() { new(1 + ) }",
    "func f() { new( }",
    "func (r *Repo) Get[T any(v T) {}",
    "func (r *Repo) Get[1 + 2](v int) {}",
    'func f() { s := "new(1) }',
  ])("leaves %s an error", async (source) => {
    expect(await errorsOf(go(source))).not.toEqual([])
  })
})
