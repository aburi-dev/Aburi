import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { nodeEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("node-effects-diff")

const boot = (statement: string) =>
  [
    'import { exec } from "node:child_process"',
    'import { openSync } from "node:fs"',
    "export function boot() {",
    `  ${statement}`,
    "}",
  ].join("\n")

describe("scan + diff — an effect of the platform", () => {
  it.each([
    [
      "a variable read under another name",
      "use(process.env.DATABASE_URL)",
      "use(process.env.DB_URL)",
      [{ id: "env.read", target: "process.env.DB_URL" }],
      [{ id: "env.read", target: "process.env.DATABASE_URL" }],
    ],
    [
      "a command now run",
      'use("ls")',
      'use(exec("ls"))',
      [{ id: "process.spawn", target: "exec" }],
      [],
    ],
    [
      "a variable now written",
      "use(process.env.DEBUG)",
      'process.env.DEBUG = "1"',
      [{ id: "env.write", target: "process.env.DEBUG" }],
      [{ id: "env.read", target: "process.env.DEBUG" }],
    ],
    [
      "a file now opened to be written",
      'use(openSync("a", "r"))',
      'use(openSync("a", "w"))',
      [{ id: "fs.write", target: "openSync" }],
      [{ id: "fs.read", target: "openSync" }],
    ],
    ["an exit taken out", "use(process.exit(1))", "use()", [], [{ id: "process.exit" }]],
  ])("reports %s as a logic change", async (_label, before, after, added, removed) => {
    const { diff } = await diffOfEditWith(
      workspace,
      { languages: [langTypescriptPlugin], effects: [nodeEffectsPlugin] },
      "src/boot.ts",
      boot(before),
      boot(after),
    )
    expect(diff.symbols).toMatchObject([
      {
        status: "changed",
        after: { id: "ts:src/boot.ts#boot" },
        delta: { logicChanged: true, effects: { added, removed, modified: [] } },
      },
    ])
  })

  it("does not pair two functions for reading the clock", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      { languages: [langTypescriptPlugin], effects: [nodeEffectsPlugin] },
      "src/rows.ts",
      "export function stampRow(row) {\n  row.at = new Date()\n}",
      "export function openInvoices(queue, customer) {\n  queue.push({ customer, since: new Date() })\n}",
    )
    expect(diff.symbols.map(({ status }) => status).sort()).toEqual(["added", "removed"])
  })
})
