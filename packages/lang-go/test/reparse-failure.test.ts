import { expect, it, vi } from "vitest"
import { go, parseSource } from "./fixtures/go"

vi.mock("@aburi/tree-sitter-support", async (importActual) => ({
  ...(await importActual<typeof import("@aburi/tree-sitter-support")>()),
  reparsePatched: () => {
    throw new Error("out of memory")
  },
}))

it("keeps the first parse of a file whose reparse throws, and names the failure beside its errors", async () => {
  const { tree, errors } = await parseSource(go("func f() *int { return new(1) }"))

  expect(tree).not.toBeNull()
  expect(errors[0]).toEqual({
    message: "reparse failed, keeping the parse without it: out of memory",
    line: 1,
    column: 1,
    recoverable: true,
  })
  expect(errors.length).toBeGreaterThan(1)
})
