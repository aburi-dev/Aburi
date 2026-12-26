import { symlink } from "node:fs/promises"
import { basename, join } from "node:path"
import { recordingLogger, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { langPythonPlugin } from "../src/index"
import { py } from "./fixtures/python"

const workspace = useScratchWorkspace("python-resolver")

async function resolverOver(files: Record<string, string>, respectGitignore?: boolean) {
  for (const [file, text] of Object.entries(files)) await workspace.writeSource(file, text)
  const log = recordingLogger()
  const resolver = langPythonPlugin.createImportResolver({
    workspaceRoot: workspace.root,
    log,
    ...(respectGitignore === undefined ? {} : { respectGitignore }),
  })
  return { resolver, log }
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

  it("is never another project's directory where no workspace holds the two", async () => {
    const { resolver } = await resolverOver({
      "services/api/pyproject.toml": py("[project]", 'name = "api"'),
      "services/api/run.py": "",
      "services/billing/pyproject.toml": py("[project]", 'name = "billing"'),
      "services/billing/billing/__init__.py": "",
    })

    expect(await resolver.resolve("billing", "services/api/run.py")).toEqual([
      "services/api/billing",
      "services/api/src/billing",
      "billing",
      "src/billing",
    ])
  })

  it.each(["requirements.txt", "requirements-dev.txt", "requirements.in", "Pipfile", "manage.py"])(
    "is also the directory a program is run from, which a %s marks",
    async (marker) => {
      const { resolver } = await resolverOver({
        [`backend/${marker}`]: "",
        "backend/app/api.py": "",
      })

      expect(await resolver.resolve("app.models", "backend/app/api.py")).toEqual([
        "backend/app/app/models",
        "backend/app/models",
        "backend/src/app/models",
        "app/models",
        "src/app/models",
      ])
    },
  )

  it.each([
    ["itself", "app/main.py"],
    ["a package inside it", "app/api/routes.py"],
  ])(
    "is no directory of the file's own package that holds a requirements.txt: %s",
    async (_label, file) => {
      const { resolver } = await resolverOver({
        "app/__init__.py": "",
        "app/requirements.txt": "",
        "app/main.py": "",
        "app/api/__init__.py": "",
        "app/api/routes.py": "",
      })

      expect(await resolver.resolve("logging", file)).toEqual(["logging", "src/logging"])
    },
  )

  it("is the nearer first of the project around the file and the directory it is run from", async () => {
    const { resolver } = await resolverOver({
      "api/pyproject.toml": py("[project]", 'name = "api"'),
      "api/worker/requirements.txt": "",
      "api/worker/jobs/mail.py": "",
      "site/manage.py": "",
      "site/shop/pyproject.toml": py("[project]", 'name = "shop"'),
      "site/shop/views/cart.py": "",
    })

    expect(await resolver.resolve("x", "api/worker/jobs/mail.py")).toEqual([
      "api/worker/jobs/x",
      "api/worker/x",
      "api/worker/src/x",
      "api/x",
      "api/src/x",
      "x",
      "src/x",
    ])
    expect(await resolver.resolve("x", "site/shop/views/cart.py")).toEqual([
      "site/shop/views/x",
      "site/shop/x",
      "site/shop/src/x",
      "site/x",
      "site/src/x",
      "x",
      "src/x",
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

  it.each([
    [undefined, false],
    [true, false],
    [false, true],
  ])(
    "takes a Poetry project .gitignore excludes as a member, under respectGitignore %j: %j",
    async (respectGitignore, included) => {
      const poetry = (name: string) => py("[tool.poetry]", `name = "${name}"`)
      const { resolver } = await resolverOver(
        {
          "pyproject.toml": poetry("root"),
          "poetry.lock": "",
          ".gitignore": "services/billing/\n",
          "services/billing/pyproject.toml": poetry("billing"),
          "services/shop/pyproject.toml": poetry("shop"),
          "a.py": "",
        },
        respectGitignore,
      )

      const places = await resolver.resolve("x", "a.py")

      expect(places).toContain("services/shop/x")
      expect(places.includes("services/billing/x")).toBe(included)
    },
  )

  it.skipIf(process.platform === "win32").each([
    [
      "the package marker before the project's",
      ["loop"],
      "loop/a.py",
      /^Whether loop\/__init__\.py exists could not be told: ELOOP/,
    ],
    [
      "the project markers in their order",
      ["pkg/setup.cfg", "pkg/pyproject.toml"],
      "pkg/a.py",
      /^Whether pkg\/pyproject\.toml exists could not be told: ELOOP/,
    ],
  ])(
    "fails where it cannot tell whether a marker is there, naming %s",
    async (_order, loops, fromFile, failure) => {
      const { resolver } = await resolverOver({ "pkg/a.py": "" })
      for (const loop of loops) await symlink(basename(loop), join(workspace.root, loop))

      await expect(resolver.resolve("b", fromFile)).rejects.toThrow(failure)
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
