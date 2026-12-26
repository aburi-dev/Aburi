import { describe, expect, it } from "vitest"
import { walkOf } from "./fixtures/ctx"

/** Each rule a walk states with what its condition was given. */
async function givenIn(source: string, name = "f"): Promise<[string, readonly string[]][]> {
  const { rules } = await walkOf(source, `ts:src/a.ts#${name}`)
  return rules.flatMap((r) => (r.given === undefined ? [] : [[r.condition ?? "", r.given]]))
}

const inBody = (...body: string[]) =>
  `export async function f(req: any, user: any, items: any) {\n${body.join("\n")}\n}`

const TWELVE = Array.from({ length: 12 }, (_, at) => `v${at}`)

describe("what the names in a condition were given", () => {
  it.each<[string, string[], [string, string[]][]]>([
    [
      "a constant, and not a parameter",
      ["const canEdit = user.isOwner || user.role === 'admin'", "if (!canEdit) return 1"],
      [["!canEdit", ['canEdit = user.isOwner || user.role === "admin"']]],
    ],
    [
      "the constants a constant is made of, and no further",
      ["const a = user.a", "const b = a + 1", "const c = b * 2", "if (c > 0) go()"],
      [["c > 0", ["c = b * 2", "b = a + 1"]]],
    ],
    [
      "the one name read out of a pattern, its siblings left out",
      [
        "const { userId, orgId: org = 'none' } = await auth(req)",
        "if (!userId) return 1",
        "if (org) go()",
      ],
      [
        ["!userId", ["{ userId } = await auth(req)"]],
        ["org", ['{ orgId: org = "none" } = await auth(req)']],
      ],
    ],
    [
      "an element of a list pattern, at its place",
      ["const [, error] = await attempt(req)", "if (error) throw error"],
      [["error", ["[, error] = await attempt(req)"]]],
    ],
    [
      "a concise function, and no function with statements of its own",
      [
        "const isOpen = (x: any) => x.open",
        "const isShut = (x: any) => { return !x.open }",
        "if (isOpen(req)) go()",
        "if (isShut(req)) go()",
      ],
      [["isOpen(req)", ["isOpen = (x: any) => x.open"]]],
    ],
    [
      "each condition a loop, a `switch` or a `while` reads",
      [
        "const limit = items.length - 1",
        "for (let i = 0; i < limit; i++) go()",
        "while (limit) go()",
        "do { go() } while (limit)",
        "switch (limit) { default: go() }",
      ],
      [
        ["let i = 0; i < limit; i++", ["limit = items.length - 1"]],
        ["limit", ["limit = items.length - 1"]],
        ["limit", ["limit = items.length - 1"]],
        ["limit", ["limit = items.length - 1"]],
      ],
    ],
    [
      "a name an inner block declares again, by the nearer declaration",
      ["const ok = req.a", "{", "const ok = req.b", "if (ok) go()", "}"],
      [["ok", ["ok = req.b"]]],
    ],
    [
      "a constant around the callback the condition is in",
      ["const limit = req.limit * 2", "items.forEach((x: any) => { if (x > limit) go() })"],
      [["x > limit", ["limit = req.limit * 2"]]],
    ],
    [
      "at most eight names",
      [...TWELVE.map((name) => `const ${name} = req.${name}`), `if (${TWELVE.join(" || ")}) go()`],
      [[TWELVE.join(" || "), TWELVE.slice(0, 8).map((name) => `${name} = req.${name}`)]],
    ],
  ])("reads %s", async (_label, body, expected) => {
    expect(await givenIn(inBody(...body))).toEqual(expected)
  })

  it.each([
    ["a parameter", inBody("if (user) go()")],
    ["a `let`, which may hold another value by then", inBody("let ok = user.a", "if (ok) go()")],
    ["a constant of the module", `const LIMIT = 5\n${inBody("if (items > LIMIT) go()")}`],
    ["a property that shares a constant's name", inBody("const a = req.b", "if (user.a) go()")],
    ["the element a `for…of` binds", inBody("const all = items.all", "for (const x of all) go()")],
    ["a `case` label", inBody("const a = req.a", "switch (user) { case a: go() }")],
  ])("leaves out %s", async (_label, source) => {
    expect(await givenIn(source)).toEqual([])
  })

  it("reads a method's constants on the method", async () => {
    const source =
      "export class C {\n  m(x: any) {\n    const ok = x.ok\n    if (!ok) return 1\n  }\n}"

    expect(await givenIn(source, "C.m")).toEqual([["!ok", ["ok = x.ok"]]])
  })
})
