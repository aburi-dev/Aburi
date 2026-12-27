import { describe, expect, it } from "vitest"
import { go, symbolNamed } from "./fixtures/go"

async function signatureOf(source: string, qname: string) {
  const { signature } = await symbolNamed(source, qname)
  if (signature === null) throw new Error(`${qname} has no signature`)
  return signature
}

describe("a function's signature", () => {
  it("reads one input for each name, an unnamed one as `_` and a variadic one as rest", async () => {
    const signature = await signatureOf(
      go("func f(a, b int, s []string, _ bool, opts ...Option) {}"),
      "f",
    )

    expect(signature).toEqual({
      inputs: [
        { name: "a", type: "int" },
        { name: "b", type: "int" },
        { name: "s", type: "[]string" },
        { name: "_", type: "bool" },
        { name: "opts", type: "Option", rest: true },
      ],
      outputs: [],
      throws: [],
      async: false,
      generator: false,
      typeParameters: [],
    })
  })

  it("names an input written without a name `_`", async () => {
    const signature = await signatureOf(go("func f(int, *http.Request) {}"), "f")

    expect(signature.inputs).toEqual([
      { name: "_", type: "int" },
      { name: "_", type: "*http.Request" },
    ])
  })

  it.each([
    ["func f() error { return nil }", ["error"]],
    ["func f() (*Repo, error) { return nil, nil }", ["*Repo", "error"]],
    ["func f() (n, m int, err error) { return }", ["int", "int", "error"]],
    ["func f() map[string][]int { return nil }", ["map[string][]int"]],
    ["func f() <-chan struct{} { return nil }", ["<-chan struct{}"]],
  ])("gives each result of %s its type", async (source, outputs) => {
    expect((await signatureOf(go(source), "f")).outputs).toEqual(outputs)
  })

  it.each([
    [
      "func(ctx context.Context, a, b string, xs ...int) (n int, err error)",
      "func(context.Context, string, string, ...int) (int, error)",
    ],
    ["func(string) (err error)", "func(string) error"],
    ["map[string]func(id int) func(x T)", "map[string]func(int) func(T)"],
    ["interface{ Do(x int) error }", "interface{ Do(int) error }"],
  ])("reads the type %s without its names as %s", async (type, positional) => {
    const parameter = await signatureOf(go(`func f(cb ${type}) {}`), "f")
    const result = await signatureOf(go(`func f() ${type} { return nil }`), "f")
    const constraint = await signatureOf(go("func f[F interface{ Do(x int) }]() {}"), "f")

    expect(parameter.positionalTypes).toEqual([{ type, positional }])
    expect(result.positionalTypes).toEqual([{ type, positional }])
    expect(constraint.positionalTypes).toEqual([
      { type: "F interface{ Do(x int) }", positional: "F interface{ Do(int) }" },
    ])
  })

  it("says nothing of a function type that names no parameter", async () => {
    const signature = await signatureOf(go("func f(cb func(int, string) error) {}"), "f")

    expect(signature).not.toHaveProperty("positionalTypes")
  })

  it("leaves the receiver a method is declared on out of its inputs", async () => {
    const signature = await signatureOf(
      go("func (r *Repo) Save(id string) error { return nil }"),
      "Repo.Save",
    )

    expect(signature.inputs).toEqual([{ name: "id", type: "string" }])
  })

  it.each([
    ["(r *Repo)", "pointer"],
    ["(*Repo)", "pointer"],
    ["(r *Repo[K, V])", "pointer"],
    ["(r Repo)", "value"],
    ["(Repo)", "value"],
  ])("says whether a method declared on %s works on the value or a copy", async (on, receiver) => {
    expect(await signatureOf(go(`func ${on} Save() {}`), "Repo.Save")).toMatchObject({ receiver })
  })

  it.each([
    ["(r *Repo)", "r"],
    ["(repo Repo[K])", "repo"],
    ["(*Repo)", undefined],
    ["(_ *Repo)", undefined],
  ])("names the receiver a method declared on %s reads %s", async (on, name) => {
    const signature = await signatureOf(go(`func ${on} Save() {}`), "Repo.Save")
    expect(signature.receiverName).toBe(name)
  })

  it("states no receiver for a function", async () => {
    const signature = await signatureOf(go("func f() {}"), "f")
    expect(signature).not.toHaveProperty("receiver")
    expect(signature).not.toHaveProperty("receiverName")
  })

  it("writes one type parameter for each name, with its constraint", async () => {
    const signature = await signatureOf(
      go("func Map[K comparable, V, W any](m map[K]V, f func(V) W) map[K]W { return nil }"),
      "Map",
    )

    expect(signature.typeParameters).toEqual(["K comparable", "V any", "W any"])
  })
})

describe("what a call of a function gives back", () => {
  it.each([
    ["func f() *Repo { return nil }", { type: "Repo" }],
    ["func f() (Repo, error) { return Repo{}, nil }", { type: "Repo" }],
    ["func f() store.DB { return nil }", { type: "store.DB" }],
    ["func f() List[int] { return nil }", { type: "List" }],
  ])("is the named type of the first result of %s", async (source, returns) => {
    expect((await symbolNamed(go(source), "f")).returns).toEqual(returns)
  })

  it.each([
    "func f() error { return nil }",
    "func f() int { return 0 }",
    "func f[T any]() T { var t T; return t }",
    "func f() []Repo { return nil }",
    "func f() {}",
  ])("is no type for %s", async (source) => {
    expect((await symbolNamed(go(source), "f")).returns).toBeUndefined()
  })

  it("is none for a type parameter of the method's receiver", async () => {
    const source = go("func (l *List[T]) First() T { return l.items[0] }")

    expect((await symbolNamed(source, "List.First")).returns).toBeUndefined()
  })
})
