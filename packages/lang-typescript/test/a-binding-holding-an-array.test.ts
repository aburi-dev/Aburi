import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { walksOf } from "./fixtures/ctx"
import { changedSymbols, diffOfEdit } from "./fixtures/scan"

const workspace = useScratchWorkspace("a-binding-holding-an-array")

const GUARDS = (guard: string) =>
  [
    "export const middleware = [",
    "  requireUser,",
    "  rateLimit({ max: 5 }),",
    "  async ({ request }, next) => {",
    "    const user = await getUser(request)",
    guard,
    "    return next()",
    "  },",
    "]",
    "",
  ].join("\n")

/** The targets and rule types the walk of `name` in `source` gives. */
async function walkOf(source: string, name: string) {
  const walk = (await walksOf(source)).get(`ts:src/a.ts#${name}`)
  return {
    calls: walk?.calls.map((call) => call.target),
    rules: walk?.rules.map((rule) => `${rule.type}@${rule.line}`),
  }
}

describe("a binding an array literal initialises", () => {
  it("walks the array and each function written as one of its elements", async () => {
    expect(await walkOf(GUARDS("    if (!user) throw redirect('/login')"), "middleware")).toEqual({
      calls: ["rateLimit", "getUser", "redirect", "next"],
      rules: ["guard@6", "throw@6"],
    })
  })

  it.each([
    ["written plainly", "export const plain = [a(), () => b()]"],
    ["behind `as const`", "export const plain = [a(), () => b()] as const"],
    ["behind `satisfies`", "export const plain = [a(), () => b()] satisfies unknown[]"],
    ["in parentheses", "export const plain = ([a(), () => b()])"],
    ["a function in parentheses", "export const plain = [a(), (() => b())]"],
    ["with `let`", "export let plain = [a(), () => b()]"],
  ])("reads one %s", async (_, source) => {
    expect((await walkOf(source, "plain")).calls).toEqual(["a", "b"])
  })

  it("leaves an array of data alone to the value it declares", async () => {
    expect(await walkOf('export const ROLES = ["admin", "user"]', "ROLES")).toEqual({
      calls: [],
      rules: ["value@1"],
    })
  })

  it("walks a function an object element holds with the array", async () => {
    const source = 'export const routes = [{ path: "/", loader: () => load() }]'
    expect((await walkOf(source, "routes")).calls).toEqual(["load"])
  })

  it("reads removing a guard from a function it holds as a logic change of the binding", async () => {
    const diff = await diffOfEdit(
      workspace,
      "src/a.ts",
      GUARDS("    if (!user) throw redirect('/login')"),
      GUARDS("    audit(user)"),
    )
    expect(changedSymbols(diff).map(({ name, logicChanged }) => [name, logicChanged])).toEqual([
      ["middleware", true],
    ])
  })
})
