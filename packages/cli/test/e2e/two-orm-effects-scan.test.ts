import { drizzleEffectsPlugin } from "@aburi/effects-drizzle"
import { kyselyEffectsPlugin } from "@aburi/effects-kysely"
import { prismaEffectsPlugin } from "@aburi/effects-prisma"
import { typeormEffectsPlugin } from "@aburi/effects-typeorm"
import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolNamed, useScratchWorkspace } from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"

const workspace = useScratchWorkspace("two-orm-effects")

describe("scan — a file that moves rows from Prisma to Drizzle", () => {
  beforeEach(async () => {
    await workspace.writeSource(
      "src/move.ts",
      [
        `import { PrismaClient } from "@prisma/client"`,
        `import { drizzle } from "drizzle-orm/node-postgres"`,
        `import { integer, pgTable, text } from "drizzle-orm/pg-core"`,
        ``,
        `const users = pgTable("users", { id: integer("id"), name: text("name") })`,
        `const prisma = new PrismaClient()`,
        `const db = drizzle(process.env.DATABASE_URL ?? "")`,
        ``,
        `export async function moveUser(id: number) {`,
        `  const user = await prisma.user.findUnique({ where: { id } })`,
        `  await db.insert(users).values({ id, name: user?.name ?? "" })`,
        `  await prisma.user.update({ where: { id }, data: { migrated: true } })`,
        `  await prisma.user.delete({ where: { id } })`,
        `}`,
        ``,
      ].join("\n"),
    )
  })

  it.each([
    ["Prisma", [prismaEffectsPlugin, drizzleEffectsPlugin]],
    ["Drizzle", [drizzleEffectsPlugin, prismaEffectsPlugin]],
  ])("gives each call to its own ORM at high, with %s's plugin asked first", async (_, effects) => {
    const result = await scanWith(workspace.root, { languages: [langTypescriptPlugin], effects })

    expect(
      symbolNamed(result, "moveUser").effects.map((e) => [e.target, e.plugin, e.confidence]),
    ).toEqual([
      ["prisma.user.findUnique", "effects-prisma", "high"],
      ["db.insert", "effects-drizzle", "high"],
      ["prisma.user.update", "effects-prisma", "high"],
      ["prisma.user.delete", "effects-prisma", "high"],
    ])
  })
})

describe("scan — a service that reaches Prisma, Drizzle and TypeORM", () => {
  beforeEach(async () => {
    await workspace.writeSource(
      "src/sync.service.ts",
      [
        `import { PrismaClient } from "@prisma/client"`,
        `import { drizzle } from "drizzle-orm/node-postgres"`,
        `import { integer, pgTable } from "drizzle-orm/pg-core"`,
        `import { DataSource } from "typeorm"`,
        ``,
        `const audit = pgTable("audit", { id: integer("id") })`,
        `const prisma = new PrismaClient()`,
        `const db = drizzle(process.env.DATABASE_URL ?? "")`,
        `const source = new DataSource({ type: "postgres" })`,
        ``,
        `export class SyncService {`,
        `  private usersRepository = source.getRepository("User")`,
        `  private dbRepository = source.getRepository("Audit")`,
        `  private mongoManager = source.mongoManager`,
        ``,
        `  async sync(id: number) {`,
        `    await prisma.manager.update({ where: { id }, data: { synced: true } })`,
        `    await db.insert(audit).values({ id })`,
        `    await this.usersRepository.update(id, { active: true })`,
        `    await this.dbRepository.delete(id)`,
        `    await this.mongoManager.delete("User", id)`,
        `  }`,
        `}`,
        ``,
      ].join("\n"),
    )
  })

  const prisma = prismaEffectsPlugin
  const drizzle = drizzleEffectsPlugin
  const typeorm = typeormEffectsPlugin

  it.each([
    ["Prisma, Drizzle, TypeORM", [prisma, drizzle, typeorm]],
    ["Prisma, TypeORM, Drizzle", [prisma, typeorm, drizzle]],
    ["Drizzle, Prisma, TypeORM", [drizzle, prisma, typeorm]],
    ["Drizzle, TypeORM, Prisma", [drizzle, typeorm, prisma]],
    ["TypeORM, Prisma, Drizzle", [typeorm, prisma, drizzle]],
    ["TypeORM, Drizzle, Prisma", [typeorm, drizzle, prisma]],
  ])("gives each call to its own ORM at high, with the plugins asked as %s", async (_, effects) => {
    const result = await scanWith(workspace.root, { languages: [langTypescriptPlugin], effects })

    expect(
      symbolNamed(result, "SyncService.sync").effects.map((e) => [
        e.target,
        e.plugin,
        e.confidence,
      ]),
    ).toEqual([
      ["prisma.manager.update", "effects-prisma", "high"],
      ["db.insert", "effects-drizzle", "high"],
      ["this.usersRepository.update", "effects-typeorm", "high"],
      ["this.dbRepository.delete", "effects-typeorm", "high"],
      ["this.mongoManager.delete", "effects-typeorm", "high"],
    ])
  })
})

describe("scan — a file that copies rows from Drizzle into Kysely", () => {
  beforeEach(async () => {
    await workspace.writeSource(
      "src/copy.ts",
      [
        `import { drizzle } from "drizzle-orm/node-postgres"`,
        `import { integer, pgTable } from "drizzle-orm/pg-core"`,
        `import { Kysely } from "kysely"`,
        ``,
        `const users = pgTable("users", { id: integer("id") })`,
        `const orm = drizzle(process.env.DATABASE_URL ?? "")`,
        `const db = new Kysely<Database>({ dialect })`,
        ``,
        `export async function copyUsers() {`,
        `  await orm.transaction(async (tx) => {`,
        `    const rows = await tx.select().from(users)`,
        `    await db.transaction().execute(async (trx) => {`,
        `      await trx.insertInto("users").values(rows).execute()`,
        `    })`,
        `  })`,
        `}`,
        ``,
      ].join("\n"),
    )
  })

  it.each([
    ["Drizzle", [drizzleEffectsPlugin, kyselyEffectsPlugin]],
    ["Kysely", [kyselyEffectsPlugin, drizzleEffectsPlugin]],
  ])(
    "gives each transaction to its own library, with %s's plugin asked first",
    async (_, effects) => {
      const result = await scanWith(workspace.root, { languages: [langTypescriptPlugin], effects })

      expect(
        symbolNamed(result, "copyUsers").effects.map((e) => [
          e.id,
          e.target,
          e.plugin,
          e.confidence,
        ]),
      ).toEqual([
        ["db.transaction", "orm.transaction", "effects-drizzle", "high"],
        ["db.read", "tx.select", "effects-drizzle", "high"],
        ["db.transaction", "db.transaction", "effects-kysely", "high"],
        ["db.write", "trx.insertInto", "effects-kysely", "high"],
      ])
    },
  )
})
