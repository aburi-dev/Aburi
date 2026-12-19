import { compareShapeMembers } from "@aburi/core"
import { makeExtractionCtx } from "@aburi/test-support"
import type { ShapeMember } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { classifySymbolDropHint, describeShape } from "../src/index"
import { DEFAULT_PATH, go, symbolNamed } from "./fixtures/go"

async function hintOf(source: string, qname: string) {
  const symbol = await symbolNamed(source, qname)
  return classifySymbolDropHint(symbol, makeExtractionCtx(DEFAULT_PATH, source))
}

const member = (name: string, text: string = name): ShapeMember => ({ name, text })

/** The shape as the core records it: in name order, then text order. */
async function shapeOf(source: string, qname: string): Promise<ShapeMember[] | null> {
  const symbol = await symbolNamed(source, qname)
  const shape = describeShape(symbol, makeExtractionCtx(DEFAULT_PATH, source))
  return shape === null ? null : [...shape].sort(compareShapeMembers)
}

describe("the declarations a scan drops", () => {
  it.each([
    ["a struct of fields", go("type User struct {", "\tID int", "}"), "User", "pure DTO"],
    ["a defined type", go("type Status int"), "Status", "defined type"],
    ["a function type", go("type Handler func(int) error"), "Handler", "defined type"],
    ["a function of no statements", go("func f() {", "\t// later", "}"), "f", "empty body"],
    ["a method of no statements", go("func (Repo) Close() {}"), "Repo.Close", "empty body"],
  ])("%s", async (_label, source, qname, reason) => {
    expect(await hintOf(source, qname)).toEqual({ reason, category: "B" })
  })

  it.each([
    ["a struct of no fields, which only holds methods", go("type Service struct{}"), "Service"],
    ["a function with a statement", go("func f() {", "\tgo1()", "}"), "f"],
    ["a function declared without a body", go("func f() int"), "f"],
    ["a variable", go("var v = 1"), "v"],
  ])("keeps %s", async (_label, source, qname) => {
    expect(await hintOf(source, qname)).toBeNull()
  })

  it("drops a file's init functions only when every one of them is empty", async () => {
    const source = go("func init() {}", "func init() {", "\tsetup()", "}")

    expect(await hintOf(source, "init")).toBeNull()
  })
})

describe("a data model's shape", () => {
  it("is each field as written, one per name, an embedded one named by its type", async () => {
    const source = go(
      "type User[T any] struct {",
      "\t*Base",
      "\tstore.Mixin",
      '\tID, Owner int `json:"id"` // shown',
      "\tTags []T",
      "}",
    )

    expect(await shapeOf(source, "User")).toEqual([
      member("<>", "[T any]"),
      member("Base", "*Base"),
      member("ID", 'ID int "json:\\"id\\""'),
      member("Owner", 'Owner int "json:\\"id\\""'),
      member("Tags", "Tags []T"),
      member("store.Mixin"),
    ])
  })

  it("is each method and embedded type an interface writes", async () => {
    const source = go(
      "type Store interface {",
      "\tio.Closer",
      "\tGet(ctx context.Context, id string) (*User, error)",
      "\t~int | ~string",
      "}",
    )

    expect(await shapeOf(source, "Store")).toEqual([
      member("Get", "Get(ctx context.Context, id string) (*User, error)"),
      member("io.Closer"),
      member("~int | ~string"),
    ])
  })

  it.each([
    [go("type Status int"), "Status", [member("=", "= int")]],
    [go("type ID = string"), "ID", [member("=", "= string")]],
    [
      go("type Set[K comparable] map[K]struct{}"),
      "Set",
      [member("<>", "[K comparable]"), member("=", "= map[K]struct{}")],
    ],
  ])("is the underlying type of %j", async (source, qname, shape) => {
    expect(await shapeOf(source, qname)).toEqual(shape)
  })

  it("is nothing for a function", async () => {
    expect(await shapeOf(go("func f() {}"), "f")).toBeNull()
  })
})
