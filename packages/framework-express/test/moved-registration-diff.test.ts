import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfMoveWith } from "@aburi/test-harness"
import { httpRoute, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { expressFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("moved-registration")

const LINEUP = { languages: [langTypescriptPlugin], frameworks: [expressFrameworkPlugin] }

const registering = (path: string, appModule: string) =>
  [
    'import type { Request, Response } from "express"',
    `import { app } from "${appModule}"`,
    `app.get("${path}", (_req: Request, res: Response) => {`,
    "  res.json(listOrders())",
    "})",
    "",
  ].join("\n")

describe("diff — a file of registrations that moved", () => {
  it.each([
    ["moves alone where it imports the app by a path the scan cannot follow", "~/app", "moved"],
    ["moves alone where it registers on the app as before", "../app", "moved"],
  ])("%s", async (_, appModule, status) => {
    await workspace.writeSource(
      "src/app.ts",
      'import express from "express"\nexport const app = express()\n',
    )
    const to = "src/routes/orders.ts"
    const { base, diff } = await diffOfMoveWith(
      workspace,
      LINEUP,
      "src/orders.ts",
      to,
      registering("/orders", "./app"),
      { [to]: registering("/orders", appModule) },
    )

    const served = base.ir.symbols.flatMap(({ routes }) => routes ?? [])
    expect(served).toEqual([httpRoute("GET", "/orders")])
    expect(diff.symbols.map((change) => change.status)).toEqual([status])
  })
})
