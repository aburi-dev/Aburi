import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { CoreError, detectManagers } from "@aburi/core"
import { errorFrom, recordingLogger, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { langPythonPlugin } from "../src/index"
import { py } from "./fixtures/python"

const workspace = useScratchWorkspace("python-workspaces")

const project = (name: string) => py("[project]", `name = "${name}"`)
const poetryProject = (name: string) => py("[tool.poetry]", `name = "${name}"`)

async function detected(files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) await workspace.writeSource(file, text)
  const { managers, workspaces } = await detectManagers(workspace.root, {
    languages: [langPythonPlugin],
  })
  return {
    managers,
    members: workspaces
      .map((member) => `${member.managerTool} ${member.relativeRoot} ${member.name ?? "-"}`)
      .sort(),
  }
}

describe("a uv workspace", () => {
  it("lists the members its patterns match, less the ones it excludes, and a root that is a project", async () => {
    const found = await detected({
      "pyproject.toml": py(
        project("root").trimEnd(),
        "[tool.uv.workspace]",
        'members = ["packages/*"]',
        'exclude = ["packages/legacy"]',
      ),
      "packages/api/pyproject.toml": project("api"),
      "packages/core/pyproject.toml": project("core"),
      "packages/legacy/pyproject.toml": project("legacy"),
      "packages/notes/README.md": "",
    })

    expect(found.members).toEqual(["uv . root", "uv packages/api api", "uv packages/core core"])
  })

  it("leaves out a root that only declares the workspace", async () => {
    const found = await detected({
      "pyproject.toml": py("[tool.uv.workspace]", 'members = ["libs/*"]'),
      "libs/one/pyproject.toml": project("one"),
    })

    expect(found.members).toEqual(["uv libs/one one"])
  })
})

describe("a hatch workspace", () => {
  it("lists the members every environment declares, in pyproject.toml or hatch.toml", async () => {
    const found = await detected({
      "pyproject.toml": py(
        project("root").trimEnd(),
        "[tool.hatch.envs.default]",
        'workspace.members = ["libs/*", { path = "tools/cli", features = ["dev"] }]',
      ),
      "hatch.toml": py("[envs.docs.workspace]", 'members = ["docs"]'),
      "libs/a/pyproject.toml": project("a"),
      "tools/cli/pyproject.toml": project("cli"),
      "docs/pyproject.toml": project("docs"),
    })

    expect(found.members).toEqual(["hatch docs docs", "hatch libs/a a", "hatch tools/cli cli"])
  })
})

describe("a member's frameworks", () => {
  it("are read from every list its dependencies are declared in, by their normalized names", async () => {
    await workspace.writeSource(
      "pyproject.toml",
      py("[tool.uv.workspace]", 'members = ["services/*"]'),
    )
    await workspace.writeSource(
      "services/api/pyproject.toml",
      py(
        "[project]",
        'name = "api"',
        'dependencies = ["FastAPI[all]>=0.110", "uvicorn"]',
        "[project.optional-dependencies]",
        "admin = [\"Django ; python_version >= '3.11'\"]",
      ),
    )
    await workspace.writeSource(
      "services/web/pyproject.toml",
      py("[tool.poetry]", 'name = "web"', "[tool.poetry.group.dev.dependencies]", 'flask = "^3"'),
    )
    await workspace.writeSource("services/jobs/pyproject.toml", project("jobs"))

    const { workspaces } = await detectManagers(workspace.root, { languages: [langPythonPlugin] })

    expect(
      Object.fromEntries(workspaces.map((member) => [member.name, member.frameworks ?? []])),
    ).toEqual({ api: ["django", "fastapi"], web: ["flask"], jobs: [] })
  })
})

describe("several Poetry projects in one repository", () => {
  it("are one workspace of every project that configures Poetry, outside virtual environments", async () => {
    const found = await detected({
      "pyproject.toml": poetryProject("root"),
      "poetry.lock": "",
      "services/billing/pyproject.toml": poetryProject("billing"),
      "services/other/pyproject.toml": project("other"),
      ".venv/lib/site/pyproject.toml": poetryProject("vendored"),
    })

    expect(found.members).toEqual(["poetry . root", "poetry services/billing billing"])
  })

  it("pass over a pyproject.toml elsewhere that does not parse, and say so", async () => {
    await workspace.writeSource("pyproject.toml", poetryProject("root"))
    await workspace.writeSource("poetry.lock", "")
    await workspace.writeSource("services/billing/pyproject.toml", poetryProject("billing"))
    await workspace.writeSource("tests/fixtures/broken/pyproject.toml", "[tool.poetry\n")
    const logger = recordingLogger()

    const { workspaces } = await detectManagers(workspace.root, {
      languages: [langPythonPlugin],
      logger,
    })

    expect(workspaces.map((member) => member.relativeRoot).sort()).toEqual([
      ".",
      "services/billing",
    ])
    expect(logger.warnings).toEqual([
      expect.stringMatching(
        /^tests\/fixtures\/broken\/pyproject\.toml is not TOML that parses, at line 1, column \d+: .+, so the search for Python projects passes over it\.$/,
      ),
    ])
  })

  it("are no Poetry workspace when there is one, which is a project of its own", async () => {
    const found = await detected({ "pyproject.toml": poetryProject("only"), "poetry.lock": "" })

    expect(found.members).toEqual(["python . only"])
  })
})

describe("projects no workspace holds", () => {
  const settings = py("[tool.ruff]", "line-length = 100")

  it.each<[string, Record<string, string>, string[]]>([
    [
      "several Poetry projects are one Poetry workspace",
      {
        "services/orders/pyproject.toml": poetryProject("orders"),
        "services/billing/pyproject.toml": poetryProject("billing"),
      },
      ["poetry services/billing billing", "poetry services/orders orders"],
    ],
    [
      "one is a member of its own, of whichever tool",
      { "worker/pyproject.toml": poetryProject("worker") },
      ["python worker worker"],
    ],
    [
      "each project no other tool's workspace holds is one, beside a root of settings",
      {
        "pyproject.toml": settings,
        "api/pyproject.toml": project("api"),
        "tools/pyproject.toml": settings,
        "services/orders/pyproject.toml": poetryProject("orders"),
        "services/billing/pyproject.toml": poetryProject("billing"),
      },
      ["poetry services/billing billing", "poetry services/orders orders", "python api api"],
    ],
    [
      "a root that declares a project is the one member, whatever lies below it",
      { "pyproject.toml": project("app"), "examples/basic/pyproject.toml": project("basic") },
      ["python . app"],
    ],
    [
      "none is, beside the members a workspace declares",
      {
        "pyproject.toml": py("[tool.uv.workspace]", 'members = ["packages/*"]'),
        "packages/core/pyproject.toml": project("core"),
        "sandbox/pyproject.toml": project("sandbox"),
      },
      ["uv packages/core core"],
    ],
  ])("%s", async (_case, files, members) => {
    expect((await detected(files)).members).toEqual(members)
  })
})

describe("a workspace declaration that cannot be read", () => {
  it.each([
    [
      "TOML that does not parse",
      "[tool.uv.workspace\n",
      /pyproject\.toml is not TOML that parses, at line 1, column \d+: /,
    ],
    [
      "an environment's workspace that is not a table",
      '[tool.hatch.envs."the env"]\nworkspace = 1\n',
      /`tool\.hatch\.envs\."the env"\.workspace` is not a table/,
    ],
    [
      "members that are not a list",
      '[tool.uv.workspace]\nmembers = "packages/*"\n',
      /`tool\.uv\.workspace\.members` is not a list of strings/,
    ],
    [
      "a workspace that is not a table",
      "[tool.uv]\nworkspace = 1\n",
      /`tool\.uv\.workspace` is not a table/,
    ],
  ])("fails detection naming the file and the key for %s", async (_label, text, message) => {
    await workspace.writeSource("pyproject.toml", text)

    const error = await errorFrom(CoreError, () =>
      detectManagers(workspace.root, { languages: [langPythonPlugin] }),
    )

    expect(error.code).toBe("workspace-detector-failed")
    expect(error.message).toMatch(message)
  })

  it("fails detection naming a file that is there and cannot be read", async () => {
    await mkdir(join(workspace.root, "pyproject.toml"))

    const error = await errorFrom(CoreError, () =>
      detectManagers(workspace.root, { languages: [langPythonPlugin] }),
    )

    expect(error.message).toMatch(/pyproject\.toml could not be read: EISDIR/)
  })

  it("fails detection naming the first member whose manifest is not TOML, of several", async () => {
    await workspace.writeSource(
      "pyproject.toml",
      py("[tool.uv.workspace]", 'members = ["packages/*"]'),
    )
    for (const member of ["a", "b", "c"]) {
      await workspace.writeSource(`packages/${member}/pyproject.toml`, "[project\n")
    }

    const error = await errorFrom(CoreError, () =>
      detectManagers(workspace.root, { languages: [langPythonPlugin] }),
    )

    expect(error.message).toMatch(/packages\/a\/pyproject\.toml is not TOML that parses/)
  })
})
