import { fetchEffectsPlugin } from "@aburi/effects-fetch"
import { prismaEffectsPlugin } from "@aburi/effects-prisma"
import { svelteKitFrameworkPlugin } from "@aburi/framework-sveltekit"
import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import type { Symbol as IRSymbol } from "@aburi/types"
import { beforeEach, describe, expect, it } from "vitest"

const workspace = useScratchWorkspace("sveltekit-route")

const lineup = {
  languages: [langTypescriptPlugin],
  frameworks: [svelteKitFrameworkPlugin],
  effects: [prismaEffectsPlugin, fetchEffectsPlugin],
}

// `svelte-kit sync` writes `$lib` into `.svelte-kit/tsconfig.json`, which the app's own extends.
const FILES: Record<string, string> = {
  "package.json": JSON.stringify({
    name: "shop",
    private: true,
    dependencies: { "@prisma/client": "^6.0.0" },
    devDependencies: { "@sveltejs/kit": "^2.40.0", svelte: "^5.0.0" },
  }),
  "tsconfig.json": JSON.stringify({ extends: "./.svelte-kit/tsconfig.json" }),
  ".svelte-kit/tsconfig.json": JSON.stringify({
    compilerOptions: { paths: { $lib: ["../src/lib"], "$lib/*": ["../src/lib/*"] } },
  }),
  "src/lib/server/db.ts": [
    'import { PrismaClient } from "@prisma/client"',
    "",
    "export const prisma = new PrismaClient()",
    "",
  ].join("\n"),
  "src/lib/server/auth.ts": [
    'import type { Handle } from "@sveltejs/kit"',
    'import { prisma } from "./db"',
    "",
    "export const authenticate: Handle = async ({ event, resolve }) => {",
    '  const token = event.cookies.get("session") ?? ""',
    "  event.locals.user = await prisma.session.findUnique({ where: { token } })",
    "  return resolve(event)",
    "}",
    "",
  ].join("\n"),
  "src/hooks.server.ts": [
    'import { sequence } from "@sveltejs/kit/hooks"',
    'import { authenticate } from "$lib/server/auth"',
    "",
    "export const handle = sequence(authenticate)",
    "",
  ].join("\n"),
  "src/routes/api/orders/+server.ts": [
    'import { prisma } from "$lib/server/db"',
    "",
    "export async function GET() {",
    "  return Response.json(await prisma.order.findMany())",
    "}",
    "",
    "export async function POST({ request }: { request: Request }) {",
    "  const order = await prisma.order.create({ data: await request.json() })",
    "  return Response.json(order, { status: 201 })",
    "}",
    "",
  ].join("\n"),
  "src/routes/(shop)/orders/[id]/+page.server.ts": [
    'import { error } from "@sveltejs/kit"',
    'import { prisma } from "$lib/server/db"',
    "",
    "export async function load({ params, locals }) {",
    '  if (!locals.user) error(401, "Sign in")',
    "  return { order: await prisma.order.findUniqueOrThrow({ where: { id: params.id } }) }",
    "}",
    "",
    "async function archive({ params }) {",
    "  await prisma.order.delete({ where: { id: params.id } })",
    "}",
    "",
    "export const actions = {",
    "  cancel: async ({ params }) => {",
    '    await prisma.order.update({ where: { id: params.id }, data: { status: "cancelled" } })',
    "  },",
    "  archive,",
    "}",
    "",
  ].join("\n"),
}

const effectsOf = (symbol: IRSymbol) =>
  symbol.effects.map(({ id, propagated }) => `${id}${propagated === true ? " (propagated)" : ""}`)

describe("scan — a SvelteKit app whose routes and hooks reach a database", () => {
  beforeEach(async () => {
    for (const [path, content] of Object.entries(FILES)) await workspace.writeSource(path, content)
  })

  it("puts each endpoint's effect on the handler that performs it", async () => {
    const result = await scanWith(workspace.root, lineup)
    const get = symbolById(result, "ts:src/routes/api/orders/+server.ts#GET")
    const post = symbolById(result, "ts:src/routes/api/orders/+server.ts#POST")

    expect([get.extKind, post.extKind]).toEqual([
      "framework:sveltekit:endpoint",
      "framework:sveltekit:endpoint",
    ])
    expect(get.derivedBy).toContain("route-path:/api/orders")
    expect([effectsOf(get), effectsOf(post)]).toEqual([["db.read"], ["db.write"]])
  })

  it("files a page's load and form actions, each with its own effect", async () => {
    const result = await scanWith(workspace.root, lineup)
    const at = (name: string) =>
      symbolById(result, `ts:src/routes/(shop)/orders/[id]/+page.server.ts#${name}`)

    expect(at("load").extKind).toBe("framework:sveltekit:page-server-load")
    expect(at("load").derivedBy).toContain("route-path:/orders/[id]")
    expect(at("load").rules.map(({ type }) => type)).toContain("guard")
    expect(effectsOf(at("load"))).toEqual(["db.read"])
    expect(at("actions.cancel").extKind).toBe("framework:sveltekit:action")
    expect(effectsOf(at("actions.cancel"))).toEqual(["db.write"])
    expect(at("actions").extKind).toBe("framework:sveltekit:actions")
    expect(effectsOf(at("actions"))).toEqual(["db.write (propagated)"])
  })

  it("records the requests made with the fetch SvelteKit hands a load and an endpoint", async () => {
    await workspace.writeSources({
      "src/routes/items/[id]/+page.ts": [
        'import type { PageLoad } from "./$types"',
        "",
        "export const load: PageLoad = async ({ fetch, params }) => {",
        `  const res = await fetch(\`/api/items/\${params.id}\`)`,
        "  return { item: await res.json() }",
        "}",
      ],
      "src/routes/items/[id]/+page.server.ts": [
        "export async function load(event) {",
        '  const res = await event.fetch("/api/other")',
        "  return { other: await res.json() }",
        "}",
      ],
      "src/routes/api/items/[id]/+server.ts": [
        "export async function GET({ fetch, params }) {",
        "  return read(fetch, params.id)",
        "}",
        "",
        "function read(fetch, id) {",
        `  return fetch(\`https://example.com/\${id}\`)`,
        "}",
      ],
    })
    const result = await scanWith(workspace.root, lineup)
    const requestsOf = (id: string) =>
      symbolById(result, id).effects.map(({ target, derivedBy }) => [target, derivedBy])

    expect(requestsOf("ts:src/routes/items/[id]/+page.ts#load")).toEqual([
      ["fetch", "effects-plugin:fetch:GET:/api/items/*"],
    ])
    expect(requestsOf("ts:src/routes/items/[id]/+page.server.ts#load")).toEqual([
      ["event.fetch", "effects-plugin:fetch:GET:/api/other"],
    ])
    expect(requestsOf("ts:src/routes/api/items/[id]/+server.ts#read")).toEqual([])
  })

  it("records the request of every function SvelteKit hands a fetch, and of no other", async () => {
    const READS = {
      "+page.ts": ["export const load = ({ fetch }) => fetch(url)"],
      "+layout.ts": ["export const load = (event) => event.fetch(url)"],
      "+page.server.ts": [
        "export async function load({ fetch }) { return fetch(url) }",
        "export const actions = {",
        "  save: async ({ fetch }) => fetch(url),",
        "  async drop(event) { await event.fetch(url) },",
        "}",
      ],
      "+layout.server.ts": ["export const load = async (event) => event.fetch(url)"],
      "+server.ts": [
        "export const GET = ({ fetch }) => fetch(url)",
        "export async function POST(event) { return event.fetch(url) }",
      ],
    }
    await workspace.writeSources({
      ...Object.fromEntries(
        Object.entries(READS).map(([name, source]) => [`src/routes/feed/${name}`, source]),
      ),
      "src/hooks.server.ts": [
        "export const handle = async ({ event, resolve }) => {",
        "  await event.fetch(url)",
        "  return resolve(event)",
        "}",
        "export const handleFetch = ({ request, fetch }) => fetch(request)",
        "export const handleError = ({ event }) => { event.fetch(url) }",
        "export const init = ({ fetch }) => fetch(url)",
      ],
      "src/hooks.ts": ["export const reroute = ({ url, fetch }) => fetch(url)"],
    })
    const { ir } = await scanWith(workspace.root, lineup)
    const requesting = ir.symbols
      .filter(({ effects }) => effects.some((e) => e.id === "network.http" && !e.propagated))
      .map(({ name, extKind }) => `${extKind?.replace("framework:sveltekit:", "")} ${name}`)
      .sort()

    expect(requesting).toEqual([
      "action actions.drop",
      "action actions.save",
      "endpoint GET",
      "endpoint POST",
      "handle handle",
      "handle-error handleError",
      "handle-fetch handleFetch",
      "layout-load load",
      "layout-server-load load",
      "page-load load",
      "page-server-load load",
      "reroute reroute",
    ])
  })

  it("carries what a handle sequence() composes reads to the handle", async () => {
    const result = await scanWith(workspace.root, lineup)
    const handle = symbolById(result, "ts:src/hooks.server.ts#handle")

    expect(handle.extKind).toBe("framework:sveltekit:handle")
    expect(handle.middleware).toEqual(["authenticate"])
    expect(effectsOf(handle)).toEqual(["db.read (propagated)"])
  })
})
