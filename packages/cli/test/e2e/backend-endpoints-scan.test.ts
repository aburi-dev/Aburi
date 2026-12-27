import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import {
  irSchemaViolations,
  routesServed,
  symbolNamed,
  useScratchWorkspace,
} from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { runScan } from "../../src"
import { writeConfig } from "../workspace"

const workspace = useScratchWorkspace("backend-endpoints-e2e")

/** A TypeScript client beside a service of each framework, each a project of its own. */
const SOURCES = {
  "package.json": ['{ "name": "shop", "private": true, "workspaces": ["web", "mail", "site"] }'],
  "web/package.json": ['{ "name": "web" }'],
  "web/src/client.ts": [
    `export async function loadUser(id: string) { return fetch(\`/users/\${id}\`) }`,
    'export async function placeOrder() { return fetch("/v1/orders", { method: "POST" }) }',
    `export async function dropDraft(id: string) { return fetch(\`/drafts/\${id}\`, { method: "DELETE" }) }`,
    'export async function subscribe() { return fetch("/api/news", { method: "POST" }) }',
  ],
  "users/go.mod": [
    "module example.com/users",
    "go 1.24",
    "require github.com/gin-gonic/gin v1.11.0",
  ],
  "users/main.go": [
    "package main",
    'import "github.com/gin-gonic/gin"',
    "func main() {",
    "\tr := gin.Default()",
    '\tregisterUsers(r.Group("/users", requireUser))',
    "\tr.Run()",
    "}",
  ],
  "users/handlers.go": [
    "package main",
    'import "github.com/gin-gonic/gin"',
    'func registerUsers(users *gin.RouterGroup) { users.GET("/:id", showUser) }',
    "func requireUser(c *gin.Context) { c.Next() }",
    'func showUser(c *gin.Context) { c.JSON(200, c.Param("id")) }',
  ],
  "orders/Cargo.toml": [
    "[package]",
    'name = "orders"',
    'edition = "2021"',
    "[dependencies]",
    'axum = "0.8"',
  ],
  "orders/src/main.rs": [
    "mod routes;",
    "use axum::Router;",
    "#[tokio::main]",
    "async fn main() {",
    '    let app = Router::new().nest("/v1", routes::router());',
    '    let listener = tokio::net::TcpListener::bind("0.0.0.0:3000").await.unwrap();',
    "    axum::serve(listener, app).await.unwrap();",
    "}",
  ],
  "orders/src/routes.rs": [
    "use axum::{http::StatusCode, routing::post, Router};",
    'pub fn router() -> Router { Router::new().route("/orders", post(create)) }',
    "async fn create() -> StatusCode { StatusCode::CREATED }",
  ],
  "mail/package.json": [
    '{ "name": "mail", "dependencies": { "koa": "^3.0.0", "@koa/router": "^14.0.0" } }',
  ],
  "mail/src/app.ts": [
    'import Koa from "koa"',
    'import { drafts } from "./drafts"',
    "const app = new Koa()",
    "app.use(drafts.routes())",
    "app.listen(3000)",
  ],
  "mail/src/drafts.ts": [
    'import Router from "@koa/router"',
    'import { signedIn } from "./auth"',
    'export const drafts = new Router({ prefix: "/drafts" })',
    'drafts.delete("/:id", signedIn, async (ctx) => { ctx.status = 204 })',
  ],
  "mail/src/auth.ts": ["export async function signedIn(ctx, next) { await next() }"],
  "site/package.json": ['{ "name": "site", "dependencies": { "astro": "^7.0.0" } }'],
  "site/src/pages/api/news.ts": [
    'import type { APIRoute } from "astro"',
    "export const POST: APIRoute = async () => new Response(null, { status: 201 })",
  ],
}

describe("e2e — a TypeScript client's requests to Go, Rust, Koa and Astro services", () => {
  it("join the function that serves each, across Components and languages", async () => {
    await workspace.writeSources(SOURCES)
    await writeConfig(workspace.root, {
      languages: ["lang-go", "lang-rust", "lang-typescript"],
      frameworks: ["framework-astro", "framework-axum", "framework-gin", "framework-koa"],
      effects: ["effects-fetch"],
    })

    const { irPath } = await runScan({
      cwd: workspace.root,
      outputDir: resolve(workspace.root, ".aburi"),
      format: "json",
    })

    const ir = JSON.parse(await readFile(irPath as string, "utf8")) as IR
    expect(irSchemaViolations(ir)).toEqual([])
    expect(routesServed(ir)).toEqual([
      "POST /api/news POST",
      "DELETE /drafts/{id} drafts__delete__$Zid__d0",
      "GET /users/{id} showUser",
      "POST /v1/orders create",
    ])
    const nameOf = new Map<string, string>(
      ir.symbols.map(({ id, component, name }) => [id, `${component}.${name}`]),
    )
    expect(
      ir.dependencies
        .filter(({ via }) => via === "http")
        .map(({ from, to }) => [nameOf.get(from), nameOf.get(to)]),
    ).toEqual([
      ["web.dropDraft", "mail.drafts__delete__$Zid__d0"],
      ["web.loadUser", "users.showUser"],
      ["web.placeOrder", "orders.create"],
      ["web.subscribe", "site.POST"],
    ])
    expect(symbolNamed({ ir }, "drafts__delete__$Zid__d0").middleware).toEqual(["signedIn"])
    expect(symbolNamed({ ir }, "main").middleware).toEqual(['"use /users" requireUser'])
  })
})
