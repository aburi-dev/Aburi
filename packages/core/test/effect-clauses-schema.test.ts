import { effect, irSchemaViolations, makeIR, makeSymbol, zeroFp } from "@aburi/test-support"
import type { Effect } from "@aburi/types"
import { describe, expect, it } from "vitest"

const violationsOf = (written: Effect) =>
  irSchemaViolations(
    makeIR({
      symbols: [
        makeSymbol({
          id: "ts:src/a.ts#a",
          name: "a",
          fingerprint: zeroFp(),
          effects: [written],
        }),
      ],
    }),
  )

const write = { id: "db.write", target: "prisma.order.delete", plugin: "effects-prisma" }

describe("the IR schema's clauses", () => {
  it("are accepted on a local effect, a name repeated included", () => {
    expect(violationsOf(effect({ ...write, clauses: ["where", "where", "where.*"] }))).toEqual([])
  })

  it.each<[string, Effect]>([
    ["an empty list", effect({ ...write, clauses: [] })],
    ["an empty name", effect({ ...write, clauses: [""] })],
    [
      "a propagated effect that carries them",
      effect({ ...write, propagated: true, derivedFrom: ["ts:src/b.ts#b"], clauses: ["where"] }),
    ],
  ])("are refused for %s", (_label, written) => {
    expect(violationsOf(written)).not.toEqual([])
  })
})
