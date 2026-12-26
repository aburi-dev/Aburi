import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { component, frameworkEntries, useScratchWorkspace } from "@aburi/test-support"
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
      serves: (file: string) =>
        ir.symbols
          .filter((symbol) => symbol.source.file === file)
          .flatMap(({ routes }) => routes ?? [])
          .map(({ method, path, fallback }) =>
            [method, path, ...(fallback === true ? ["(fallback)"] : [])].join(" "),
          ),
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
      "server/api/report.query.ts": "export default defineEventHandler(() => 1)",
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
      role("route", ["route", "route-path:/_ws.ws"]),
    )
    expect(read("server/api/report.query.ts", DEFAULT)).toEqual(
      role("route", ["route", "route-path:/api/report.query"]),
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

  it.each([
    ["server/api/invoices/[id].post.ts", ["POST /api/invoices/{id}"]],
    ["server/api/invoices/index.get.ts", ["GET /api/invoices"]],
    ["server/routes/index.ts", ["* / (fallback)"]],
    ["server/routes/files/[...path].get.ts", ["GET /files/{path...}"]],
    ["server/routes/[...].ts", ["* /{...} (fallback)"]],
    ["server/api/(admin)/users.get.prod.ts", ["GET /api/users"]],
    ["server/api/debug.get.dev.ts", []],
    ["server/routes/sitemap.prerender.ts", []],
    ["server/api/[my-id].get.ts", ["GET /api/{my-id}"]],
    ["server/api/v[version]/users.get.ts", []],
    ["server/api/[my]-id.get.ts", []],
    ["server/routes/[slug].xml.ts", []],
    ["server/routes/[...path].json.ts", []],
    ["server/routes/[from]-[to].ts", []],
    ["server/routes/[...path]/raw.get.ts", []],
    ["server/middleware/auth.ts", []],
  ])("%s serves %j", async (file, routes) => {
    const read = await scanned({
      "package.json": NUXT_APP,
      [file]: "export default defineEventHandler(() => 1)",
    })
    expect(read.serves(file)).toEqual(routes)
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

  it.each<[string, string, string[], string[]]>([
    [
      "a single function onRequest is handed",
      "export default defineEventHandler({ onRequest: requireUser, handler: list })",
      ["requireUser"],
      ["defineEventHandler@2", "requireUser@2", "list@2"],
    ],
    [
      "h3 1's keys alone, in a Nuxt app",
      "export default defineEventHandler({ middleware: [requireAdmin], onRequest: [requireUser], handler: list })",
      ["requireUser"],
      ["defineEventHandler@2", "requireUser@2", "list@2"],
    ],
    [
      "defineValidatedHandler's middleware, which h3 2 runs",
      "export default defineValidatedHandler({ middleware: [requireUser], handler: list })",
      ["requireUser"],
      ["defineValidatedHandler@2", "requireUser@2", "list@2"],
    ],
    [
      "a definer nested in a cached one",
      "export default defineCachedEventHandler(defineEventHandler({ onRequest: [requireUser], handler: list }))",
      ["requireUser"],
      ["defineCachedEventHandler@2", "defineEventHandler@2", "requireUser@2", "list@2"],
    ],
    [
      "a definer an object's handler holds",
      "export default defineEventHandler({ onRequest: [requireUser], handler: defineCachedEventHandler(list) })",
      ["requireUser"],
      ["defineEventHandler@2", "defineCachedEventHandler@2", "requireUser@2", "list@2"],
    ],
    [
      "an object spread, in the order written",
      "export default defineEventHandler({ ...guarded, onRequest: [requireUser], handler: list })",
      ["...guarded", "requireUser"],
      ["defineEventHandler@2", "guarded@2", "requireUser@2", "list@2"],
    ],
    [
      "a WebSocket handler's hooks",
      "export default defineWebSocketHandler({ upgrade: requireUser, message: list })",
      ["requireUser"],
      ["defineWebSocketHandler@2", "requireUser@2", "list@2"],
    ],
    [
      "an app's own wrapper",
      "export default defineProtectedHandler(list)",
      ["defineProtectedHandler(list)"],
      ["defineProtectedHandler@2", "list@2"],
    ],
    [
      "an app's own wrapper around a definer, by the options it is handed beside it",
      'export default defineProtectedHandler(defineEventHandler({ onRequest: requireUser, handler: list }), { role: "admin" })',
      ['defineProtectedHandler(…, { role: "admin" })', "requireUser"],
      ["defineProtectedHandler@2", "defineEventHandler@2", "requireUser@2", "list@2"],
    ],
    [
      "an app's own wrapper handed its options first",
      'export default defineProtectedHandler({ role: "admin" })(defineEventHandler({ onRequest: requireUser, handler: list }))',
      ['defineProtectedHandler({ role: "admin" })(…)', "requireUser"],
      [
        "defineProtectedHandler@2",
        "defineProtectedHandler@2",
        "defineEventHandler@2",
        "requireUser@2",
        "list@2",
      ],
    ],
    [
      "a handler a binding holds",
      "const handler = defineEventHandler({ onRequest: [requireUser], handler: list })\nexport default handler",
      ["requireUser"],
      ["defineEventHandler@2", "requireUser@2", "list@2"],
    ],
  ])("names and calls %s", async (_case, source, middleware, calls) => {
    const file = "server/api/report.get.ts"
    const read = await scanned({
      "package.json": NUXT_APP,
      [file]: `import { guarded, list, requireAdmin, requireUser } from "../utils/auth"\n${source}`,
    })
    const name = source.includes("export default handler") ? "handler" : DEFAULT
    expect(read(file, name)?.extKind).toBe(`${PREFIX}route`)
    expect([read(file, name)?.middleware, read.calls(file, name)]).toEqual([middleware, calls])
  })

  it("reads an app whose only package.json is above its Component's root", async () => {
    await workspace.writeSource("package.json", NUXT_APP)
    await workspace.writeSource(
      "apps/web/server/api/me.get.ts",
      "export default defineEventHandler(() => 1)",
    )
    const components = [component({ id: "web", name: "web", roots: ["apps/web"] })]
    const { ir } = await scanWith(workspace.root, LINEUP, {}, { components })
    const handler = ir.symbols.find(
      (symbol) => symbol.source.file === "apps/web/server/api/me.get.ts",
    )

    expect(handler === undefined ? null : readOf(handler)).toEqual(
      role("route", ["route:GET", "route-path:/api/me"]),
    )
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

  it("reads Nitro 3's .query and .ws suffixes, and h3 2's keys on defineHandler", async () => {
    const read = await scanned({
      "package.json": manifest({ nitro: "^3.0.0" }),
      "routes/report.query.ts": "export default defineHandler(() => 1)",
      "routes/_ws.ws.ts": "export default defineWebSocketHandler({ open(peer) {} })",
      "routes/admin.ts": [
        'import { requireAdmin, requireUser } from "./auth"',
        "export default defineHandler({ onRequest: [requireUser], middleware: [requireAdmin], handler: () => 1 })",
      ].join("\n"),
    })

    expect(read("routes/report.query.ts", DEFAULT)).toEqual(
      role("route", ["route:QUERY", "route-path:/report"]),
    )
    expect(read("routes/_ws.ws.ts", DEFAULT)).toEqual(
      role("route", ["route", "websocket", "route-path:/_ws"]),
    )
    expect(read("routes/admin.ts", DEFAULT)?.middleware).toEqual(["requireAdmin"])
  })

  it("classifies a plain function where the package records nitro", async () => {
    const read = await scanned({
      "package.json": manifest({ nitropack: "^2.14.0" }),
      "routes/users.ts": "export default async function list() { return [] }",
    })

    expect(read("routes/users.ts", "list")).toEqual(role("route", ["route", "route-path:/users"]))
  })

  it("classifies an object written as the default export where the package records nitro", async () => {
    const read = await scanned({
      "package.json": manifest({ nitropack: "^2.14.0" }),
      "routes/health.ts": 'export default { handler() { return "ok" } }',
    })

    expect(read("routes/health.ts", DEFAULT)).toEqual(
      role("route", ["route", "route-path:/health"]),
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
