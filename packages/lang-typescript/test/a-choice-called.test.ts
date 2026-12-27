import type { CalleeReading } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { walkOf } from "./fixtures/ctx"

const inF = (...body: string[]) =>
  ["export async function f(trx?: Trx, given) {", ...body, "}"].join("\n")

async function choicesOf(source: string, target: string): Promise<readonly CalleeReading[]> {
  const [call, ...others] = (await walkOf(source, "ts:src/a.ts#f")).calls.filter(
    (each) => each.target === target,
  )
  if (call === undefined || others.length > 0) throw new Error(`no one call of ${target}`)
  return call.choices ?? []
}

const TRX = { calleeType: "Trx", localHead: true }

describe("a call made on a choice says what it is on each side", () => {
  it.each<[string, string, string, readonly object[]]>([
    ["`??`", '(trx ?? db)("users")', "<computed>", [{ target: "trx", ...TRX }, { target: "db" }]],
    ["`||`", '(trx || db)("users")', "<computed>", [{ target: "trx", ...TRX }, { target: "db" }]],
    [
      "`? :`",
      '(given ? trx : db)("users")',
      "<computed>",
      [{ target: "trx", ...TRX }, { target: "db" }],
    ],
    ["the value of `&&`", '(given && db)("users")', "<computed>", [{ target: "db" }]],
    [
      "one written in another, a `!` and a cast",
      '((trx! ?? given) || (db as Db))("users")',
      "<computed>",
      [{ target: "trx", ...TRX }, { target: "given", localHead: true }, { target: "db" }],
    ],
    [
      "a member of one",
      "(trx ?? new Client()).select()",
      "<computed>.select",
      [
        { target: "trx.select", receiverType: "Trx" },
        { target: "<computed>.select", receiverType: "Client", dynamicReceiver: true },
      ],
    ],
    [
      "a member further down",
      "(trx ?? connect(1)).schema.drop()",
      "<computed>.schema.drop",
      [
        { target: "trx.schema.drop", receiverRootType: "Trx" },
        { target: "connect.schema.drop", receiverRootCall: { target: "connect" } },
      ],
    ],
    [
      "one a `const` holds",
      "const own = trx ?? db\nown.select()",
      "own.select",
      [{ target: "trx.select", receiverType: "Trx" }, { target: "db.select" }],
    ],
    [
      "what is waited for",
      "(trx ?? (await connect())).select()",
      "<computed>.select",
      [
        { target: "trx.select", receiverType: "Trx" },
        { target: "<computed>.select", receiverAwaitedCall: { target: "connect" } },
      ],
    ],
  ])("of %s", async (_label, statement, target, sides) => {
    const choices = await choicesOf(
      inF(`await ${statement}`.replace("await const", "const")),
      target,
    )
    expect(choices).toMatchObject(sides)
    expect(choices).toHaveLength(sides.length)
  })

  it("on the first few of a long one, and once where two `const`s hold each other", async () => {
    const long = Array.from({ length: 50 }, (_, index) => `s${index}`).join(" ?? ")
    expect(
      (await choicesOf(inF(`(${long}).run()`), "<computed>.run")).map((on) => on.target),
    ).toEqual(Array.from({ length: 8 }, (_, index) => `s${index}.run`))
    const around = inF("const a = b ?? c", "const b = a ?? d", "a.run()")
    expect((await choicesOf(around, "a.run")).map((on) => on.target)).toEqual(["d.run", "c.run"])
  })

  it.each([
    ["a comparison", "(trx < db).valueOf()", "<computed>.valueOf"],
    ["a sum", "(given + db).trim()", "<computed>.trim"],
    ["a name with a type of its own", "const own: Db = trx ?? db\nown.select()", "own.select"],
    ["a variable assigned again", "let own = trx ?? db\nown.select()", "own.select"],
    ["what a call on a choice gives", "(trx ?? db).select().from()", "<computed>.select.from"],
    ["a construction", "new (given ?? Client)()", "<computed>"],
    ["an argument that is a choice", "run(trx ?? db)", "run"],
  ])("and none of %s", async (_label, statement, target) => {
    expect(await choicesOf(inF(statement), target)).toEqual([])
  })

  it.each<[string, readonly string[], object]>([
    [
      "the first side something says what it is of",
      ['const users = (given ?? trx ?? db)("users")', "users.first()"],
      { target: "trx", calleeType: "Trx" },
    ],
    [
      "a side the module binds, where nothing says",
      ['const users = (given ?? db)("users")', "users.first()"],
      { target: "db" },
    ],
  ])("and a value made on one, as made on %s", async (_label, body, receiverCall) => {
    const { calls } = await walkOf(inF(...body), "ts:src/a.ts#f")
    expect(calls.find(({ target }) => target === "users.first")).toMatchObject({ receiverCall })
  })

  it("keeps the target of a call written in place of a receiver", async () => {
    const { calls } = await walkOf(inF('(trx ?? db)("users").first()'), "ts:src/a.ts#f")
    expect(calls.find(({ target }) => target === "<computed>.first")).toMatchObject({
      receiverCall: { target: "<computed>", calleeType: "Trx" },
    })
  })
})
