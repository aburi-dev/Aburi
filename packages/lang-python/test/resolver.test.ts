import { recordingLogger, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { createPythonResolver } from "../src/index"
import { py } from "./fixtures/python"

const workspace = useScratchWorkspace("python-resolver")

async function resolverOver(files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) await workspace.writeSource(file, text)
  const log = recordingLogger()
  return { resolver: createPythonResolver({ workspaceRoot: workspace.root, log }), log }
}

describe("where an absolute module is looked for", () => {
  it("is the package root first, then the project around it, its members and the workspace root", async () => {
    const { resolver } = await resolverOver({
      "pyproject.toml": py("[tool.uv.workspace]", 'members = ["libs/*"]'),
      "libs/core/pyproject.toml": py("[project]", 'name = "core"'),
      "services/api/pyproject.toml": py("[project]", 'name = "api"'),
      "services/api/app/__init__.py": "",
      "services/api/app/routes/__init__.py": "",
      "services/api/app/routes/users.py": "",
    })

    expect(await resolver.resolve("app.models", "services/api/app/routes/users.py")).toEqual([
      "services/api/app/models",
      "services/api/src/app/models",
      "libs/core/app/models",
      "libs/core/src/app/models",
      "app/models",
      "src/app/models",
    ])
  })

  it("is the file's own directory for a script outside every package", async () => {
    const { resolver } = await resolverOver({ "scripts/run.py": "" })

    expect(await resolver.resolve("helpers", "scripts/run.py")).toEqual([
      "scripts/helpers",
      "helpers",
      "src/helpers",
    ])
  })

  it.each(["", "a..b", "a.1b", "a-b"])(
    "is nowhere for %j, which names no module",
    async (specifier) => {
      const { resolver } = await resolverOver({ "a.py": "" })

      expect(await resolver.resolve(specifier, "a.py")).toEqual([])
    },
  )

  it("leaves out the members of a workspace it cannot read, saying so once", async () => {
    const { resolver, log } = await resolverOver({
      "pyproject.toml": "[tool.uv.workspace\n",
      "a.py": "",
    })

    expect(await resolver.resolve("b", "a.py")).toEqual(["b", "src/b"])
    expect(await resolver.resolve("c", "a.py")).toEqual(["c", "src/c"])
    expect(log.warnings).toEqual([
      expect.stringMatching(
        /^Python imports are resolved without the workspace's members, which could not be read: pyproject\.toml is not TOML/,
      ),
    ])
  })
})
