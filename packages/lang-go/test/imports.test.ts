import type { WrittenImportEdge } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { packageNameOf } from "../src/index"
import { parseSource } from "./fixtures/go"

async function edgesOf(source: string): Promise<WrittenImportEdge[]> {
  return (await parseSource(source)).imports
}

describe("the import edges a file writes", () => {
  it("writes one edge for each spec, single or grouped, at its own line", async () => {
    const source = [
      "package pkg",
      "",
      'import "fmt"',
      "",
      "import (",
      '\t"example.com/billing/v2"',
      "\tdb `example.com/store`",
      '\t_ "github.com/lib/pq"',
      '\t. "example.com/dsl"',
      ")",
    ].join("\n")

    expect(await edgesOf(source)).toEqual([
      { source: "fmt", symbols: "*", line: 3, dynamic: false, namespaceBinding: "fmt" },
      {
        source: "example.com/billing/v2",
        symbols: "*",
        line: 6,
        dynamic: false,
        namespaceBinding: "billing",
      },
      {
        source: "example.com/store",
        symbols: "*",
        line: 7,
        dynamic: false,
        namespaceBinding: "db",
      },
      { source: "github.com/lib/pq", symbols: [], line: 8, dynamic: false },
      { source: "example.com/dsl", symbols: [], line: 9, dynamic: false },
    ])
  })

  it("writes no edge for an import whose path is empty", async () => {
    expect(await edgesOf('package pkg\n\nimport ""\n')).toEqual([])
  })
})

describe("the name an import without an alias binds", () => {
  it.each([
    ["fmt", "fmt"],
    ["net/http", "http"],
    ["example.com/billing/v2", "billing"],
    ["example.com/billing/v10", "billing"],
    ["example.com/tools/v1", "v1"],
    ["gopkg.in/yaml.v3", "yaml"],
    ["github.com/mattn/go-sqlite3", "sqlite3"],
    ["github.com/acme/client-go", "client"],
    ["github.com/acme/redis.go", "redis"],
    ["github.com/acme/some-lib", "some_lib"],
    ["v2", "v2"],
  ])("%s binds %s", (path, name) => {
    expect(packageNameOf(path)).toBe(name)
  })
})
