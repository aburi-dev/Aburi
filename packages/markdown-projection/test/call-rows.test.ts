import { call, changed, component, makeSymbol, sectionOf, zeroFp } from "@aburi/test-support"
import type { SymbolChange } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { projectComponent } from "../src"
import { namedSymbol, none, projectChanges } from "./fixtures"

const CALLS = [
  call({ target: "save", line: 7 }),
  call({ target: "log", line: 3 }),
  call({ target: "log", line: 9 }),
]

function handle() {
  return makeSymbol({
    id: "ts:src/a.ts#handle",
    name: "handle",
    calls: CALLS,
    fingerprint: zeroFp(),
  })
}

describe("the calls of a changed Symbol's delta", () => {
  const report = projectChanges([
    changed(namedSymbol("Foo"), {
      apiChanged: false,
      logicChanged: true,
      syntaxChanged: true,
      calls: { ...none(), added: CALLS, removed: [call({ target: "find", line: 4 })] },
    }),
  ])

  it("lists each bucket on one row, each target once in the order of its first call, with a count past one", () => {
    expect(report).toContain("- calls added: `log` ×2, `save`\n- calls removed: `find`\n")
  })

  it("gives no line, and explains the syntax flag", () => {
    expect(report).not.toMatch(/calls (?:added|removed).*\(L\d/)
    expect(report).not.toContain("syntax fingerprint changed")
  })

  it("keeps a row per modified call, with its line and what it resolves to", () => {
    const md = projectChanges([
      changed(namedSymbol("Foo"), {
        apiChanged: true,
        calls: { ...none(), modified: [call({ target: "useInvoices", line: 15, resolved: null })] },
      }),
    ])
    expect(md).toContain("- calls modified:\n  - `useInvoices` (L15) resolved: none\n")
  })
})

describe("the Calls line of an entry with one side", () => {
  it.each<[string, SymbolChange, string]>([
    ["an Added", { status: "added", symbol: handle() }, "## ➕ Added"],
    ["a Removed", { status: "removed", symbol: handle() }, "## ➖ Removed"],
    [
      "an Unknown",
      { status: "unknown", symbol: handle(), absentFrom: "head", reason: "parse-failed" },
      "## ❔ Unknown",
    ],
  ])("writes %s entry's calls on one line, each target once", (_, change, heading) => {
    const section = sectionOf(projectChanges([change]), heading)
    expect(section).toContain("**Calls**: `log` ×2, `save`")
    expect(section.filter((row) => row.startsWith("- `"))).toEqual([])
  })

  it("leaves the component page's calls a row per target, with its lines", () => {
    const md = projectComponent({
      component: component({ id: "core", name: "core" }),
      symbols: [handle()],
      dependencies: [],
    })
    expect(md).toContain("**Calls**:\n- `log` (L3, L9)\n- `save` (L7)\n")
  })
})
