import { resolve } from "node:path"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { DEFAULT_OUTPUT_DIRNAME, EXIT, IR_JSON_FILENAME, readIR, runScan } from "../../src"
import { writeConfig, writeFileAt, writePackageJson } from "../workspace"

const workspace = useScratchWorkspace("plugin-listed-twice")

describe("aburi scan — a plugin listed under two spellings", () => {
  it("runs it once and names it once in the Document", async () => {
    await writePackageJson(workspace.root, {
      name: "demo",
      version: "1.0.0",
      dependencies: { "@prisma/client": "*" },
    })
    await writeConfig(workspace.root, {
      languages: ["lang-typescript", "@aburi/lang-typescript"],
      effects: ["@aburi/effects-prisma", "effects-prisma"],
    })
    await writeFileAt(
      workspace.root,
      "src/users.ts",
      [
        'import { PrismaClient } from "@prisma/client"',
        "const prisma = new PrismaClient()",
        "export async function rawCount() {",
        '  return prisma.$queryRawUnsafe("select count(*) from users")',
        "}",
        "",
      ].join("\n"),
    )

    const report = await runScan({ cwd: workspace.root, format: "json" })
    const ir = await readIR(resolve(workspace.root, DEFAULT_OUTPUT_DIRNAME, IR_JSON_FILENAME))

    expect(report.exitCode).toBe(EXIT.SUCCESS)
    expect(ir.generator.plugins.map((plugin) => plugin.name)).toEqual([
      "effects-prisma",
      "lang-typescript",
    ])
    expect(ir.stats.declinedCalls?.map((call) => [call.plugin, call.target])).toEqual([
      ["effects-prisma", "prisma.$queryRawUnsafe"],
    ])
  })
})
