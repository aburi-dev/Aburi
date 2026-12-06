import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { axiosEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("axios-effects")

const scanWorkspace = () =>
  scanWith(workspace.root, { languages: [langTypescriptPlugin], effects: [axiosEffectsPlugin] })

async function effectsAndCalls(id: string): Promise<{ effects: string[]; calls: string[] }> {
  const symbol = symbolById(await scanWorkspace(), id)
  return {
    effects: symbol.effects.map((effect) => `${effect.target} ${effect.derivedBy}`),
    calls: symbol.calls.map((call) => call.target),
  }
}

describe("scan — axios", () => {
  it("records each request through the default instance and one a const holds", async () => {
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
        "api.post effects-plugin:axios:POST:/users",
        "axios effects-plugin:axios:DELETE:/sessions",
      ],
      calls: [],
    })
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
        "admin.delete effects-plugin:axios:DELETE:/orders/stale",
        "api.get effects-plugin:axios:GET:/orders",
      ],
      calls: ["cache.get"],
    })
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
})
