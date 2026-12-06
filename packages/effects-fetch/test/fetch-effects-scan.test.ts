import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { fetchEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("fetch-effects")

const scanWorkspace = () =>
  scanWith(workspace.root, { languages: [langTypescriptPlugin], effects: [fetchEffectsPlugin] })

const effectsOf = async (id: string) =>
  symbolById(await scanWorkspace(), id).effects.map((effect) => [
    effect.id,
    effect.target,
    effect.derivedBy,
    effect.propagated === true,
  ])

describe("scan — fetch", () => {
  it("records each request a function makes, with the method and URL the source states", async () => {
    await workspace.writeSources({
      "src/invoices.ts": [
        "export async function sync(id: string, url: string) {",
        '  await fetch("https://api.example.com/v1/charges")',
        `  await fetch(\`/api/invoices/\${id}\`, { method: "PUT", body: JSON.stringify({ id }) })`,
        "  await globalThis.fetch(url)",
        "}",
      ],
    })
    expect(await effectsOf("ts:src/invoices.ts#sync")).toEqual([
      [
        "network.http",
        "fetch",
        "effects-plugin:fetch:GET:https://api.example.com/v1/charges",
        false,
      ],
      ["network.http", "fetch", "effects-plugin:fetch:PUT:/api/invoices/*", false],
      ["network.http", "globalThis.fetch", "effects-plugin:fetch:*:*", false],
    ])
  })

  it("records undici's request, and leaves a fetch the module declares alone", async () => {
    await workspace.writeSources({
      "src/client.ts": [
        'import { request } from "undici"',
        "",
        "function fetch(path: string) { return path }",
        "",
        "export async function load() {",
        '  fetch("/not-http")',
        '  return request("https://example.com/feed", { method: "HEAD" })',
        "}",
      ],
    })
    expect(await effectsOf("ts:src/client.ts#load")).toEqual([
      ["network.http", "request", "effects-plugin:fetch:HEAD:https://example.com/feed", false],
    ])
  })

  it("records a client bound whole by require, and undici's members off its default export", async () => {
    await workspace.writeSources({
      "src/legacy.ts": [
        'const fetch = require("node-fetch")',
        'import crossFetch = require("cross-fetch")',
        'import undici from "undici"',
        "",
        "export async function poll() {",
        '  await fetch("/a" as string)',
        '  await crossFetch("/b", { method: "DELETE" })',
        '  await undici.request("/c", { body: "x" })',
        "}",
      ],
    })
    expect(await effectsOf("ts:src/legacy.ts#poll")).toEqual([
      ["network.http", "fetch", "effects-plugin:fetch:GET:/a", false],
      ["network.http", "crossFetch", "effects-plugin:fetch:DELETE:/b", false],
      ["network.http", "undici.request", "effects-plugin:fetch:PUT:/c", false],
    ])
  })

  it("follows a workspace barrel's re-exports to the function the package exports", async () => {
    await workspace.writeSources({
      "src/http.ts": [
        'export { fetch } from "undici"',
        'export { request as send } from "undici"',
        'export { default as nodeFetch } from "node-fetch"',
        'export * as client from "undici"',
      ],
      "src/load.ts": [
        'import { client, fetch, nodeFetch, send } from "./http"',
        'import * as http from "./http"',
        "",
        "export async function load() {",
        '  await fetch("/a")',
        '  await send("/b", { body: "x" })',
        '  await nodeFetch("/c")',
        '  await client.request("/d")',
        '  await http.fetch("/e")',
        "}",
      ],
    })
    expect(await effectsOf("ts:src/load.ts#load")).toEqual([
      ["network.http", "fetch", "effects-plugin:fetch:GET:/a", false],
      ["network.http", "send", "effects-plugin:fetch:PUT:/b", false],
      ["network.http", "nodeFetch", "effects-plugin:fetch:GET:/c", false],
      ["network.http", "client.request", "effects-plugin:fetch:GET:/d", false],
    ])
  })

  it("carries a wrapper's request to the callers the call graph resolves to it", async () => {
    await workspace.writeSources({
      "src/lib/http.ts": [
        "export function http(path: string, init?: RequestInit) {",
        `  return fetch(\`https://api.example.com\${path}\`, init)`,
        "}",
      ],
      "src/orders.ts": [
        'import { http } from "./lib/http"',
        "",
        "export function listOrders() {",
        '  return http("/orders")',
        "}",
      ],
    })
    expect(await effectsOf("ts:src/orders.ts#listOrders")).toEqual([
      ["network.http", "fetch", "effects-plugin:fetch:*:https://api.example.com*", true],
    ])
  })
})
