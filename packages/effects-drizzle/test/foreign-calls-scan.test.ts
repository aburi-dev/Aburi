import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolNamed, useScratchWorkspace } from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"
import { drizzleEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("foreign-calls")

const scanWorkspace = () =>
  scanWith(workspace.root, { languages: [langTypescriptPlugin], effects: [drizzleEffectsPlugin] })

const manifest = (...dependencies: string[]) =>
  JSON.stringify({ dependencies: Object.fromEntries(dependencies.map((name) => [name, "*"])) })

describe("scan — collections beside a Drizzle client", () => {
  it("records the client's write and leaves a Map's and another driver's calls", async () => {
    await workspace.writeSources({
      "package.json": [manifest("drizzle-orm", "mysql2")],
      "src/db.ts": [
        'import { drizzle } from "drizzle-orm/node-postgres"',
        "export const db = drizzle(process.env.DATABASE_URL!)",
      ],
      "src/schema.ts": [
        'import { pgTable, text } from "drizzle-orm/pg-core"',
        'export const users = pgTable("users", { id: text("id") })',
      ],
      "src/cache.ts": [
        'import { eq } from "drizzle-orm"',
        'import type { PoolConnection } from "mysql2/promise"',
        'import { db } from "./db"',
        'import { users } from "./schema"',
        "",
        "const dbCache = new Map<string, string>()",
        "",
        "export async function forget(id: string, cache: Map<string, string>, conn: PoolConnection) {",
        "  dbCache.delete(id)",
        "  cache.delete(id)",
        "  await conn.execute(statement)",
        "  await db.delete(users).where(eq(users.id, id))",
        "}",
      ],
    })
    const result = await scanWorkspace()
    const forget = symbolNamed(result, "forget")

    expect(forget.effects.map((e) => [e.id, e.target, e.confidence])).toEqual([
      ["db.write", "db.delete", "high"],
    ])
    expect(forget.calls.map((call) => call.target)).toEqual(
      expect.arrayContaining(["dbCache.delete", "cache.delete", "conn.execute"]),
    )
    expect(result.ir.stats.declinedCalls).toBeUndefined()
  })
})

describe("scan — what a React ref holds beside a Drizzle client", () => {
  it("is no client, unless it is declared as one", async () => {
    await workspace.writeSources({
      "package.json": [manifest("drizzle-orm", "react")],
      "src/useSync.ts": [
        'import { useRef } from "react"',
        'import { eq } from "drizzle-orm"',
        'import type { NodePgDatabase } from "drizzle-orm/node-postgres"',
        "",
        "export function useSync(row: Row) {",
        "  const listeners = useRef(new Set<Row>())",
        "  const pendingRef = useRef(null)",
        "  const database = useRef<NodePgDatabase | null>(null)",
        "  listeners.current.delete(row)",
        "  pendingRef.current.delete(row)",
        "  pendingRef.current!.delete(row)",
        "  database.current!.delete(rows)",
        "}",
      ],
    })
    const { effects } = symbolNamed(await scanWorkspace(), "useSync")
    expect(effects.map((e) => [e.id, e.target, e.confidence])).toEqual([
      ["db.write", "database.current!.delete", "high"],
    ])
  })
})

describe("scan — a receiver whose declared type is not Drizzle's", () => {
  const effectsOf = async (dependencies: string[], ...source: string[]) => {
    await workspace.writeSources({
      "package.json": [manifest("drizzle-orm", ...dependencies)],
      "src/users.ts": ['import { eq } from "drizzle-orm"', ...source],
    })
    const run = symbolNamed(await scanWorkspace(), "run")
    return run.effects.map((e) => [e.id, e.target, e.confidence])
  }

  it("reads a type an unresolved path alias names by the receiver's name alone", async () => {
    expect(
      await effectsOf(
        [],
        'import type { DB } from "$lib/server/db"',
        "export async function run(db: DB, store: DB) {",
        "  await db.update(users)",
        "  await store.update(users)",
        "}",
      ),
    ).toEqual([
      ["db.write", "db.update", "high"],
      ["db.write", "store.update", "medium"],
    ])
  })

  it("records a client's name at medium where another package exports the type", async () => {
    expect(
      await effectsOf(
        ["@company/db"],
        'import type { DB } from "@company/db"',
        "export async function run(db: DB, store: DB) {",
        "  await db.update(users)",
        "  await store.update(users)",
        "}",
      ),
    ).toEqual([["db.write", "db.update", "medium"]])
  })

  it("reads a type the file declares as the file's, though a platform class has its name", async () => {
    expect(
      await effectsOf(
        [],
        'import type { NodePgDatabase } from "drizzle-orm/node-postgres"',
        "type Storage = NodePgDatabase",
        "export async function run(storage: Storage) {",
        "  await storage.delete(users)",
        "}",
      ),
    ).toEqual([["db.write", "storage.delete", "medium"]])
  })

  it("leaves a member of another package's object, unless its name says a client", async () => {
    expect(
      await effectsOf(
        ["fastify", "shopify-api-node"],
        'import type { FastifyInstance } from "fastify"',
        'import Shopify from "shopify-api-node"',
        "export async function run(shopify: Shopify, fastify: FastifyInstance) {",
        "  await shopify.order.delete(id)",
        "  await fastify.db.delete(users)",
        "}",
      ),
    ).toEqual([["db.write", "fastify.db.delete", "high"]])
  })
})

describe("scan — a Firestore batch beside a Drizzle query", () => {
  beforeEach(async () => {
    await workspace.writeSource(
      "src/migrate.ts",
      [
        `import { eq } from "drizzle-orm"`,
        `import { Firestore } from "@google-cloud/firestore"`,
        `import { db } from "./db"`,
        `import { users } from "./schema"`,
        ``,
        `const firestore = new Firestore()`,
        ``,
        `export async function copyUsers(ids: string[]) {`,
        `  const batch = firestore.batch()`,
        `  for (const id of ids) {`,
        `    const [row] = await db.select().from(users).where(eq(users.id, id))`,
        `    batch.set(firestore.doc(\`users/\${id}\`), row)`,
        `  }`,
        `  await batch.commit()`,
        `}`,
        ``,
        `export async function openTransaction(sequelize: { transaction(): Promise<unknown> }) {`,
        `  return sequelize.transaction()`,
        `}`,
        ``,
        `export async function renameUser(id: string, name: string) {`,
        `  await db.transaction(async (tx) => {`,
        `    await tx.update(users).set({ name }).where(eq(users.id, id))`,
        `  })`,
        `}`,
        ``,
      ].join("\n"),
    )
  })

  it("keeps the file's Symbols, the Drizzle read, and the foreign calls", async () => {
    const result = await scanWorkspace()
    expect(result.extractionFailures).toEqual([])
    expect(result.skipped).toEqual([])

    const copyUsers = symbolNamed(result, "copyUsers")
    expect(
      copyUsers.effects.map((e) => ({ id: e.id, target: e.target, confidence: e.confidence })),
    ).toEqual([{ id: "db.read", target: "db.select", confidence: "high" }])
    const targets = copyUsers.calls.map((call) => call.target)
    expect(targets).toContain("firestore.batch")
    expect(targets).not.toContain("db.select")

    const renameUser = symbolNamed(result, "renameUser")
    expect(
      renameUser.effects
        .filter((e) => e.id === "db.transaction")
        .map((e) => ({ id: e.id, target: e.target, confidence: e.confidence })),
    ).toEqual([{ id: "db.transaction", target: "db.transaction", confidence: "high" }])

    const openTransaction = symbolNamed(result, "openTransaction")
    expect(openTransaction.effects).toEqual([])
    expect(openTransaction.calls.map((call) => call.target)).toContain("sequelize.transaction")
  })
})

describe("scan — a zero-argument update() and delete() beside a Drizzle write", () => {
  beforeEach(async () => {
    await workspace.writeSource(
      "src/profile-form.ts",
      [
        `import { eq } from "drizzle-orm"`,
        `import { db } from "./db"`,
        `import { users } from "./schema"`,
        ``,
        `export class ProfileForm {`,
        `  update() {}`,
        ``,
        `  reset() {`,
        `    this.update()`,
        `  }`,
        ``,
        `  async rename(id: string, name: string) {`,
        `    await db.update(users).set({ name }).where(eq(users.id, id))`,
        `  }`,
        `}`,
        ``,
        `export function discardDraft(form: { delete(): void }) {`,
        `  form.delete()`,
        `}`,
        ``,
        `export function cancelEdit(form: { delete(): void }) {`,
        `  discardDraft(form)`,
        `}`,
        ``,
      ].join("\n"),
    )
  })

  it("keeps them as calls, with no write on their functions or the callers", async () => {
    const result = await scanWorkspace()
    expect(result.extractionFailures).toEqual([])
    expect(result.skipped).toEqual([])

    const reset = symbolNamed(result, "ProfileForm.reset")
    expect(reset.effects).toEqual([])
    expect(reset.calls.map((call) => call.target)).toContain("this.update")

    const discardDraft = symbolNamed(result, "discardDraft")
    expect(discardDraft.effects).toEqual([])
    expect(discardDraft.calls.map((call) => call.target)).toContain("form.delete")

    // The caller resolves to `discardDraft`, so a write recorded there would propagate here.
    const cancelEdit = symbolNamed(result, "cancelEdit")
    expect(cancelEdit.calls.map((call) => call.resolved)).toContain(discardDraft.id)
    expect(cancelEdit.effects).toEqual([])

    const rename = symbolNamed(result, "ProfileForm.rename")
    expect(
      rename.effects.map((e) => ({ id: e.id, target: e.target, confidence: e.confidence })),
    ).toEqual([{ id: "db.write", target: "db.update", confidence: "high" }])
  })
})

describe("scan — Express routes beside a Drizzle write", () => {
  it("leaves a route registration, its path quoted or in backticks, as a call", async () => {
    await workspace.writeSource(
      "src/routes/users.ts",
      [
        `import { drizzle } from "drizzle-orm/postgres-js"`,
        `import type { Router } from "express"`,
        `import { users } from "./schema"`,
        ``,
        `export function mountUserRoutes(router: Router, db: ReturnType<typeof drizzle>) {`,
        `  router.delete("/users/:id", async (req, res) => {`,
        `    await db.delete(users)`,
        `    res.json({ ok: true })`,
        `  })`,
        `  router.delete(\`/users/:id/sessions\`, async (req, res) => {`,
        `    res.json({ ok: true })`,
        `  })`,
        `}`,
        ``,
      ].join("\n"),
    )

    const result = await scanWorkspace()
    const mount = symbolNamed(result, "mountUserRoutes")

    expect(mount.effects).toMatchObject([
      { id: "db.write", target: "db.delete", confidence: "high" },
    ])
    expect(mount.calls.filter((call) => call.target === "router.delete")).toHaveLength(2)
  })
})
