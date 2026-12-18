import { importEdge } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { decoratorReference, importsSeenBy, splitAliasedImportName } from "../src/import-edge"

describe("splitAliasedImportName", () => {
  it.each([
    ["a renamed import", "Controller as Ctrl", "Controller", "Ctrl"],
    ["an unaliased import, under its own name twice", "Controller", "Controller", "Controller"],
    ["a name that merely contains `as`", "classify", "classify", "classify"],
    ["a binding named `as` (`import { as as as }`)", "as as as", "as", "as"],
    ["an entry on its first separator", "a as b as c", "a", "b as c"],
    ["an aliased entry, trimming both halves", "  Controller  as  Ctrl ", "Controller", "Ctrl"],
    ["a bare entry, trimmed", "  Controller  ", "Controller", "Controller"],
    ["an empty local half, without repairing it", "Controller as ", "Controller", ""],
    ["an empty exported half, without repairing it", " as Ctrl", "", "Ctrl"],
    ["an empty entry", "", "", ""],
  ])("splits %s", (_entry, raw, imported, local) => {
    expect(splitAliasedImportName(raw)).toEqual({ imported, local })
  })
})

describe("decoratorReference", () => {
  it.each<[string, { name: string; qualifier?: string }, string, string]>([
    ["an unqualified decorator by its name", { name: "Get" }, "Get", "Get"],
    [
      "a decorator on a receiver by the receiver",
      { name: "Get", qualifier: "nest" },
      "nest",
      "Get",
    ],
    [
      "a decorator two segments deep by the first, reading the second from it",
      { name: "Get", qualifier: "lib.nest" },
      "lib",
      "nest",
    ],
    [
      "a deeper receiver the same way, its later segments left to the module",
      { name: "Get", qualifier: "lib.nest.http" },
      "lib",
      "nest",
    ],
  ])("reads %s", (_case, decorator, head, member) => {
    expect(decoratorReference(decorator)).toEqual({ head, member })
  })
})

describe("importsSeenBy", () => {
  const moduleLevel = [
    importEdge({ source: "a", symbols: ["load", "dump"], line: 1 }),
    importEdge({ source: "json", symbols: "*", namespaceBinding: "json", line: 2 }),
  ]

  it("hands every edge on where none binds in a Symbol", () => {
    expect(importsSeenBy(moduleLevel, "f")).toBe(moduleLevel)
  })

  it("reads a Symbol's own imports, and the module's less the names they bind again", () => {
    const own = importEdge({ source: "b", symbols: ["load"], line: 4, bindsIn: "f" })
    const json = importEdge({
      source: "ujson",
      symbols: "*",
      namespaceBinding: "json",
      bindsIn: "f",
    })
    const other = importEdge({ source: "c", symbols: ["dump"], line: 8, bindsIn: "g" })

    expect(importsSeenBy([...moduleLevel, own, json, other], "f")).toEqual([
      importEdge({ source: "a", symbols: ["dump"], line: 1 }),
      importEdge({ source: "json", symbols: "*", line: 2 }),
      own,
      json,
    ])
  })
})
