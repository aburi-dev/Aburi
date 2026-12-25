import { describe, expect, it } from "vitest"
import { type NitroFile, recognizeNitroFile } from "../src/index"

type RouteReading = Omit<NitroFile & { kind: "route" }, "declared">
type Reading = RouteReading | (NitroFile & { kind: "middleware" })

const route = (path: string, more: Partial<RouteReading> = {}): Reading => ({
  kind: "route",
  path,
  method: null,
  websocket: false,
  env: null,
  ...more,
})

const MIDDLEWARE: Reading = { kind: "middleware" }

describe("recognizeNitroFile", () => {
  it.each<[string, Reading]>([
    ["server/api/hello.ts", route("/api/hello")],
    ["server/api/invoices/[id].post.ts", route("/api/invoices/:id", { method: "POST" })],
    ["server/api/foo/index.get.ts", route("/api/foo", { method: "GET" })],
    ["server/api/index.ts", route("/api")],
    ["server/routes/index.ts", route("/")],
    ["server/routes/index.get.js", route("/", { method: "GET" })],
    ["server/routes/sitemap.xml.ts", route("/sitemap.xml")],
    ["server/api/report.query.mts", route("/api/report.query")],
    ["server/api/reindex.ts", route("/api/reindex")],
    ["server/api/index/stats.ts", route("/api/index/stats")],
    ["server/api/foo/[...].ts", route("/api/foo/**")],
    ["server/api/files/[...path].get.ts", route("/api/files/**:path", { method: "GET" })],
    ["server/api/(admin)/users.get.ts", route("/api/users", { method: "GET" })],
    [
      "server/api/orgs/[org]/members/[id].delete.ts",
      route("/api/orgs/:org/members/:id", { method: "DELETE" }),
    ],
    ["server/routes/_ws.ws.ts", route("/_ws.ws")],
    ["server/api/debug.get.dev.ts", route("/api/debug", { method: "GET", env: "dev" })],
    ["server/api/build-info.prerender.ts", route("/api/build-info", { env: "prerender" })],
    ["server/middleware/auth.ts", MIDDLEWARE],
    ["server/middleware/01.nested/log.cjs", MIDDLEWARE],
    ["layers/billing/server/api/pay.post.ts", route("/api/pay", { method: "POST" })],
  ])("reads %s of a Nuxt app", (path, file) => {
    expect(recognizeNitroFile(path, ".", "nuxt")).toMatchObject(file)
  })

  it.each([
    "server/utils/db.ts",
    "server/plugins/sentry.ts",
    "server/tasks/db/migrate.ts",
    "server/api/hello.test.ts",
    "server/api/hello.spec.ts",
    "server/api/types.d.ts",
    "server/api/readme.md",
    "server/api/Makefile",
    "server/api",
    "middleware/auth.ts",
    "api/hello.ts",
    "routes/hello.ts",
    "app/server/api/hello.ts",
  ])("leaves %s of a Nuxt app alone", (path) => {
    expect(recognizeNitroFile(path, ".", "nuxt")).toBeNull()
  })

  it.each<[string, Reading]>([
    ["routes/hello.get.ts", route("/hello", { method: "GET" })],
    ["routes/report.query.ts", route("/report", { method: "QUERY" })],
    ["routes/_ws.ws.ts", route("/_ws", { websocket: true })],
    ["api/hello.ts", route("/api/hello")],
    ["middleware/auth.ts", MIDDLEWARE],
    ["server/routes/a.ts", route("/a")],
    ["server/middleware/a.ts", MIDDLEWARE],
  ])("reads %s of a Nitro project, scanned at its root or its server/", (path, file) => {
    expect(recognizeNitroFile(path, ".", "nitro")).toMatchObject(file)
  })

  it.each(["layers/billing/server/api/pay.ts", "plugins/a.ts", "server/utils/a.ts"])(
    "leaves %s of a Nitro project alone",
    (path) => {
      expect(recognizeNitroFile(path, ".", "nitro")).toBeNull()
    },
  )

  it.each<[string, Reading]>([
    ["apps/web/server/api/a.ts", route("/api/a")],
    ["apps/web/layers/x/server/routes/b.ts", route("/b")],
  ])("reads %s against the project at apps/web", (path, file) => {
    expect(recognizeNitroFile(path, "apps/web", "nuxt")).toMatchObject(file)
  })

  it.each(["apps/other/server/api/a.ts", "server/api/a.ts", "apps/web"])(
    "leaves %s alone, outside the project at apps/web",
    (path) => {
      expect(recognizeNitroFile(path, "apps/web", "nuxt")).toBeNull()
    },
  )
})
