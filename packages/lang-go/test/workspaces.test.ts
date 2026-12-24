import { CoreError, detectComponents, detectManagers } from "@aburi/core"
import { errorFrom, recordingLogger, useScratchWorkspace } from "@aburi/test-support"
import { CORE_FRAMEWORK_DETECTION } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { langGoPlugin, parseGoMod, parseGoWork } from "../src/index"

const workspace = useScratchWorkspace("go-workspaces")

const goMod = (path: string, ...lines: string[]) =>
  [`module ${path}`, "", "go 1.22", ...lines, ""].join("\n")

async function detected(files: Record<string, string>, logger = recordingLogger()) {
  for (const [file, text] of Object.entries(files)) await workspace.writeSource(file, text)
  const { workspaces } = await detectManagers(workspace.root, { languages: [langGoPlugin], logger })
  return workspaces
    .map((member) => `${member.managerTool} ${member.relativeRoot} ${member.name ?? "-"}`)
    .sort()
}

describe("a go.work workspace", () => {
  it("lists the modules its use directives name, and no other", async () => {
    const members = await detected({
      "go.work": 'go 1.22\n\nuse (\n\t./api\n\t"./libs/core" // shared\n)\nuse ./tools\n',
      "api/go.mod": goMod("example.com/api"),
      "libs/core/go.mod": goMod("example.com/core/v2"),
      "tools/go.mod": goMod("example.com/tools"),
      "scratch/go.mod": goMod("example.com/scratch"),
    })

    expect(members).toEqual([
      "go api example.com/api",
      "go libs/core example.com/core/v2",
      "go tools example.com/tools",
    ])
  })

  it("lists the root's module where it uses the root, and a directory written with \\", async () => {
    const members = await detected({
      "go.work": "go 1.22\n\nuse .\nuse .\\libs\\core\n",
      "go.mod": goMod("example.com/app"),
      "libs/core/go.mod": goMod("example.com/core"),
    })

    expect(members).toEqual(["go . example.com/app", "go libs/core example.com/core"])
  })

  it("fails detection naming the first module whose go.mod cannot be read, of several", async () => {
    await workspace.writeSource("go.work", "go 1.22\n\nuse ./a\nuse ./b\nuse ./c\n")
    for (const module of ["a", "b", "c"]) {
      await workspace.writeSource(`${module}/go.mod`, 'module "example.com/app\n')
    }

    const error = await errorFrom(CoreError, () =>
      detectManagers(workspace.root, { languages: [langGoPlugin] }),
    )

    expect(error.message).toMatch(/a\/go\.mod:1: a quoted argument is not closed/)
  })

  it("passes over a module outside the workspace, saying so", async () => {
    const logger = recordingLogger()
    const members = await detected(
      {
        "go.work": "go 1.22\n\nuse ./api\nuse ../shared\n",
        "api/go.mod": goMod("example.com/api"),
      },
      logger,
    )

    expect(members).toEqual(["go api example.com/api"])
    expect(logger.warnings).toEqual([
      "go.work uses ../shared, outside the workspace, which the scan does not read",
    ])
  })

  it.each([
    [
      "uses no module",
      "go 1.22\n",
      "go.work uses no module, so the workspace it declares has none",
    ],
    [
      "uses a directory without a go.mod",
      "go 1.22\n\nuse ./api\nuse ./missing\n",
      "go.work uses ./missing, which holds no go.mod",
    ],
    [
      "leaves a block open",
      "go 1.22\n\nuse (\n\t./api\n\nreplace example.com/x => ../x\n",
      "go.work:3: the `use (` block is not closed, so what it declares cannot be read",
    ],
  ])("fails detection where it %s", async (_, work, reason) => {
    await workspace.writeSource("go.work", work)
    await workspace.writeSource("api/go.mod", goMod("example.com/api"))

    await expect(detectManagers(workspace.root, { languages: [langGoPlugin] })).rejects.toThrow(
      `Language plugin "lang-go" failed to detect workspaces: ${reason}`,
    )
  })
})

describe("modules without a go.work", () => {
  it("are each a member, the root's among them, outside vendor and testdata", async () => {
    const members = await detected({
      "go.mod": goMod("example.com/app"),
      "tools/go.mod": goMod("example.com/app/tools"),
      "vendor/github.com/acme/kit/go.mod": goMod("github.com/acme/kit"),
      "internal/testdata/go.mod": goMod("example.com/fixture"),
      "_archive/go.mod": goMod("example.com/archive"),
    })

    expect(members).toEqual(["go . example.com/app", "go tools example.com/app/tools"])
  })

  it("are each a member where the root is no module", async () => {
    const members = await detected({
      "services/api/go.mod": goMod("example.com/api"),
      "services/worker/go.mod": goMod("example.com/worker"),
    })

    expect(members).toEqual([
      "go services/api example.com/api",
      "go services/worker example.com/worker",
    ])
  })

  it("are passed over, saying why, where the go tool would refuse the go.mod", async () => {
    const logger = recordingLogger()
    const members = await detected(
      {
        "services/api/go.mod": goMod("example.com/api"),
        "examples/broken/go.mod": 'module "example.com/broken\n',
        "examples/open/go.mod": "module example.com/open\n\nrequire (\n",
      },
      logger,
    )

    expect(members).toEqual(["go services/api example.com/api"])
    expect(logger.warnings).toEqual([
      "examples/broken/go.mod:1: a quoted argument is not closed, so what it declares cannot be read, and the search for Go modules passes over it.",
      "examples/open/go.mod:3: the `require (` block is not closed, so what it declares cannot be read, and the search for Go modules passes over it.",
    ])
  })

  it("record no manager where the one go.mod below the root is passed over", async () => {
    await workspace.writeSource("examples/broken/go.mod", 'module "example.com/broken\n')

    const { managers } = await detectManagers(workspace.root, { languages: [langGoPlugin] })

    expect(managers).toEqual([])
  })

  it("fail detection where the root's own go.mod is one the go tool would refuse", async () => {
    await workspace.writeSource("go.mod", 'module "example.com/app\n')
    await workspace.writeSource("tools/go.mod", goMod("example.com/app/tools"))

    await expect(detectManagers(workspace.root, { languages: [langGoPlugin] })).rejects.toThrow(
      'Language plugin "lang-go" failed to detect workspaces: go.mod:1: a quoted argument is not closed',
    )
  })

  it("name their components by each module path's last element", async () => {
    await workspace.writeSource("go.mod", goMod("example.com/app"))
    await workspace.writeSource("billing/go.mod", goMod("github.com/acme/billing/v2"))

    const { components } = await detectComponents({
      workspaceRoot: workspace.root,
      languages: [langGoPlugin],
      frameworkDetection: CORE_FRAMEWORK_DETECTION,
    })

    expect(components.map(({ id, name, roots }) => ({ id, name, roots }))).toEqual([
      { id: "app", name: "example.com/app", roots: ["."] },
      { id: "billing", name: "github.com/acme/billing/v2", roots: ["billing"] },
    ])
  })
})

describe("a module's frameworks", () => {
  it("are the web frameworks it requires directly, a major version's suffix aside", async () => {
    await workspace.writeSource(
      "go.work",
      "go 1.22\n\nuse (\n\t./api\n\t./web\n\t./jobs\n\t./worker\n)\n",
    )
    await workspace.writeSource(
      "api/go.mod",
      goMod("example.com/api", "", "require github.com/gin-gonic/gin v1.10.0"),
    )
    await workspace.writeSource(
      "web/go.mod",
      goMod(
        "example.com/web",
        "",
        "require (",
        "\tgithub.com/labstack/echo/v4 v4.12.0",
        "\tgithub.com/gofiber/fiber/v2 v2.52.0",
        ")",
      ),
    )
    await workspace.writeSource(
      "jobs/go.mod",
      goMod("example.com/jobs", "", "require github.com/gin-gonic/gin v1.10.0 // indirect"),
    )
    await workspace.writeSource("worker/go.mod", goMod("example.com/worker"))

    const { workspaces } = await detectManagers(workspace.root, { languages: [langGoPlugin] })

    expect(
      Object.fromEntries(workspaces.map((member) => [member.name, member.frameworks ?? []])),
    ).toEqual({
      "example.com/api": ["gin"],
      "example.com/web": ["echo", "fiber"],
      "example.com/jobs": [],
      "example.com/worker": [],
    })
  })
})

describe("reading go.mod and go.work", () => {
  it("reads the module path and the direct requirements, quoted, commented or in blocks", () => {
    const text = [
      "// a module",
      'module "example.com/app" // the path',
      "",
      "go 1.22",
      "",
      "require example.com/one v1.0.0",
      "require (",
      "\texample.com/two v2.0.0 // pinned",
      "\t`example.com/three` v0.1.0",
      "\texample.com/four v1.0.0 // indirect",
      ")",
      "replace example.com/one => ../one",
    ].join("\n")

    expect(parseGoMod(text, "go.mod")).toEqual({
      module: "example.com/app",
      requires: ["example.com/one", "example.com/two", "example.com/three"],
    })
  })

  it("reads no module from a file that declares none", () => {
    expect(parseGoMod("go 1.22\n", "go.mod")).toEqual({ module: null, requires: [] })
  })

  it("reads each use directive's directory, in a line or a block", () => {
    const text = 'go 1.22\r\n\r\nuse ./a\r\nuse (\r\n\t./b\r\n\t"./c d"\r\n\t.\\e\\f\r\n)\r\n'

    expect(parseGoWork(text, "go.work")).toEqual(["./a", "./b", "./c d", "./e/f"])
  })

  it.each([
    [
      "a quote left open",
      'module "example.com/app\n',
      "api/go.mod:1: a quoted argument is not closed, so what it declares cannot be read",
    ],
    [
      "a block left open",
      "module example.com/app\n\nrequire (\n\texample.com/one v1.0.0\n",
      "api/go.mod:3: the `require (` block is not closed, so what it declares cannot be read",
    ],
  ])("refuses a go.mod with %s, naming the file and the line", (_, text, message) => {
    expect(() => parseGoMod(text, "api/go.mod")).toThrow(message)
  })
})
