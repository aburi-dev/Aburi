import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { axiosEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("axios-effects")

const scanWorkspace = () =>
  scanWith(workspace.root, { languages: [langTypescriptPlugin], effects: [axiosEffectsPlugin] })

interface EffectsAndCalls {
  readonly effects: string[]
  readonly calls: string[]
}

function effectsAndCallsIn(
  scanned: Awaited<ReturnType<typeof scanWorkspace>>,
  id: string,
): EffectsAndCalls {
  const symbol = symbolById(scanned, id)
  return {
    effects: symbol.effects.map((effect) => `${effect.target} ${effect.derivedBy}`),
    calls: symbol.calls.map((call) => call.target),
  }
}

async function effectsAndCalls(id: string): Promise<EffectsAndCalls> {
  return effectsAndCallsIn(await scanWorkspace(), id)
}

describe("scan — axios", () => {
  it("records each request through the default instance and one a const holds, under its base", async () => {
    await workspace.writeSources({
      "src/users.ts": [
        'import axios from "axios"',
        "",
        'const api = axios.create({ baseURL: "https://api.example.com" })',
        "",
        "export async function sync(id: string) {",
        `  await axios.get(\`/users/\${id}\`)`,
        '  await api.post("/users", { id })',
        '  await axios({ method: "delete", url: "/sessions" })',
        "}",
      ],
    })
    expect(await effectsAndCalls("ts:src/users.ts#sync")).toEqual({
      effects: [
        "axios.get effects-plugin:axios:GET:/users/*",
        "api.post effects-plugin:axios:POST:https://api.example.com/users",
        "axios effects-plugin:axios:DELETE:/sessions",
      ],
      calls: [],
    })
  })

  it.each([
    ["a base that is a path", '{ baseURL: "/api/" }', 'api.get("/users")', "GET:/api/users"],
    [
      "a base the source does not spell",
      "{ baseURL: process.env.API_URL }",
      'api.get("/users")',
      "GET:*/users",
    ],
    ["no base where none is stated", "{ timeout: 10 }", 'api.get("/users")', "GET:/users"],
    [
      "a base its options may hold, which the source does not spell",
      "{ timeout: 10, ...shared }",
      'api.get("/users")',
      "GET:*/users",
    ],
    [
      "the base a request states in its place",
      '{ baseURL: "/api" }',
      'api.get("/users", { baseURL: "/v2" })',
      "GET:/v2/users",
    ],
    [
      "a URL a substitution opens, whose prefix no base says",
      '{ baseURL: "/api" }',
      `api.get(\`\${ADMIN}/users\`)`,
      "GET:*/users",
    ],
    [
      "a request whose config is past a spread",
      '{ ...shared, baseURL: "/api" }',
      'api({ ...options, method: "post", url: "/users" })',
      "POST:/api/users",
    ],
    [
      "a request whose spread may replace its method",
      '{ baseURL: "/api" }',
      'api({ method: "post", url: "/users", ...options })',
      "*:*",
    ],
  ])("reads %s through an instance, imported or not", async (_label, config, call, request) => {
    const made = ['import axios from "axios"', "", `export const api = axios.create(${config})`]
    const calling = ["export async function run() {", `  await ${call}`, "}"]
    await workspace.writeSources({
      "src/api.ts": [...made, ...calling],
      "src/run.ts": ['import { api } from "./api"', "", ...calling],
    })
    const scanned = await scanWorkspace()
    for (const id of ["ts:src/api.ts#run", "ts:src/run.ts#run"]) {
      expect(effectsAndCallsIn(scanned, id).effects).toEqual([
        `${call.slice(0, call.indexOf("("))} effects-plugin:axios:${request}`,
      ])
    }
  })

  it("records an instance another module makes, through a barrel, and leaves what else it exports alone", async () => {
    await workspace.writeSources({
      "src/lib/api.ts": [
        'import axios, { type AxiosInstance } from "axios"',
        "",
        "export const api = axios.create({ baseURL: process.env.API_URL })",
        "export const admin: AxiosInstance = axios.create()",
        "export const cache = new Map<string, string>()",
      ],
      "src/lib/index.ts": ['export * from "./api"'],
      "src/orders.ts": [
        'import { admin, api, cache } from "./lib"',
        "",
        "export async function listOrders() {",
        '  const cached = cache.get("orders")',
        '  await admin.delete("/orders/stale")',
        '  return cached ?? (await api.get("/orders"))',
        "}",
      ],
    })
    expect(await effectsAndCalls("ts:src/orders.ts#listOrders")).toEqual({
      effects: [
        "admin.delete effects-plugin:axios:DELETE:*/orders/stale",
        "api.get effects-plugin:axios:GET:*/orders",
      ],
      calls: ["cache.get"],
    })
  })

  it("records an instance or the default one, however a workspace module hands it on", async () => {
    await workspace.writeSources({
      "src/http.ts": ['import axios from "axios"', "", "export default axios.create()"],
      "src/clients.ts": [
        'import axios from "axios"',
        "",
        "const api = axios.create()",
        "const inner = axios.create()",
        "export default api",
        "export { inner as admin }",
      ],
      "src/vendor.ts": ['export { default as http } from "axios"'],
      "src/sync.ts": [
        'import api from "./http"',
        'import client, { admin } from "./clients"',
        'import { http } from "./vendor"',
        "",
        "export async function sync() {",
        '  await api.get("/a")',
        '  await client.post("/b")',
        '  await admin.delete("/c")',
        '  await http.put("/d")',
        "}",
      ],
    })
    expect(await effectsAndCalls("ts:src/sync.ts#sync")).toEqual({
      effects: [
        "api.get effects-plugin:axios:GET:/a",
        "client.post effects-plugin:axios:POST:/b",
        "admin.delete effects-plugin:axios:DELETE:/c",
        "http.put effects-plugin:axios:PUT:/d",
      ],
      calls: [],
    })
  })

  it("records axios a const requires, and a config's URL template, and leaves a parameter named axios alone", async () => {
    await workspace.writeSources({
      "src/legacy.ts": [
        'const axios = require("axios")',
        "",
        "export async function load(id: string) {",
        '  await axios.get("/x")',
        `  await axios({ url: \`/orders/\${id}\` })`,
        "}",
        "",
        "export async function relay(axios: (config: object) => Promise<unknown>) {",
        '  await axios({ url: "/y" })',
        "}",
      ],
    })
    const scanned = await scanWorkspace()
    expect(
      ["load", "relay"].map((name) => effectsAndCallsIn(scanned, `ts:src/legacy.ts#${name}`)),
    ).toEqual([
      {
        effects: [
          "axios.get effects-plugin:axios:GET:/x",
          "axios effects-plugin:axios:GET:/orders/*",
        ],
        calls: [],
      },
      { effects: [], calls: ["axios"] },
    ])
  })

  it("records a request whose response type is written on the call, awaited or not, and hands it to a typed caller", async () => {
    await workspace.writeSources({
      "src/users.ts": [
        'import axios from "axios"',
        "",
        "interface User { id: string }",
        "",
        "export async function typed(id: string) {",
        `  const res = await axios.get<User>(\`/api/users/\${id}\`)`,
        "  return res.data",
        "}",
        "",
        "export function fireAndForget(id: string) {",
        `  void axios.post<User>(\`/api/users/\${id}/touch\`)`,
        "}",
        "",
        "async function getJson<T>(url: string): Promise<T> {",
        "  return (await axios.get(url)).data as T",
        "}",
        "",
        "export async function me() {",
        '  return await getJson<User>("/api/me")',
        "}",
      ],
    })
    const scanned = await scanWorkspace()
    expect(
      ["typed", "fireAndForget", "me"].map((name) =>
        effectsAndCallsIn(scanned, `ts:src/users.ts#${name}`),
      ),
    ).toEqual([
      { effects: ["axios.get effects-plugin:axios:GET:/api/users/*"], calls: [] },
      { effects: ["axios.post effects-plugin:axios:POST:/api/users/*/touch"], calls: [] },
      { effects: ["axios.get effects-plugin:axios:GET:*"], calls: ["getJson"] },
    ])
    expect(symbolById(scanned, "ts:src/users.ts#me").calls).toMatchObject([
      { target: "getJson", resolved: "ts:src/users.ts#getJson" },
    ])
  })

  it("records NestJS's HttpService, whatever the field is called", async () => {
    await workspace.writeSources({
      "src/payments.service.ts": [
        'import { HttpService } from "@nestjs/axios"',
        'import { firstValueFrom } from "rxjs"',
        "",
        "export class PaymentsService {",
        "  constructor(private readonly gateway: HttpService) {}",
        "",
        "  async charge(amount: number) {",
        '    return firstValueFrom(this.gateway.post("https://pay.example.com/charges", { amount }))',
        "  }",
        "}",
      ],
    })
    expect(await effectsAndCalls("ts:src/payments.service.ts#PaymentsService.charge")).toEqual({
      effects: ["this.gateway.post effects-plugin:axios:POST:https://pay.example.com/charges"],
      calls: ["firstValueFrom"],
    })
  })

  it("records a call of an instance as the config it is handed asks", async () => {
    await workspace.writeSources({
      "src/lib/api.ts": [
        'import axios from "axios"',
        "",
        "export const api = axios.create()",
        "export const cached = memoize(axios)",
      ],
      "src/orders.ts": [
        'import axios, { type AxiosInstance } from "axios"',
        'import { api, cached } from "./lib/api"',
        "",
        "const billing = axios.create()",
        "",
        "export class Orders {",
        "  constructor(private readonly client: AxiosInstance) {}",
        "",
        "  async sync(crm: AxiosInstance, id: string) {",
        '    await this.client({ url: "/orders", method: "post" })',
        `    await crm(\`/contacts/\${id}\`, { method: "delete" })`,
        '    await billing({ url: "/invoices" })',
        '    await api({ url: "/stock", method: "put" })',
        '    await cached({ url: "/rates" })',
        "  }",
        "}",
      ],
    })
    expect(await effectsAndCalls("ts:src/orders.ts#Orders.sync")).toEqual({
      effects: [
        "this.client effects-plugin:axios:POST:*/orders",
        "crm effects-plugin:axios:DELETE:*/contacts/*",
        "billing effects-plugin:axios:GET:/invoices",
        "api effects-plugin:axios:PUT:/stock",
      ],
      calls: ["cached"],
    })
  })

  it("records a call of the instance a field of a class that extends another holds, and no method's", async () => {
    await workspace.writeSources({
      "src/orders.ts": [
        'import axios, { type AxiosInstance } from "axios"',
        'import { BaseClient } from "./base-client"',
        "",
        "export class OrdersClient extends BaseClient {",
        "  private readonly billing: AxiosInstance = axios.create()",
        '  private readonly stock = axios.create({ baseURL: "/stock" })',
        "",
        "  constructor(private readonly api: AxiosInstance) {",
        "    super()",
        "  }",
        "",
        "  list() {",
        '    this.billing({ url: "/invoices", method: "post" })',
        '    this.own({ url: "/own" })',
        '    this.stock({ url: "/count" })',
        '    this.stock.put("/count", { count: 1 })',
        '    return this.api({ url: "/orders" })',
        "  }",
        "",
        "  own(config: object) {",
        "    return config",
        "  }",
        "}",
      ],
      "src/base-client.ts": ["export class BaseClient {", "  protected retries = 3", "}"],
    })
    expect(await effectsAndCalls("ts:src/orders.ts#OrdersClient.list")).toEqual({
      effects: [
        "this.billing effects-plugin:axios:POST:*/invoices",
        "this.stock effects-plugin:axios:GET:/stock/count",
        "this.stock.put effects-plugin:axios:PUT:/stock/count",
        "this.api effects-plugin:axios:GET:*/orders",
      ],
      calls: ["this.own"],
    })
  })

  it("records a request through the instance HttpService hands on as axiosRef", async () => {
    await workspace.writeSources({
      "src/cats.service.ts": [
        'import { HttpService } from "@nestjs/axios"',
        "",
        "export class CatsService {",
        "  constructor(private readonly httpService: HttpService) {}",
        "",
        "  async all() {",
        '    const { data } = await this.httpService.axiosRef.get("/cats")',
        '    await this.httpService.axiosRef({ url: "/cats/seen", method: "post" })',
        "    this.httpService.axiosRef.interceptors.request.use((config) => config)",
        "    return data",
        "  }",
        "}",
      ],
    })
    expect(await effectsAndCalls("ts:src/cats.service.ts#CatsService.all")).toEqual({
      effects: [
        "this.httpService.axiosRef.get effects-plugin:axios:GET:*/cats",
        "this.httpService.axiosRef effects-plugin:axios:POST:*/cats/seen",
      ],
      calls: ["this.httpService.axiosRef.interceptors.request.use"],
    })
  })
})
