import { readFile } from "node:fs/promises"
import { expressFrameworkPlugin } from "@aburi/framework-express"
import { fastifyFrameworkPlugin } from "@aburi/framework-fastify"
import { honoFrameworkPlugin } from "@aburi/framework-hono"
import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWithoutWarnings } from "@aburi/test-harness"
import { classifiedIn, useScratchWorkspace } from "@aburi/test-support"
import type { FrameworkPlugin } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { runInit } from "../../src"

const workspace = useScratchWorkspace("two-router-package")

const FRAMEWORK_PLUGINS: ReadonlyMap<string, FrameworkPlugin> = new Map([
  ["framework-express", expressFrameworkPlugin],
  ["framework-fastify", fastifyFrameworkPlugin],
  ["framework-hono", honoFrameworkPlugin],
])

const HONO_FILE = [
  `import { Hono } from "hono"`,
  `import { logger } from "hono/logger"`,
  `const app = new Hono()`,
  `app.use("*", logger())`,
  `app.get("/h", (c) => c.text("h"))`,
  `export default app`,
  ``,
].join("\n")

const EXPRESS_FILE = [
  `import express from "express"`,
  `const eapp = express()`,
  `eapp.use(express.json())`,
  `eapp.get("/e", (req, res) => res.end())`,
  `eapp.listen(3000)`,
  ``,
].join("\n")

/** The frameworks `aburi init` writes for a package depending on `dependencies`, as plugins. */
async function initLineup(dependencies: Record<string, string>): Promise<FrameworkPlugin[]> {
  await workspace.writeSource(
    "package.json",
    JSON.stringify({ name: "app", private: true, dependencies }),
  )
  const { outputPath } = await runInit({ cwd: workspace.root })
  const { frameworks } = JSON.parse(await readFile(outputPath, "utf8")) as { frameworks: string[] }
  return frameworks.map((name) => {
    const plugin = FRAMEWORK_PLUGINS.get(name)
    if (plugin === undefined) throw new Error(`init wrote ${name}, which this suite does not load`)
    return plugin
  })
}

describe("e2e — a package that depends on two routers, scanned with the plugins init writes", () => {
  it.each([
    ["Hono and Express", { hono: "^4.6.0", express: "^5.0.0" }],
    ["Hono, Express and Fastify", { hono: "^4.6.0", express: "^5.0.0", fastify: "^5.0.0" }],
  ])("classifies each file by the router it imports: %s", async (_case, dependencies) => {
    await workspace.writeSource("src/hono-app.ts", HONO_FILE)
    await workspace.writeSource("src/express-app.ts", EXPRESS_FILE)
    const frameworks = await initLineup(dependencies)

    const ir = await scanWithoutWarnings(workspace.root, {
      languages: [langTypescriptPlugin],
      frameworks,
    })

    expect(classifiedIn(ir, "src/hono-app.ts", "framework:hono")).toEqual([
      "app framework:hono:app high framework:hono:app:Hono framework:hono:entry:export-default",
      "app__get__$h__d0 framework:hono:route high framework:hono:route:app.get framework:hono:method:GET framework:hono:path:/h",
      "app__use_____d0 framework:hono:middleware high framework:hono:middleware:app.use",
    ])
    expect(classifiedIn(ir, "src/express-app.ts", "framework:express")).toEqual([
      "eapp__get__$e__d0 framework:express:route high framework:express:route:eapp.get",
      "eapp__use__express_json__d0 framework:express:middleware medium framework:express:middleware:eapp.use factory-call",
    ])
  })
})
