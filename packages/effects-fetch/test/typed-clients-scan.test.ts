import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import type { Config, Effect } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { fetchEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("typed-clients")

async function effectsOf(id: string, config: Config = {}): Promise<readonly Effect[]> {
  const ir = await scanWith(
    workspace.root,
    { languages: [langTypescriptPlugin], effects: [fetchEffectsPlugin] },
    config,
  )
  return symbolById(ir, `ts:${id}`).effects
}

const spelled = (effects: readonly Effect[]): string[] =>
  effects.map(
    ({ id, derivedBy, confidence }) =>
      `${id} ${derivedBy.replace("effects-plugin:fetch:", "")}${confidence === "high" ? "" : " medium"}`,
  )

async function requestsIn(header: string[], body: string[], config?: Config): Promise<string[]> {
  await workspace.writeSources({
    "src/run.ts": [...header, "", "export async function run(id: string) {", ...body, "}"],
  })
  return spelled(await effectsOf("src/run.ts#run", config))
}

describe("scan — a Hono client", () => {
  const client = [
    'import { hc } from "hono/client"',
    'const client = hc<AppType>("http://localhost:8787/api")',
  ]
  const BASE = "http://localhost:8787/api"

  it.each([
    ["the keys as the path", "client.users.posts.$get()", `network.http GET:${BASE}/users/posts`],
    [
      "a parameter's key",
      'client.users[":id"].$delete({ param })',
      `network.http DELETE:${BASE}/users/*`,
    ],
    [
      "a parameter's pattern and an optional one",
      'client.posts[":slug{[a-z]+}"][":page?"].$get()',
      `network.http GET:${BASE}/posts/*/*`,
    ],
    ["a key that is no name", 'client["sign-in"].$post()', `network.http POST:${BASE}/sign-in`],
    ["a key the source does not spell", "client[section].$get()", `network.http GET:${BASE}/*`],
    [
      "a route's own path under index",
      "client.users.index.$get()",
      `network.http GET:${BASE}/users`,
    ],
    ["the client's own path", "client.index.$get()", `network.http GET:${BASE}/`],
    ["a socket", "client.live.$ws()", `network.ws GET:${BASE}/live`],
  ])("reads %s", async (_label, call, request) => {
    expect(await requestsIn(client, [`  await ${call}`])).toEqual([request])
  })

  it.each([
    ["the URL it only spells", "client.users.$url()"],
    ["the path it only spells", "client.users.$path()"],
    ["a member that is no terminal", "client.users.get()"],
  ])("leaves alone %s", async (_label, call) => {
    expect(await requestsIn(client, [`  ${call}`])).toEqual([])
  })

  it("reads one another module makes from the environment, under a base it does not say", async () => {
    await workspace.writeSources({
      "src/client.ts": [
        'import { hc } from "hono/client"',
        "export const client = hc<AppType>(process.env.API_URL!)",
      ],
      "src/run.ts": [
        'import { client } from "./client"',
        'export const run = () => client.users[":id"].$get({ param: { id: "1" } })',
      ],
    })
    expect(spelled(await effectsOf("src/run.ts#run"))).toEqual(["network.http GET:*/users/*"])
  })

  it("records what the request asks for beside its path", async () => {
    await workspace.writeSources({
      "src/run.ts": [
        ...client,
        "export const run = () =>",
        '  client.users.$get({ query: { page: "1" }, header: { "X-Trace": id } }, { headers: { Authorization: token } })',
      ],
    })
    const [effect] = await effectsOf("src/run.ts#run")
    expect(effect?.clauses).toEqual(["headers.authorization", "headers.x-trace", "query.page"])
  })

  const typed = ['import { makeClient } from "./types"', "const api = makeClient()"]

  it("takes a chain with its terminal for one, in a package that depends on Hono", async () => {
    await workspace.writeSources({ "package.json": ['{ "dependencies": { "hono": "*" } }'] })
    expect(
      await requestsIn(typed, [
        "  await api.users.$get()",
        "  await api.users.$post(undefined, { headers })",
        '  await api.users.$get("literal")',
        "  await api.users.$all()",
      ]),
    ).toEqual(["network.http GET:*/users medium", "network.http POST:*/users medium"])
  })

  it("and leaves such a chain alone in any other package", async () => {
    expect(await requestsIn(typed, ["  await api.users.$get()"])).toEqual([])
  })
})

describe("scan — an openapi-fetch client", () => {
  const client = [
    'import createClient from "openapi-fetch"',
    'const client = createClient<paths>({ baseUrl: "/api" })',
  ]

  it.each([
    [
      "a path, each parameter a star",
      'client.GET("/users/{id}/posts", { params: { path: { id } } })',
      "network.http GET:/api/users/*/posts",
    ],
    [
      "a base the call names over the client's",
      'client.PUT("/users", { baseUrl: "https://a.test" })',
      "network.http PUT:https://a.test/users",
    ],
    [
      "the method request is handed",
      'client.request("patch", "/users")',
      "network.http PATCH:/api/users",
    ],
    ["a path the source does not spell", "client.GET(path)", "network.http GET:*"],
  ])("reads %s", async (_label, call, request) => {
    expect(await requestsIn(client, [`  await ${call}`])).toEqual([request])
  })

  it.each([
    ["no base", "createClient<paths>()", "network.http GET:/users"],
    ["a base it does not spell", "createClient<paths>({ baseUrl })", "network.http GET:*/users"],
    ["options it does not spell", "createClient<paths>(options)", "network.http GET:*/users"],
  ])("reads one made with %s", async (_label, made, request) => {
    expect(
      await requestsIn(
        [client[0] ?? "", `const client = ${made}`],
        ['  await client.GET("/users")'],
      ),
    ).toEqual([request])
  })

  it("reads one indexed by path, and those parameters are declared as", async () => {
    await workspace.writeSources({
      "src/run.ts": [
        'import { type Client, createPathBasedClient, type PathBasedClient } from "openapi-fetch"',
        'const client = createPathBasedClient<paths>({ baseUrl: "/api" })',
        "export async function run(given: Client<paths>, byPath: PathBasedClient<paths>) {",
        '  await client["/users/{id}"].GET()',
        '  await given.POST("/users")',
        '  await byPath["/users/{id}"].DELETE()',
        "}",
      ],
    })
    expect(spelled(await effectsOf("src/run.ts#run"))).toEqual([
      "network.http GET:/api/users/*",
      "network.http POST:*/users",
      "network.http DELETE:*/users/*",
    ])
  })

  it("reads one a module exports by its type alone, and one a field holds", async () => {
    await workspace.writeSources({
      "src/client.ts": [
        'import createClient, { type Client } from "openapi-fetch"',
        'export const client: Client<paths> = createClient<paths>({ baseUrl: "/api" })',
      ],
      "src/run.ts": [
        'import createClient from "openapi-fetch"',
        'import { client } from "./client"',
        "export class Users {",
        '  private readonly client = createClient<paths>({ baseUrl: "/api" })',
        "  async run() {",
        '    await client.GET("/users")',
        '    await this.client.GET("/users")',
        "  }",
        "}",
      ],
    })
    expect(spelled(await effectsOf("src/run.ts#Users.run"))).toEqual([
      "network.http GET:*/users",
      "network.http GET:/api/users",
    ])
  })

  it("leaves another member and another package's client alone", async () => {
    expect(
      await requestsIn(
        [...client, 'import other from "other-client"', "const theirs = other()"],
        ["  client.use(middleware)", '  await theirs.GET("/users")'],
      ),
    ).toEqual([])
  })
})

describe("scan — a client oazapfts generates", () => {
  const runtime = (made = "Oazapfts.runtime(defaults)") => [
    'import * as Oazapfts from "@oazapfts/runtime"',
    `const oazapfts = ${made}`,
  ]

  it.each([
    [
      "a GET, whose options name no method",
      `oazapfts.fetchJson(\`/users/\${encodeURIComponent(id)}\`, { ...opts })`,
      "network.http GET:*/users/*",
    ],
    [
      "a method written past the caller's options",
      'oazapfts.fetchText("/users", { ...opts, method: "DELETE" })',
      "network.http DELETE:*/users",
    ],
    [
      "a method among the options of a body",
      'oazapfts.fetchJson("/users", oazapfts.json({ ...opts, method: "POST", body: user }))',
      "network.http POST:*/users",
    ],
  ])("reads %s", async (_label, call, request) => {
    expect(await requestsIn(runtime(), [`  await ${call}`])).toEqual([request])
  })

  it("reads the base a runtime is made with, and leaves its other members alone", async () => {
    expect(
      await requestsIn(runtime('Oazapfts.runtime({ baseUrl: "/api" })'), [
        '  await oazapfts.ok(oazapfts.fetchBlob("/users"))',
      ]),
    ).toEqual(["network.http GET:/api/users"])
  })
})

describe("scan — a request function the config names", () => {
  const naming = (...requestFunctions: object[]): Config => ({
    pluginOptions: { "effects-fetch": { requestFunctions } },
  })

  const generated = {
    function: "request",
    module: "core/request",
    url: "1.url",
    method: "1.method",
  }

  it("reads a generated client's by the module that exports it, whatever the call names it", async () => {
    expect(
      await requestsIn(
        ['import { request as __request } from "../core/request"', 'import { request } from "./x"'],
        [
          '  await __request(OpenAPI, { method: "GET", url: "/users/{id}", path: { id } })',
          '  await __request(OpenAPI, { method: "POST", url: "/users", ...options })',
          '  await request(OpenAPI, { method: "GET", url: "/other" })',
        ],
        naming(generated),
      ),
    ).toEqual(["network.http GET:*/users/*", "network.http POST:*/users"])
  })

  it.each([
    [
      "by the target the call spells, with the method every call sends and a base",
      { function: "api.remove", url: 0, method: "delete", baseUrl: "/api" },
      'api.remove("/users/:id")',
      "network.http DELETE:/api/users/*",
    ],
    [
      "with a method in an argument",
      { function: "$api.useQuery", url: 1, method: 0 },
      '$api.useQuery("get", "/users")',
      "network.http GET:*/users",
    ],
    [
      "with a method and a URL the source does not spell",
      { function: "send", url: 0, method: 1 },
      "send(url, method)",
      "network.http *:*",
    ],
  ])("reads one %s", async (_label, option, call, request) => {
    expect(await requestsIn([], [`  await ${call}`], naming(option))).toEqual([request])
  })

  it("reads a method of a workspace class, and no other method of one", async () => {
    await workspace.writeSources({
      "src/core.ts": [
        "export abstract class BaseHttpRequest {",
        "  abstract request(options: Options): Promise<unknown>",
        "}",
      ],
      "src/users.ts": [
        'import type { BaseHttpRequest } from "./core"',
        "export class Users {",
        "  constructor(readonly httpRequest: BaseHttpRequest, readonly other: BaseHttpRequest) {}",
        "  run() {",
        '    this.other.request({ method: "GET", url: "/posts" })',
        '    return this.httpRequest.request({ method: "GET", url: "/users/{id}" })',
        "  }",
        "}",
      ],
    })
    const named = { function: "this.httpRequest.request", url: "0.url", method: "0.method" }
    expect(spelled(await effectsOf("src/users.ts#Users.run", naming(named)))).toEqual([
      "network.http GET:*/users/*",
    ])
  })

  it("reads no workspace method the config does not name, whatever it is called", async () => {
    await workspace.writeSources({
      "package.json": ['{ "dependencies": { "hono": "*" } }'],
      "src/users.ts": [
        "class Users { $get() {} }",
        "const users = new Users()",
        "export const run = () => users.$get()",
      ],
    })
    expect(await effectsOf("src/users.ts#run")).toEqual([])
  })
})
