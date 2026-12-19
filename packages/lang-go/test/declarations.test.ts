import { AMBIENT_DECLARATION_DERIVED_BY } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { go, symbolNamed, symbolsOf } from "./fixtures/go"

describe("what is a Symbol", () => {
  it.each([
    ["func F() {}", "F", "function", ["go:function-declaration"]],
    ["func (r *Repo) Save() {}", "Repo.Save", "method", ["go:method-declaration"]],
    ['func (Repo) Name() string { return "r" }', "Repo.Name", "method", ["go:method-declaration"]],
    ["func (l *List[T]) Push(v T) {}", "List.Push", "method", ["go:method-declaration"]],
    ["type User struct{ Name string }", "User", "class", ["go:type-declaration", "go:struct"]],
    [
      "type Store interface{ Get() }",
      "Store",
      "interface",
      ["go:type-declaration", "go:interface"],
    ],
    ["type Status int", "Status", "class", ["go:type-declaration"]],
    ["type Handler func(int) error", "Handler", "class", ["go:type-declaration"]],
    ["type ID = string", "ID", "type", ["go:type-alias"]],
    ["const Max = 10", "Max", "const", ["go:const-declaration"]],
    ["var Default = 1", "Default", "variable", ["go:var-declaration"]],
  ])("%s is %s, a %s", async (source, qname, kind, derivedBy) => {
    const symbol = await symbolNamed(go(source), qname)
    expect({ kind: symbol.kind, derivedBy: symbol.derivedBy }).toEqual({ kind, derivedBy })
  })

  it("reads each name of a grouped declaration, and none of `_` or a function's own", async () => {
    const source = go(
      "type (",
      "  A int",
      "  B = A",
      ")",
      "const (",
      "  X, Y = 1, 2",
      "  _ = 3",
      ")",
      "var _ Store = (*Repo)(nil)",
      "func _() {}",
      "func F() {",
      "  type local struct{}",
      "  const inner = 1",
      "  var v = 2",
      "  _ = v",
      "}",
    )
    expect((await symbolsOf(source)).map((symbol) => symbol.name)).toEqual([
      "A",
      "B",
      "F",
      "X",
      "Y",
    ])
  })

  it("folds a file's init functions into one Symbol, led by the first", async () => {
    const source = go("func init() { a() }", "", "func init() { b() }")
    const symbol = await symbolNamed(source, "init")
    expect(symbol.derivedBy).toEqual(["go:function-declaration", "go:declaration-merged"])
    expect(symbol.source.startLine).toBe(3)
    expect(
      symbol.mergedDeclarations?.map((declaration) => declaration.fullNode.startPosition.row),
    ).toEqual([4])
  })

  it("keeps a function without a body as one implemented outside Go", async () => {
    const symbol = await symbolNamed(go("func Sqrt(x float64) float64"), "Sqrt")
    expect(symbol.bodyNode).toBeNull()
    expect(symbol.derivedBy).toEqual(["go:function-declaration", AMBIENT_DECLARATION_DERIVED_BY])
  })

  it.each(["const", "var"])(
    "ranges a %s written alone from its keyword, and one of a group by itself",
    async (keyword) => {
      const source = go(
        `${keyword} Alone = 1`,
        "",
        `${keyword} (`,
        "  First = 1",
        "  Second = 2",
        ")",
      )
      const ranges = (await symbolsOf(source)).map((symbol) => [
        symbol.name,
        symbol.source.startLine,
        symbol.source.endLine,
      ])
      expect(ranges).toEqual([
        ["Alone", 3, 3],
        ["First", 6, 6],
        ["Second", 7, 7],
      ])
    },
  )
})

describe("visibility", () => {
  it.each([
    ["func Exported() {}", "Exported", "public"],
    ["func local() {}", "local", "package"],
    ["func (r *repo) Save() {}", "repo.Save", "public"],
    ["func (r *Repo) save() {}", "Repo.save", "package"],
    ["type Ünïcode int", "Ünïcode", "public"],
    ["var _hidden = 1", "_hidden", "package"],
  ])("%s is %s", async (source, qname, visibility) => {
    expect((await symbolNamed(go(source), qname)).visibility).toBe(visibility)
  })
})

describe("what a struct says about itself", () => {
  it("names each field, an embedded one by its type, and follows the first embedded type", async () => {
    const source = go(
      "type Repo struct {",
      "  *Base",
      "  store.Mixin",
      '  db, cache *store.DB `json:"db"`',
      "}",
    )
    const symbol = await symbolNamed(source, "Repo")
    expect({
      superclass: symbol.superclass,
      instanceMembers: symbol.instanceMembers,
      fields: symbol.fields,
    }).toEqual({
      superclass: "Base",
      instanceMembers: ["Base", "Mixin", "cache", "db"],
      fields: [
        { name: "Base", text: "*Base" },
        { name: "Mixin", text: "store.Mixin" },
        { name: "db", text: 'db, cache *store.DB "json:\\"db\\""' },
        { name: "cache", text: 'db, cache *store.DB "json:\\"db\\""' },
      ],
    })
  })

  it("names a field by the predeclared type it embeds, and follows none", async () => {
    const symbol = await symbolNamed(
      go("type Fault struct {", "  error", "  Code int", "}"),
      "Fault",
    )
    expect({
      superclass: symbol.superclass,
      instanceMembers: symbol.instanceMembers,
      fields: symbol.fields,
    }).toEqual({
      superclass: undefined,
      instanceMembers: undefined,
      fields: [
        { name: "error", text: "error" },
        { name: "Code", text: "Code int" },
      ],
    })
  })

  it("follows no type parameter a generic struct embeds", async () => {
    const symbol = await symbolNamed(go("type Box[T any] struct {", "  T", "  n int", "}"), "Box")
    expect(symbol.superclass).toBeUndefined()
    expect(symbol.fields).toEqual([{ name: "n", text: "n int" }])
  })

  it("lists the interfaces an interface embeds, a union or a constraint aside", async () => {
    const source = go(
      "type ReadCloser interface {",
      "  io.Reader",
      "  Closer",
      "  ~int | ~string",
      "  Close() error",
      "}",
    )
    expect((await symbolNamed(source, "ReadCloser")).interfaces).toEqual(["io.Reader", "Closer"])
  })
})

describe("what a variable says about its value", () => {
  it.each<[string, Record<string, unknown>]>([
    ["var r *store.DB", { valueType: "store.DB" }],
    ["var r = Repo{}", { valueType: "Repo" }],
    ["var r = &Repo{}", { valueType: "Repo" }],
    ["var r = new(store.Repo)", { valueType: "store.Repo" }],
    ["var r = NewRepo()", { valueCall: { target: "NewRepo", line: 3 } }],
    ["var r Repo = NewRepo()", { valueType: "Repo" }],
    ["var r = serve", { returns: { reference: "serve" } }],
    ["var r = http.HandleFunc", { returns: { reference: "http.HandleFunc" } }],
    ["var r int = 1", {}],
  ])("%s gives %j", async (source, expected) => {
    const symbol = await symbolNamed(go(source), "r")
    expect({
      ...(symbol.valueType === undefined ? {} : { valueType: symbol.valueType }),
      ...(symbol.valueCall === undefined ? {} : { valueCall: symbol.valueCall }),
      ...(symbol.returns === undefined ? {} : { returns: symbol.returns }),
    }).toEqual(expected)
  })

  it("runs a value that calls, receives or holds a function as the variable's body", async () => {
    const source = go(
      "var a = f()",
      "var b = <-ready",
      "var c = func() int { return 1 }",
      "var d = []int{1, 2}",
      "var e, g = split()",
    )
    const bodies = (await symbolsOf(source)).map((symbol) => [
      symbol.name,
      symbol.bodyNode?.text ?? null,
    ])
    expect(bodies).toEqual([
      ["a", "f()"],
      ["b", "<-ready"],
      ["c", "func() int { return 1 }"],
      ["d", null],
      ["e", "split()"],
      ["g", null],
    ])
  })
})
