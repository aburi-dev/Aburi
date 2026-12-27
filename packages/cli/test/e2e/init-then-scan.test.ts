import { readFile } from "node:fs/promises"
import { irSchemaViolations, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { EXIT, runInit, runScan } from "../../src"
import { runCliIn } from "../run-cli"
import { installBundled, writeFileAt, writePackageJson } from "../workspace"
import { useFixtureCheckout } from "./project"

const fixture = useFixtureCheckout()
const output = useScratchWorkspace("init-scan")
const polyglot = useScratchWorkspace("init-scan-polyglot")

describe("e2e: `aburi init` output is loadable by `aburi scan`", () => {
  it("scans the fixture using only the config init produced", async () => {
    const init = await runInit({ cwd: fixture.root })
    expect(init.exitCode).toBe(0)
    expect(init.unmappedLanguages).toEqual([])

    const report = await runScan({ cwd: fixture.root, outputDir: output.root, format: "json" })

    expect(report.keptSymbols).toBeGreaterThan(0)
    expect(report.skipped).toEqual([])
    expect(report.parseErrorCount).toBe(0)

    expect(report.irPath).not.toBeNull()
    const written: unknown = JSON.parse(await readFile(report.irPath as string, "utf8"))
    expect(irSchemaViolations(written)).toEqual([])
  })

  it("draws no warning about the frameworks init recorded for a project in another language", async () => {
    await writePackageJson(polyglot.root, {
      name: "shop",
      private: true,
      dependencies: { react: "^19.0.0" },
    })
    await polyglot.writeSource("src/app.tsx", "export const App = () => <main />\n")
    await writeFileAt(
      polyglot.root,
      "services/api/pyproject.toml",
      '[project]\nname = "api"\ndependencies = ["fastapi"]\n',
    )
    await polyglot.writeSource("services/api/main.py", "def main():\n    return 1\n")

    await installBundled(polyglot.root, "lang-python")

    const init = await runInit({ cwd: polyglot.root })
    expect(init.detectedFrameworks).toEqual(["fastapi", "react"])

    const { code, stderr } = await runCliIn(polyglot.root, ["scan", "--no-timestamp"])
    expect(code, stderr).toBe(EXIT.SUCCESS)
    expect(stderr).not.toContain("in frameworks")
  })
})
