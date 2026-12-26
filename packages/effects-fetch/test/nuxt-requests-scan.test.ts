import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { fetchEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("nuxt-requests")

const manifestOn = (dependency: string) => JSON.stringify({ dependencies: { [dependency]: "*" } })

async function requestsOf(body: string[], dependency = "nuxt", header: string[] = []) {
  await workspace.writeSources({
    "package.json": [manifestOn(dependency)],
    "app/utils/run.ts": [...header, "export async function run(id: string) {", ...body, "}"],
  })
  return requestsIn("app/utils/run.ts#run")
}

async function requestsIn(symbol: string): Promise<string[]> {
  const ir = await scanWith(workspace.root, {
    languages: [langTypescriptPlugin],
    effects: [fetchEffectsPlugin],
  })
  return symbolById(ir, `ts:${symbol}`).effects.map(
    ({ derivedBy, confidence }) =>
      `${derivedBy.replace("effects-plugin:fetch:", "")}${confidence === "high" ? "" : " medium"}`,
  )
}

describe("scan — Nuxt's request functions", () => {
  it.each<[string, string, string]>([
    ["$fetch, a GET where its options name no method", '$fetch("/api/users")', "GET:/api/users"],
    [
      "$fetch's method, upper-cased whatever it is",
      '$fetch("/api/users", { method: "patch" })',
      "PATCH:/api/users",
    ],
    [
      "$fetch's method past a spread",
      '$fetch("/api/users", { ...options, method: "post" })',
      "POST:/api/users",
    ],
    ["$fetch of a value that may be a Request", "$fetch(request)", "*:*"],
    ["$fetch read off the global object", 'globalThis.$fetch("/api/users")', "GET:/api/users"],
    ["$fetch.raw", '$fetch.raw("/api/users")', "GET:/api/users"],
    ["a base its options name", '$fetch("/users", { baseURL: "/api/" })', "GET:/api/users"],
    [
      "a base the source does not spell",
      '$fetch("/users", { baseURL: config.public.api })',
      "GET:*/users",
    ],
    [
      "a URL already under its base, as ofetch leaves it",
      '$fetch("/api/users", { baseURL: "/api" })',
      "GET:/api/users",
    ],
    [
      "a URL whose first segment only starts as its base does",
      '$fetch("/apis/users", { baseURL: "/api" })',
      "GET:/api/apis/users",
    ],
    ["useFetch", 'useFetch("/api/users")', "GET:/api/users"],
    [
      "useFetch of a function giving back the URL",
      `useFetch(() => \`/api/users/\${id}\`, { method: "DELETE" })`,
      "DELETE:/api/users/*",
    ],
    ["useFetch of a ref, still a GET", "useFetch(url)", "GET:*"],
    ["useFetch handed a key", 'useFetch("/api/users", "users")', "GET:/api/users"],
    ["useLazyFetch", 'useLazyFetch("/api/users")', "GET:/api/users"],
    ["what useRequestFetch gives back", 'useRequestFetch()("/api/me")', "GET:/api/me"],
  ])("reads %s", async (_label, call, request) => {
    expect(await requestsOf([`  await ${call}`])).toEqual([request])
  })

  it("reads an instance $fetch.create makes, under its base and with its method", async () => {
    expect(
      await requestsOf([
        '  const api = $fetch.create({ baseURL: "/api", method: "post", onRequest() {} })',
        '  await api("/users")',
        '  await api("/users/1", { method: "GET" })',
        '  await api("/health", { baseURL: "/ops" })',
      ]),
    ).toEqual(["POST:/api/users", "GET:/api/users/1", "POST:/ops/health"])
  })

  it.each([
    [
      "a package that depends on neither",
      "vue",
      [],
      ['  await $fetch("/api/users")', '  await useFetch("/api/users")'],
    ],
    [
      "useFetch in a Nitro project, which has none",
      "nitropack",
      [],
      ['  await useFetch("/api/users")'],
    ],
    [
      "useFetch of another package",
      "nuxt",
      ['import { useFetch } from "@vueuse/core"'],
      ['  await useFetch("/api/users")'],
    ],
    [
      "a member of $fetch that sends nothing",
      "nuxt",
      [],
      ['  $fetch.create({ baseURL: "/api" })', "  useRequestFetch()"],
    ],
  ])("leaves alone %s", async (_label, dependency, header, body) => {
    expect(await requestsOf(body, dependency, header)).toEqual([])
  })

  it.each([
    ["#imports", 'import { useFetch } from "#imports"', 'useFetch("/a")'],
    ["ofetch, in any package", 'import { ofetch } from "ofetch"', 'ofetch("/a")'],
    ["ofetch's $fetch", 'import { $fetch } from "ofetch"', '$fetch.raw("/a")'],
  ])("reads what is imported from %s", async (_label, header, call) => {
    expect(await requestsOf([`  await ${call}`], "vue", [header])).toEqual(["GET:/a"])
  })

  it("reads an instance of ofetch another module makes, under its base", async () => {
    await workspace.writeSources({
      "src/http.ts": [
        'import { ofetch } from "ofetch"',
        "",
        'export const http = ofetch.create({ baseURL: "/api" })',
      ],
      "src/run.ts": [
        'import { http } from "./http"',
        "",
        'export const run = () => http("/users")',
      ],
    })
    expect(await requestsIn("src/run.ts#run")).toEqual(["GET:/api/users"])
  })
})
