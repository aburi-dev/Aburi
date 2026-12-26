import { noopRegistry, silentLogger } from "@aburi/test-support"
import type { Config } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { FetchOptionsError, fetchEffectsPlugin, readRequestFunctions } from "../src/index"

const withOptions = (options: unknown): Config => ({ pluginOptions: { "effects-fetch": options } })
const withFunction = (entry: unknown) => withOptions({ requestFunctions: [entry] })

describe("readRequestFunctions", () => {
  it.each([
    ["no options", {}],
    ["an empty object", withOptions({})],
    ["an empty list", withOptions({ requestFunctions: [] })],
  ])("reads none from %s", (_label, config) => {
    expect(readRequestFunctions(config)).toEqual([])
  })

  it.each([
    [
      "a function by its name and the argument its URL is, a GET under an unknown base",
      { function: "api.send", url: 0 },
      {
        name: "api.send",
        module: null,
        url: { index: 0, member: null },
        method: "GET",
        baseUrl: null,
      },
    ],
    [
      "one by its module, its options' members and a base",
      {
        function: "request",
        module: "../core/request.ts",
        url: "1.url",
        method: "1.method",
        baseUrl: "/api",
      },
      {
        name: "request",
        module: ["core", "request"],
        url: { index: 1, member: "url" },
        method: { index: 1, member: "method" },
        baseUrl: "/api",
      },
    ],
    [
      "a method every call sends",
      { function: "remove", url: "0", method: "delete" },
      {
        name: "remove",
        module: null,
        url: { index: 0, member: null },
        method: "DELETE",
        baseUrl: null,
      },
    ],
  ])("reads %s", (_label, written, read) => {
    expect(readRequestFunctions(withFunction(written))).toEqual([read])
  })

  it.each([
    ["a value that is no object", withOptions(["request"]), /\] must be an object/],
    ["an unknown key", withOptions({ requests: [] }), /unknown key "requests"/],
    ["functions that are no list", withOptions({ requestFunctions: {} }), /requestFunctions must/],
    ["an entry that is no object", withFunction("request"), /requestFunctions\[0\] must be/],
    [
      "an entry's unknown key",
      withFunction({ function: "f", url: 0, path: 1 }),
      /requestFunctions\[0\] has an unknown key "path"/,
    ],
    ["an entry with no function", withFunction({ url: 0 }), /\[0\]\.function/],
    ["a name with an empty segment", withFunction({ function: "a..b", url: 0 }), /\.function/],
    ["an entry with no URL", withFunction({ function: "f" }), /\[0\]\.url/],
    ["a URL that is no position", withFunction({ function: "f", url: "url" }), /\[0\]\.url/],
    ["a negative position", withFunction({ function: "f", url: -1 }), /\[0\]\.url/],
    [
      "a method that is neither a position nor a name",
      withFunction({ function: "f", url: 0, method: "1." }),
      /\[0\]\.method/,
    ],
    [
      "a module with no path segment",
      withFunction({ function: "f", url: 0, module: "./" }),
      /\[0\]\.module/,
    ],
    [
      "a base that is no string",
      withFunction({ function: "f", url: 0, baseUrl: null }),
      /\[0\]\.baseUrl/,
    ],
  ])("refuses %s, naming the option", (_label, config, message) => {
    expect(() => readRequestFunctions(config)).toThrow(FetchOptionsError)
    expect(() => readRequestFunctions(config)).toThrow(message)
  })

  it("throws from init, naming the plugin's options", async () => {
    const config = withOptions({ requestFunctions: "request" })
    const ctx = { registry: noopRegistry, config, workspaceRoot: "/tmp", log: silentLogger }
    await expect(fetchEffectsPlugin.init(ctx)).rejects.toThrow(
      'pluginOptions["effects-fetch"].requestFunctions must be a list',
    )
  })
})
