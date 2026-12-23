import { symbolId } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { resolveCallGraph } from "../src/callgraph"
import { importsOf, params } from "./fixtures/callgraph"
import { makeSymbol } from "./fixtures/ir"

const MODULE = symbolId("ts:src/app.ts#<module>")

function referenced(
  names: readonly string[],
  overrides: {
    imports?: Parameters<typeof importsOf>[1]
    caller?: Parameters<typeof makeSymbol>[1]
  } = {},
) {
  const result = resolveCallGraph({
    symbols: [
      makeSymbol(MODULE, overrides.caller ?? {}),
      makeSymbol("ts:src/app.ts#app"),
      makeSymbol("ts:src/users.ts#router"),
      makeSymbol("ts:src/gone.ts#router", { dropped: true, dropReason: "test" }),
    ],
    importsByFile:
      overrides.imports === undefined ? new Map() : importsOf("src/app.ts", overrides.imports),
    references: new Map([[MODULE, names]]),
  })
  return Object.fromEntries(result.references.get(MODULE) ?? [])
}

describe("resolveCallGraph — references", () => {
  it("binds a name its own file declares at module level", () => {
    expect(referenced(["app"])).toEqual({ app: "ts:src/app.ts#app" })
  })

  it("binds a name an import brings in, as the call graph binds a call's head", () => {
    expect(
      referenced(["users"], { imports: { source: "./users", symbols: ["router as users"] } }),
    ).toEqual({ users: "ts:src/users.ts#router" })
  })

  it("binds a name the module declares though another function imports one of that name", () => {
    const imports = { source: "./users", symbols: ["router as app"], bindsIn: "other" }
    expect(referenced(["app"], { imports })).toEqual({ app: "ts:src/app.ts#app" })
  })

  it.each([
    ["a name nothing binds", ["missing"], {}],
    ["a parameter of the referring Symbol", ["app"], { caller: { signature: params("app") } }],
    [
      "a name an import binds to a dropped Symbol",
      ["gone"],
      { imports: { source: "./gone", symbols: ["router as gone"] } },
    ],
  ])("binds nothing to %s", (_, names, overrides) => {
    expect(referenced(names, overrides)).toEqual({})
  })
})
