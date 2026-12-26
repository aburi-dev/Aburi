import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { drizzleEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("drizzle-query-clauses")

const clausesOf = async (statement: string) => {
  await workspace.writeSource(
    "src/users.ts",
    [
      'import { and, eq, sql } from "drizzle-orm"',
      'import { db } from "./db"',
      'import { orders, users } from "./schema"',
      "",
      "export async function run(id: string, tenant: string) {",
      `  return ${statement}`,
      "}",
      "",
    ].join("\n"),
  )
  const { ir } = await scanWith(workspace.root, {
    languages: [langTypescriptPlugin],
    effects: [drizzleEffectsPlugin],
  })
  return ir.symbols.flatMap(({ effects }) => effects.map((each) => [each.id, each.clauses]))
}

describe("scan — what a Drizzle statement asks for", () => {
  it.each<[string, string, string, string[] | undefined]>([
    ["a delete of every row", "db.delete(users)", "db.write", undefined],
    [
      "a delete with a condition",
      "db.delete(users).where(eq(users.id, id))",
      "db.write",
      ["where"],
    ],
    [
      "an update's condition and what it returns, but not what it sets",
      "db.update(users).set({ id }).where(eq(users.id, id)).returning()",
      "db.write",
      ["returning", "where"],
    ],
    [
      "the columns a select reads, and each clause as often as it is chained",
      "db.select({ id: users.id, hash: users.hash }).from(users).leftJoin(orders, on).leftJoin(posts, on2).limit(1)",
      "db.read",
      ["hash", "id", "leftJoin", "leftJoin", "limit"],
    ],
    ["a select of every column", "db.select().from(users)", "db.read", undefined],
    ["columns the source does not spell", "db.select(columns).from(users)", "db.read", ["*"]],
    [
      "the columns past those that tell rows apart",
      "db.selectDistinctOn([users.org], { id: users.id }).from(users)",
      "db.read",
      ["id"],
    ],
    [
      "a relational query's options, a column taken away among them",
      "db.query.users.findMany({ columns: { hash: false }, with: { posts: true, tags: false }, where: { tenant } })",
      "db.read",
      ["columns.!hash", "where.tenant", "with.posts"],
    ],
    [
      "a relational query of no column of its own",
      "db.query.users.findMany({ columns: {}, with: { posts: true } })",
      "db.read",
      ["columns", "with.posts"],
    ],
    [
      "each condition of a relational query, one the source does not spell among them",
      "db.query.users.findMany({ where: { AND: [scopeOf(tenant), { id }, { id: tenant }] } })",
      "db.read",
      ["where.AND.*", "where.AND.id", "where.AND.id"],
    ],
    [
      "a raw statement's built condition",
      `db.execute(sql\`delete from users \${scopeOf(tenant)}\`)`,
      "db.write",
      ["*", "delete"],
    ],
  ])("reads %s", async (_label, statement, effectId, clauses) => {
    expect(await clausesOf(statement)).toEqual([[effectId, clauses]])
  })
})
