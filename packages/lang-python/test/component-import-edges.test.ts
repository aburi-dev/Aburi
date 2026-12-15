import { component, dependency, languageId, useScratchWorkspace } from "@aburi/test-support"
import type { Dependency } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { py, scanPython } from "./fixtures/python"

const workspace = useScratchWorkspace("python-component-import-edges")

const PY = [languageId("py")]

const COMPONENTS = [
  component({ id: "web", name: "shared", roots: ["packages/web"] }),
  component({ id: "api", name: "api", roots: ["python/api"], languages: PY }),
  component({ id: "core", name: "core", roots: ["python/core"], languages: PY }),
]

/** An npm package that takes the name of the Python package a member declares. */
const PACKAGES = [{ name: "core", root: "packages/web" }]

const API_TO_CORE = dependency({ from: "api", to: "core" })

async function importEdges(imported: string): Promise<Dependency[]> {
  const files = {
    "pyproject.toml": py("[tool.uv.workspace]", 'members = ["python/*"]'),
    "python/core/pyproject.toml": py("[project]", 'name = "core"'),
    "python/core/src/core/__init__.py": "",
    "python/core/src/core/models.py": py("def make():", "    return 1"),
    "python/api/pyproject.toml": py("[project]", 'name = "api"'),
    "python/api/src/api/__init__.py": "",
    "python/api/src/api/routes.py": imported,
  }
  for (const [file, text] of Object.entries(files)) await workspace.writeSource(file, text)
  const { ir } = await scanPython(
    workspace.root,
    {},
    { components: COMPONENTS, workspacePackages: PACKAGES },
  )
  return ir.dependencies.filter((edge) => edge.via === "import")
}

describe("scan — a Component edge per Python import into another member", () => {
  it.each([
    ["a module of the member", "from core.models import make"],
    ["the member's package, through its __init__", "import core"],
    ["a submodule through a from-import of the package", "from core import models"],
  ])("is drawn for %s, not to the npm package of the same name", async (_label, imported) => {
    expect(await importEdges(imported)).toEqual([API_TO_CORE])
  })

  it("is not drawn for a module no member declares", async () => {
    expect(await importEdges("import requests")).toEqual([])
  })
})
