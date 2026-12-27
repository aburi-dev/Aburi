import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { axiosEffectsPlugin } from "@aburi/effects-axios"
import { fetchEffectsPlugin } from "@aburi/effects-fetch"
import { trpcEffectsPlugin } from "@aburi/effects-trpc"
import { expressFrameworkPlugin } from "@aburi/framework-express"
import { fastifyFrameworkPlugin } from "@aburi/framework-fastify"
import { honoFrameworkPlugin } from "@aburi/framework-hono"
import { nestjsFrameworkPlugin } from "@aburi/framework-nestjs"
import { nextFrameworkPlugin } from "@aburi/framework-next"
import { nitroFrameworkPlugin } from "@aburi/framework-nitro"
import { reactRouterFrameworkPlugin } from "@aburi/framework-react-router"
import { svelteKitFrameworkPlugin } from "@aburi/framework-sveltekit"
import { trpcFrameworkPlugin } from "@aburi/framework-trpc"
import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { projectDiff } from "@aburi/markdown-projection"
import { diffIRs, scanWith } from "@aburi/test-harness"
import { irSchemaViolations, sectionOf, symbolById, useScratchWorkspace } from "@aburi/test-support"
import type { Config } from "@aburi/types"
import { beforeEach, describe, expect, it } from "vitest"

const workspace = useScratchWorkspace("endpoint-matching")

const lineup = {
  languages: [langTypescriptPlugin],
  frameworks: [
    nextFrameworkPlugin,
    nestjsFrameworkPlugin,
    expressFrameworkPlugin,
    honoFrameworkPlugin,
    trpcFrameworkPlugin,
    nitroFrameworkPlugin,
    svelteKitFrameworkPlugin,
    fastifyFrameworkPlugin,
    reactRouterFrameworkPlugin,
  ],
  effects: [fetchEffectsPlugin, axiosEffectsPlugin, trpcEffectsPlugin],
}

const scanWorkspace = (config: Config = {}) => scanWith(workspace.root, lineup, config)

const CLIENT = "src/client.ts"
const CLIENT_SOURCE = [
  `import axios from "axios"`,
  `const API = process.env.API_URL`,
  `export async function loadInvoice(id: string) { return fetch(\`/api/invoices/\${id}\`) }`,
  `export async function createInvoice() { return fetch("/api/invoices", { method: "POST" }) }`,
  `export async function loadBilling(id: string) { return axios.get(\`\${API}/billing/\${id}\`) }`,
  `export async function ping() { return fetch("http://localhost:3000/health") }`,
  `export async function charge() { return fetch("https://api.stripe.com/v1/charges") }`,
  `export async function cancelOrder(id: string) { return fetch(\`/v2/orders/\${id}\`, { method: "DELETE" }) }`,
  `export async function loadStock(sku: string) { return fetch(\`/api/stock/\${sku}\`) }`,
  `export async function removeReview(id: string) { return fetch(\`/api/reviews/\${id}\`, { method: "DELETE" }) }`,
  `export async function loadTicket(id: string) { return fetch(\`/v3/tickets/\${id}\`) }`,
  `export async function closeSession() { return fetch("/account/session", { method: "POST" }) }`,
  ``,
].join("\n")

const CREATE_ROUTE = "app/api/invoices/route.ts"
const CREATE_ROUTE_SOURCE = "export async function POST() { return Response.json({}) }\n"

const SERVERS = {
  "app/api/invoices/[id]/route.ts": "export async function GET() { return Response.json({}) }\n",
  "api/billing.controller.ts": [
    `import { Controller, Get } from "@nestjs/common"`,
    `@Controller("billing")`,
    `export class BillingController {`,
    `  @Get(":id")`,
    `  find() { return 1 }`,
    `}`,
    ``,
  ].join("\n"),
  "server/app.ts": [
    `import express from "express"`,
    `const app = express()`,
    `app.all("/health", (req, res) => res.end())`,
    ``,
  ].join("\n"),
  // Its package depends on Hono alone, so the Express plugin, listed first, reads none of it.
  "worker/package.json": JSON.stringify({ name: "worker", dependencies: { hono: "^4.6.0" } }),
  "worker/src/index.ts": [
    `import { Hono } from "hono"`,
    `const app = new Hono().basePath("/v2")`,
    `app.delete("/orders/:id", (c) => c.body(null, 204))`,
    `export default app`,
    ``,
  ].join("\n"),
  "nuxt/package.json": JSON.stringify({ name: "stock", dependencies: { nuxt: "^4.7.0" } }),
  "nuxt/server/api/stock/[sku].get.ts": "export default defineEventHandler(() => 1)\n",
  "nuxt/server/api/stock/[sku].put.ts": "export default defineEventHandler(() => 1)\n",
  "kit/package.json": JSON.stringify({
    name: "reviews",
    devDependencies: { "@sveltejs/kit": "^2.40.0" },
  }),
  "kit/src/routes/api/reviews/[id]/+server.ts": [
    `export async function GET() { return new Response() }`,
    `export async function DELETE() { return new Response() }`,
    ``,
  ].join("\n"),
  "tickets/package.json": JSON.stringify({ name: "tickets", dependencies: { fastify: "^5.0.0" } }),
  "tickets/app.ts": [
    `import Fastify from "fastify"`,
    `import { tickets } from "./tickets"`,
    `const app = Fastify()`,
    `app.register(tickets, { prefix: "/v3" })`,
    ``,
  ].join("\n"),
  "tickets/tickets.ts": [
    `import type { FastifyInstance } from "fastify"`,
    `export async function tickets(app: FastifyInstance) {`,
    `  app.get("/tickets/:id", async () => 1)`,
    `}`,
    ``,
  ].join("\n"),
  "web/package.json": JSON.stringify({
    name: "web",
    devDependencies: { "@react-router/dev": "^7.9.0" },
  }),
  "web/app/routes.ts": [
    `import { prefix, route } from "@react-router/dev/routes"`,
    `export default [...prefix("account", [route("session", "session.ts")])]`,
    ``,
  ].join("\n"),
  "web/app/session.ts": [
    `export async function loader() { return null }`,
    `export async function action() { return null }`,
    ``,
  ].join("\n"),
  "server/router.ts": [
    `import { initTRPC } from "@trpc/server"`,
    `const t = initTRPC.create()`,
    `export const postRouter = t.router({ byId: t.procedure.query(() => 1) })`,
    `export const appRouter = t.router({ post: postRouter })`,
    `export type AppRouter = typeof appRouter`,
    ``,
  ].join("\n"),
  "src/post.ts": [
    `import { createTRPCReact } from "@trpc/react-query"`,
    `const trpc = createTRPCReact()`,
    `export function usePost() { return trpc.post.byId.useQuery({ id: 1 }) }`,
    ``,
  ].join("\n"),
}

const SERVED = {
  "ts:src/client.ts#loadInvoice": "ts:app/api/invoices/[id]/route.ts#GET",
  "ts:src/client.ts#createInvoice": "ts:app/api/invoices/route.ts#POST",
  "ts:src/client.ts#loadBilling": "ts:api/billing.controller.ts#BillingController.find",
  "ts:src/client.ts#ping": "ts:server/app.ts#app__all__$health__d0",
  "ts:src/client.ts#cancelOrder": "ts:worker/src/index.ts#app__delete__$orders$Zid__d0",
  "ts:src/client.ts#loadStock": "ts:nuxt/server/api/stock/[sku].get.ts#<default>",
  "ts:src/client.ts#removeReview": "ts:kit/src/routes/api/reviews/[id]/+server.ts#DELETE",
  "ts:src/client.ts#loadTicket": "ts:tickets/tickets.ts#tickets",
  "ts:src/client.ts#closeSession": "ts:web/app/session.ts#action",
  "ts:src/post.ts#usePost": "ts:server/router.ts#postRouter",
}

describe("e2e — requests matched to the routes that serve them", () => {
  beforeEach(async () => {
    for (const [file, source] of Object.entries(SERVERS)) await workspace.writeSource(file, source)
    await workspace.writeSource(CREATE_ROUTE, CREATE_ROUTE_SOURCE)
    await workspace.writeSource(CLIENT, CLIENT_SOURCE)
  })

  it("joins each request to the Symbol serving it, across Next.js, NestJS, Express, Fastify, Hono, tRPC, Nitro, SvelteKit and React Router", async () => {
    const result = await scanWorkspace()

    const servedBy = Object.fromEntries(
      Object.keys(SERVED).map((id) => [
        id,
        symbolById(result, id).effects.flatMap((effect) => effect.request?.servedBy ?? []),
      ]),
    )
    expect(servedBy).toEqual(
      Object.fromEntries(Object.entries(SERVED).map(([id, server]) => [id, [server]])),
    )
    expect(
      result.ir.dependencies
        .filter((dependency) => dependency.via === "http")
        .map(({ from, to, effect }) => [from, to, effect]),
    ).toEqual(
      Object.entries(SERVED)
        .map(
          ([from, to]) =>
            [from, to, from.endsWith("usePost") ? "network.rpc" : "network.http"] as const,
        )
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    )
    expect(symbolById(result, "ts:src/client.ts#charge").effects[0]?.request).toBeUndefined()
    expect(irSchemaViolations(result.ir)).toEqual([])
  })

  it("asks a handler written for what no other handler of its path answers only for that", async () => {
    const handler = "export default defineEventHandler(() => 1)\n"
    await workspace.writeSource("nuxt/server/api/orders/[id].get.ts", handler)
    await workspace.writeSource("nuxt/server/api/orders/[slug].ts", handler)
    await workspace.writeSource(
      "kit/src/routes/api/items/[id]/+server.ts",
      [
        `export async function GET() { return new Response() }`,
        `export async function fallback() { return new Response(null, { status: 405 }) }`,
        ``,
      ].join("\n"),
    )
    await workspace.writeSource(
      "server/carts.ts",
      [
        `import express from "express"`,
        `const app = express()`,
        `app.all("/api/carts/:id", (req, res) => res.end())`,
        `app.get("/api/carts/:id", (req, res) => res.json({}))`,
        ``,
      ].join("\n"),
    )
    await workspace.writeSource(
      CLIENT,
      ["orders", "items", "carts"]
        .flatMap((resource) =>
          ["GET", "PUT"].map(
            (method) =>
              `export async function ${method}_${resource}(id: string) { return fetch(\`/api/${resource}/\${id}\`, { method: "${method}" }) }`,
          ),
        )
        .join("\n"),
    )

    const { ir } = await scanWorkspace()

    const servedBy = ir.symbols
      .filter((symbol) => symbol.source.file === CLIENT)
      .map((symbol) => [
        symbol.name,
        symbol.effects.flatMap((effect) => effect.request?.servedBy ?? []),
      ])
    expect(Object.fromEntries(servedBy)).toEqual({
      GET_orders: ["ts:nuxt/server/api/orders/[id].get.ts#<default>"],
      PUT_orders: ["ts:nuxt/server/api/orders/[slug].ts#<default>"],
      GET_items: ["ts:kit/src/routes/api/items/[id]/+server.ts#GET"],
      PUT_items: ["ts:kit/src/routes/api/items/[id]/+server.ts#fallback"],
      GET_carts: [
        "ts:server/carts.ts#app__all__$api$carts$Zid__d0",
        "ts:server/carts.ts#app__get__$api$carts$Zid__d0",
      ],
      PUT_carts: ["ts:server/carts.ts#app__all__$api$carts$Zid__d0"],
    })
    expect(irSchemaViolations(ir)).toEqual([])
  })

  it("records routes and requests but matches none with matchEndpoints off", async () => {
    const result = await scanWorkspace({ matchEndpoints: false })

    expect(result.ir.dependencies.filter((dependency) => dependency.via === "http")).toEqual([])
    expect(symbolById(result, "ts:src/client.ts#createInvoice").effects[0]?.request).toEqual({
      protocol: "http",
      method: "POST",
      path: "/api/invoices",
    })
    expect(symbolById(result, "ts:app/api/invoices/route.ts#POST").routes).toEqual([
      { protocol: "http", method: "POST", path: "/api/invoices" },
    ])
  })

  it("joins a request of any method to the Pages Router API route serving its path", async () => {
    await workspace.writeSource(
      "pages/api/orders/[id].ts",
      [
        `import type { NextApiRequest, NextApiResponse } from "next"`,
        `export default function handler(req: NextApiRequest, res: NextApiResponse) { res.end() }`,
        ``,
      ].join("\n"),
    )
    await workspace.writeSource(
      "src/orders.ts",
      `export async function cancelOrder(id: string) { return fetch(\`/api/orders/\${id}\`, { method: "DELETE" }) }\n`,
    )

    const result = await scanWorkspace()

    expect(
      symbolById(result, "ts:src/orders.ts#cancelOrder").effects[0]?.request?.servedBy,
    ).toEqual(["ts:pages/api/orders/[id].ts#handler"])
  })

  it("joins what Nuxt's request functions ask for to the Nitro routes serving it", async () => {
    await workspace.writeSources({
      "shop/package.json": [JSON.stringify({ name: "shop", dependencies: { nuxt: "^4.0.0" } })],
      "shop/server/api/users/[id].get.ts": [
        "export default defineEventHandler(async (event) => {",
        '  await event.$fetch("/api/audit", { method: "post" })',
        "  return {}",
        "})",
      ],
      "shop/server/api/audit.post.ts": ["export default defineEventHandler(() => 1)"],
      "shop/app/utils/api.ts": [
        'import { ofetch } from "ofetch"',
        "",
        'export const api = ofetch.create({ baseURL: "/api" })',
      ],
      "shop/app/pages/index.vue": [
        '<script setup lang="ts">',
        "const id = ref(3)",
        `const { data } = await useFetch(() => \`/api/users/\${id.value}\`)`,
        `async function save() { await $fetch("/api/audit", { method: "POST" }) }`,
        "</script>",
        '<template><button @click="save">{{ data }}</button></template>',
      ],
      "shop/app/user.ts": [
        'import { api } from "./utils/api"',
        "",
        `export const user = (id: string) => api(\`/users/\${id}\`)`,
      ],
    })
    const result = await scanWorkspace()

    const user = ["ts:shop/server/api/users/[id].get.ts#<default>"]
    const audit = ["ts:shop/server/api/audit.post.ts#<default>"]
    const servedBy = (id: string) =>
      symbolById(result, id).effects.map((effect) => effect.request?.servedBy)
    expect(servedBy("ts:shop/app/pages/index.vue#<default>")).toEqual([user])
    expect(servedBy("ts:shop/app/pages/index.vue#save")).toEqual([audit])
    expect(servedBy("ts:shop/app/user.ts#user")).toEqual([user])
    expect(servedBy(user[0] ?? "")).toEqual([audit])
  })

  it("joins what a Hono client asks for to the routes of the app it is typed by", async () => {
    await workspace.writeSources({
      "worker/src/albums.ts": [
        'import { Hono } from "hono"',
        "",
        "export const albums = new Hono()",
        "albums.get('/', (c) => c.json([]))",
        "albums.get('/:id', (c) => c.json({}))",
        "",
        "const app = new Hono()",
        'app.route("/albums", albums)',
        "export type AlbumsType = typeof app",
        "export default app",
      ],
      "worker/src/client.ts": [
        'import { hc } from "hono/client"',
        'import type { AlbumsType } from "./albums"',
        "",
        'export const client = hc<AlbumsType>("http://localhost:8787")',
      ],
      "worker/src/page.ts": [
        'import { client } from "./client"',
        "",
        "export const list = () => client.albums.$get()",
        'export const one = (id: string) => client.albums[":id"].$get({ param: { id } })',
      ],
    })
    const result = await scanWorkspace()

    const served = ["list", "one"].map(
      (name) => symbolById(result, `ts:worker/src/page.ts#${name}`).effects[0]?.request?.servedBy,
    )
    expect(served).toEqual([
      ["ts:worker/src/albums.ts#albums__get__$__d0"],
      ["ts:worker/src/albums.ts#albums__get__$Zid__d0"],
    ])
  })

  it("draws a request and the handler serving it as one Slice when both change", async () => {
    const base = await scanWorkspace()
    await writeFile(
      join(workspace.root, CLIENT),
      CLIENT_SOURCE.replace(`{ method: "POST" }`, `{ method: "POST", body: "{}" }`),
    )
    await writeFile(
      join(workspace.root, CREATE_ROUTE),
      "export async function POST() { return Response.json({ ok: true }) }\n",
    )
    const head = await scanWorkspace()

    const markdown = projectDiff(diffIRs(base.ir, head.ir))
    expect(sectionOf(markdown, "## 🧵 Slice View").filter((line) => line.startsWith("#"))).toEqual([
      "## 🧵 Slice View",
      "### `POST /api/invoices` (2 symbols)",
    ])
    expect(markdown).toContain(
      [
        "- `createInvoice` — other code changed · `client.ts:4`",
        "  - `POST` *(request)* — other code changed · `route.ts:1`",
      ].join("\n"),
    )
  })
})
