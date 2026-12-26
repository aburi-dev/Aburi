import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith, scanWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { prismaEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("prisma-query-clauses")

const orders = (call: string): string =>
  [
    'import { Prisma, PrismaClient } from "@prisma/client"',
    "const prisma = new PrismaClient()",
    "",
    "export async function orders(id: string, userId: string, text: string) {",
    `  return ${call}`,
    "}",
    "",
  ].join("\n")

const diffOf = async (before: string, after: string) => {
  const { diff } = await diffOfEditWith(
    workspace,
    { languages: [langTypescriptPlugin], effects: [prismaEffectsPlugin] },
    "src/orders.ts",
    orders(before),
    orders(after),
  )
  return diff
}

describe("scan + diff — what a Prisma call asks for", () => {
  it.each<[string, before: string, after: string, was: string[], now: string[] | undefined]>([
    [
      "a delete that loses its tenant condition",
      "prisma.order.deleteMany({ where: { id, userId } })",
      "prisma.order.deleteMany({ where: { id } })",
      ["where.id", "where.userId"],
      ["where.id"],
    ],
    [
      "an update that loses every condition",
      "prisma.order.updateMany({ where: { id }, data: { open: false } })",
      "prisma.order.updateMany({ data: { open: false } })",
      ["data.open", "where.id"],
      ["data.open"],
    ],
    [
      "a delete left with an empty condition",
      "prisma.order.deleteMany({ where: { id } })",
      "prisma.order.deleteMany({ where: {} })",
      ["where.id"],
      undefined,
    ],
    [
      "a read that selects a secret",
      "prisma.user.findMany({ select: { id: true, hash: false } })",
      "prisma.user.findMany({ select: { id: true, hash: true } })",
      ["select.id"],
      ["select.hash", "select.id"],
    ],
    [
      "a read that no longer omits one",
      "prisma.user.findMany({ omit: { hash: true } })",
      "prisma.user.findMany({ omit: { hash: false } })",
      ["omit.hash"],
      ["omit.!hash"],
    ],
    [
      "a read of a column the client omits",
      "prisma.user.findMany({ where: { id } })",
      "prisma.user.findMany({ where: { id }, omit: { hash: false } })",
      ["where.id"],
      ["omit.!hash", "where.id"],
    ],
    [
      "a delete that loses one of two spread conditions",
      "prisma.order.deleteMany({ where: { ...scopeOf(userId), ...filterOf(id) } })",
      "prisma.order.deleteMany({ where: { ...filterOf(id) } })",
      ["where.*", "where.*"],
      ["where.*"],
    ],
    [
      "a delete that loses one of two built conditions",
      "prisma.order.deleteMany({ where: { AND: [scopeOf(userId), filterOf(id)] } })",
      "prisma.order.deleteMany({ where: { AND: [filterOf(id)] } })",
      ["where.AND.*", "where.AND.*"],
      ["where.AND.*"],
    ],
    [
      "a raw delete that loses a built condition",
      `prisma.$executeRaw\`DELETE FROM orders \${scopeOf(userId)}\``,
      "prisma.$executeRaw`DELETE FROM orders`",
      ["*", "delete"],
      ["delete"],
    ],
    [
      "a condition the source no longer spells",
      "prisma.order.findMany({ where: { id, userId } })",
      "prisma.order.findMany(filterFor(id))",
      ["where.id", "where.userId"],
      ["*"],
    ],
  ])("reports %s as a change of its effect", async (_label, before, after, was, now) => {
    const { symbols } = await diffOf(before, after)
    expect(symbols).toMatchObject([
      { status: "changed", delta: { logicChanged: true, effects: { added: [], removed: [] } } },
    ])
    const [change] = symbols
    if (change === undefined || !("delta" in change)) throw new Error("no changed Symbol")
    const clausesOf = (effects: readonly unknown[] = []) =>
      effects.map((each) => (each as { clauses?: string[] }).clauses)
    expect(clausesOf(change.delta.effects?.modifiedFrom)).toEqual([was])
    expect(clausesOf(change.delta.effects?.modified)).toEqual([now])
  })

  it("reports a read that turns into a raw delete as another effect", async () => {
    const { symbols } = await diffOf(
      "prisma.order.findMany({ where: { id } })",
      "prisma.$executeRaw(Prisma.sql`DELETE FROM orders`)",
    )
    expect(symbols).toMatchObject([
      {
        delta: {
          logicChanged: true,
          effects: {
            added: [{ id: "db.write", target: "prisma.$executeRaw", clauses: ["delete"] }],
            removed: [{ id: "db.read", target: "prisma.order.findMany" }],
          },
        },
      },
    ])
  })

  it("names a raw query whose text it cannot read beside the effect that went", async () => {
    const { declinedCalls } = await diffOf(
      "prisma.order.findMany({ where: { id } })",
      "prisma.$queryRawUnsafe(text)",
    )
    expect(declinedCalls).toMatchObject({
      added: [{ call: { target: "prisma.$queryRawUnsafe", line: 5 } }],
      removed: [],
    })
  })

  it("reports no effect change for another value under the same keys", async () => {
    const { symbols } = await diffOf(
      'prisma.order.findMany({ where: { id, userId: "a" }, take: 10 })',
      "prisma.order.findMany({ take: 20, where: { userId, id } })",
    )
    expect(symbols).toMatchObject([
      { delta: { logicChanged: false, effects: { added: [], removed: [], modified: [] } } },
    ])
  })

  it.each([
    [
      "an option's value",
      'prisma.user.update({ where: { token: "s3cret" }, data: { hash: "s3cret" } })',
      ["data.hash", "where.token"],
    ],
    [
      "a statement's",
      "prisma.$executeRawUnsafe(\"UPDATE users SET hash = 's3cret' WHERE id = 1\")",
      ["update", "where"],
    ],
  ])("holds nothing of %s", async (_label, call, clauses) => {
    await workspace.writeSource("src/orders.ts", orders(call))
    const { ir } = await scanWith(workspace.root, {
      languages: [langTypescriptPlugin],
      effects: [prismaEffectsPlugin],
    })
    expect(ir.symbols.flatMap(({ effects }) => effects)).toMatchObject([{ clauses }])
    expect(JSON.stringify(ir)).not.toContain("s3cret")
  })
})
