import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { frameworkEntries, useScratchWorkspace } from "@aburi/test-support"
import type { Symbol as IRSymbol } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { nitroFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("nitro-scan")

const LINEUP = { languages: [langTypescriptPlugin], frameworks: [nitroFrameworkPlugin] }

const PREFIX = "framework:nitro:"

interface Read {
  readonly extKind: string | null
  readonly derivedBy: readonly string[]
  readonly middleware?: readonly string[]
}

function readOf(symbol: IRSymbol): Read {
  return {
    extKind: symbol.extKind,
    derivedBy: frameworkEntries(symbol, PREFIX),
    ...(symbol.middleware === undefined ? {} : { middleware: symbol.middleware }),
  }
}

async function scanned(files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) await workspace.writeSource(path, content)
  const { ir } = await scanWith(workspace.root, LINEUP)
  const find = (file: string, name: string) =>
    ir.symbols.find((s) => s.source.file === file && s.name === name)
  return Object.assign(
    (file: string, name: string): Read | null => {
      const symbol = find(file, name)
      return symbol === undefined ? null : readOf(symbol)
    },
    {
      calls: (file: string, name: string) =>
        find(file, name)?.calls.map(({ target, line }) => `${target}@${line}`) ?? [],
    },
  )
}

const role = (extKind: string, derivedBy: string[], more: Partial<Read> = {}): Read => ({
  extKind: `${PREFIX}${extKind}`,
  derivedBy: derivedBy.map((entry) =>
    entry.startsWith("route-path:") ? entry : `${PREFIX}${entry}`,
  ),
  ...more,
})

const manifest = (dependencies: Record<string, string>) =>
  JSON.stringify({ name: "app", private: true, dependencies })

const NUXT_APP = manifest({ nuxt: "^4.7.0", vue: "^3.5.0" })

const DEFAULT = "<default>"

describe("a Nuxt app's server routes", () => {
  it("classifies each default export under server/api and server/routes, with its path and method", async () => {
    const read = await scanned({
      "package.json": NUXT_APP,
      "server/api/invoices/[id].post.ts": [
        "export default defineEventHandler(async (event) => {",
        '  const id = getRouterParam(event, "id")',
        "  return { id }",
        "})",
      ].join("\n"),
      "server/api/invoices/index.get.ts": [
        'import { listInvoices } from "../../utils/invoices"',
        "const handler = defineCachedEventHandler(listInvoices, { maxAge: 60 })",
        "export default handler",
      ].join("\n"),
      "server/utils/invoices.ts": "export async function listInvoices() { return [] }",
      "server/routes/health.ts": "export default async function health() { return 'ok' }",
      "server/routes/files/[...path].get.ts": "export default async (event) => event.path",
      "server/routes/_ws.ws.ts": "export default defineWebSocketHandler({ open(peer) {} })",
      "server/api/debug.get.dev.ts": "export default defineEventHandler(() => 1)",
      "server/api/helpers.ts": "export function helper() { return 1 }",
      "layers/billing/server/api/pay.post.ts": "export default defineEventHandler(() => 1)",
    })

    expect(read("server/api/invoices/[id].post.ts", DEFAULT)).toEqual(
      role("route", ["route:POST", "route-path:/api/invoices/:id"]),
    )
    expect(read("server/api/invoices/index.get.ts", "handler")).toEqual(
      role("route", ["route:GET", "route-path:/api/invoices"]),
    )
    expect(read("server/routes/health.ts", "health")).toEqual(
      role("route", ["route", "route-path:/health"]),
    )
    expect(read("server/routes/files/[...path].get.ts", DEFAULT)).toEqual(
      role("route", ["route:GET", "route-path:/files/**:path"]),
    )
    expect(read("server/routes/_ws.ws.ts", DEFAULT)).toEqual(
      role("route", ["route", "websocket", "route-path:/_ws"]),
    )
    expect(read("server/api/debug.get.dev.ts", DEFAULT)).toEqual(
      role("route", ["route:GET", "env:dev", "route-path:/api/debug"]),
    )
    expect(read("layers/billing/server/api/pay.post.ts", DEFAULT)).toEqual(
      role("route", ["route:POST", "route-path:/api/pay"]),
    )
    expect(read("server/api/helpers.ts", "helper")).toEqual({ extKind: null, derivedBy: [] })
    expect(read("server/utils/invoices.ts", "listInvoices")).toEqual({
      extKind: null,
      derivedBy: [],
    })
  })

  it("adds a call to a handler a definer is handed by name", async () => {
    const read = await scanned({
      "package.json": NUXT_APP,
      "server/api/invoices/index.get.ts": [
        'import { listInvoices } from "../../utils/invoices"',
        "export default defineCachedEventHandler(listInvoices, { maxAge: 60 })",
      ].join("\n"),
      "server/utils/invoices.ts": "export async function listInvoices() { return [] }",
    })

    expect(read.calls("server/api/invoices/index.get.ts", DEFAULT)).toEqual([
      "defineCachedEventHandler@2",
      "listInvoices@2",
    ])
  })

  it("names what an object handler runs ahead of it, and calls each function it hands over", async () => {
    const read = await scanned({
      "package.json": NUXT_APP,
      "server/api/admin/report.get.ts": [
        'import { requireRole, requireUser } from "../../utils/auth"',
        'import { buildReport, stamp } from "../../utils/report"',
        "export default defineEventHandler({",
        '  onRequest: [requireUser, requireRole("admin")],',
        "  onBeforeResponse: stamp,",
        "  handler: buildReport,",
        "})",
      ].join("\n"),
      "server/api/admin/audit.get.ts": [
        'import { defineHandler } from "h3"',
        'import { requireAdmin } from "../../utils/auth"',
        "export default defineHandler({",
        "  middleware: [requireAdmin],",
        "  async handler(event) {",
        "    return readAudit(event)",
        "  },",
        "})",
      ].join("\n"),
      "server/api/admin/shorthand.get.ts": [
        'import { requireUser } from "../../utils/auth"',
        "const onRequest = [requireUser]",
        "async function handler() { return 1 }",
        "export default eventHandler({ onRequest, handler })",
      ].join("\n"),
    })

    expect(read("server/api/admin/report.get.ts", DEFAULT)?.middleware).toEqual([
      "requireUser",
      'requireRole("admin")',
    ])
    expect(read.calls("server/api/admin/report.get.ts", DEFAULT)).toEqual([
      "defineEventHandler@3",
      "requireRole@4",
      "requireUser@4",
      "stamp@5",
      "buildReport@6",
    ])
    expect(read("server/api/admin/audit.get.ts", DEFAULT)?.middleware).toEqual(["requireAdmin"])
    expect(read.calls("server/api/admin/audit.get.ts", DEFAULT)).toContain("requireAdmin@4")
    expect(read("server/api/admin/shorthand.get.ts", DEFAULT)?.middleware).toEqual(["onRequest"])
    expect(read.calls("server/api/admin/shorthand.get.ts", DEFAULT)).toEqual([
      "eventHandler@4",
      "onRequest@4",
      "handler@4",
    ])
  })

  it("classifies server middleware, and leaves the app's route middleware alone", async () => {
    const read = await scanned({
      "package.json": NUXT_APP,
      "server/middleware/auth.ts": [
        "export default defineEventHandler(async (event) => {",
        "  event.context.user = await getUser(event)",
        "})",
      ].join("\n"),
      "middleware/auth.global.ts": "export default defineNuxtRouteMiddleware(() => {})",
      "app/middleware/admin.ts": "export default defineNuxtRouteMiddleware(() => {})",
    })

    expect(read("server/middleware/auth.ts", DEFAULT)).toEqual(role("middleware", ["middleware"]))
    expect(read("middleware/auth.global.ts", DEFAULT)?.extKind).toBeNull()
    expect(read("app/middleware/admin.ts", DEFAULT)?.extKind).toBeNull()
  })

  it("reads an app's paths from its own package in a monorepo", async () => {
    const read = await scanned({
      "package.json": JSON.stringify({ name: "root", private: true, workspaces: ["apps/*"] }),
      "apps/web/package.json": JSON.stringify({ name: "web", dependencies: { nuxt: "^4.7.0" } }),
      "apps/web/server/api/me.get.ts": "export default defineEventHandler(() => 1)",
    })

    expect(read("apps/web/server/api/me.get.ts", DEFAULT)).toEqual(
      role("route", ["route:GET", "route-path:/api/me"]),
    )
  })
})

describe("a Nitro project", () => {
  it("reads the handler directories at its root and under server/", async () => {
    const read = await scanned({
      "package.json": manifest({ nitropack: "^2.14.0" }),
      "routes/index.ts": "export default defineEventHandler(() => 'home')",
      "api/users/[id].get.ts": "export default defineEventHandler(() => 1)",
      "middleware/cors.ts": "export default defineEventHandler(() => {})",
      "server/routes/about.ts": "export default defineEventHandler(() => 'about')",
    })

    expect(read("routes/index.ts", DEFAULT)).toEqual(role("route", ["route", "route-path:/"]))
    expect(read("api/users/[id].get.ts", DEFAULT)).toEqual(
      role("route", ["route:GET", "route-path:/api/users/:id"]),
    )
    expect(read("middleware/cors.ts", DEFAULT)).toEqual(role("middleware", ["middleware"]))
    expect(read("server/routes/about.ts", DEFAULT)).toEqual(
      role("route", ["route", "route-path:/about"]),
    )
  })
})

describe("a package recording no framework", () => {
  it.each<[string, string, string, string | null]>([
    [
      "a function nothing marks as Nitro's",
      "export default async function list() { return [] }",
      "list",
      null,
    ],
    [
      "a handler a definer builds",
      "export default defineEventHandler(async () => [])",
      DEFAULT,
      `${PREFIX}route`,
    ],
    [
      "a function in a module that imports h3",
      'import { getQuery } from "h3"\nexport default async function list(event) { return getQuery(event) }',
      "list",
      `${PREFIX}route`,
    ],
    [
      "a function in a module that imports Nitro 3",
      'import { useStorage } from "nitro/storage"\nexport default async function list() { return useStorage().getKeys() }',
      "list",
      `${PREFIX}route`,
    ],
  ])("classifies %s only with evidence", async (_case, source, name, extKind) => {
    const read = await scanned({ "package.json": manifest({}), "routes/users.ts": source })

    expect(read("routes/users.ts", name)?.extKind).toBe(extKind)
  })
})

describe("a package recording another framework", () => {
  it("is left to that framework's plugins", async () => {
    const read = await scanned({
      "package.json": manifest({ express: "^5.0.0" }),
      "routes/users.ts": "export default defineEventHandler(() => [])",
    })

    expect(read("routes/users.ts", DEFAULT)?.extKind).toBeNull()
  })
})
