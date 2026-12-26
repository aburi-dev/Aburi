import { recordingLogger, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { createGoResolver } from "../src/index"

const workspace = useScratchWorkspace("go-resolver")

async function resolverOver(files: Record<string, string>, respectGitignore?: boolean) {
  for (const [file, text] of Object.entries(files)) await workspace.writeSource(file, text)
  const log = recordingLogger()
  const resolver = createGoResolver({
    workspaceRoot: workspace.root,
    log,
    ...(respectGitignore === undefined ? {} : { respectGitignore }),
  })
  return { resolver, log }
}

const MODULES = {
  "go.mod": "module example.com/app\n",
  "tools/go.mod": "module example.com/app/tools\n",
  "services/api/go.mod": "module example.com/app/api\n",
  "libs/billing/go.mod": "module github.com/acme/billing/v2\n",
  "vendor/github.com/acme/kit/go.mod": "module github.com/acme/kit\n",
  "internal/testdata/go.mod": "module example.com/fixture\n",
}

describe("where an import path is looked for", () => {
  it.each([
    ["example.com/app/store", ["store"]],
    ["example.com/app/internal/db", ["internal/db"]],
    ["example.com/app/tools/gen", ["tools/gen"]],
    ["example.com/app/tools", ["tools"]],
    ["example.com/app/api/handlers", ["services/api/handlers"]],
    ["example.com/app/api", ["services/api"]],
    ["github.com/acme/billing/v2/invoice", ["libs/billing/invoice"]],
  ])("is the directory of the longest module path %s starts with", async (path, directories) => {
    const { resolver, log } = await resolverOver(MODULES)

    expect(await resolver.resolve(path, "main.go")).toEqual(directories)
    expect(log.warnings).toEqual([])
  })

  it.each([
    "fmt",
    "net/http",
    "example.com/application",
    "github.com/acme/billing/invoice",
    "github.com/acme/kit",
    "example.com/fixture",
  ])("is nowhere for %s, which no module of the workspace holds", async (path) => {
    const { resolver } = await resolverOver(MODULES)

    expect(await resolver.resolve(path, "main.go")).toEqual([])
  })

  it("is among the modules a go.work uses alone, where there is one", async () => {
    const { resolver, log } = await resolverOver({
      "go.work": "go 1.22\n\nuse ./api\nuse ./_examples\n",
      "api/go.mod": "module example.com/api\n",
      "_examples/go.mod": "module example.com/examples\n",
      "scratch/go.mod": "module example.com/scratch\n",
    })

    expect(await resolver.resolve("example.com/api/store", "main.go")).toEqual(["api/store"])
    expect(await resolver.resolve("example.com/examples/basic", "main.go")).toEqual([
      "_examples/basic",
    ])
    expect(await resolver.resolve("example.com/scratch/x", "main.go")).toEqual([])
    expect(log.warnings).toEqual([])
  })

  it("says once that a go.mod declaring no module leaves its packages outside", async () => {
    const { resolver, log } = await resolverOver({
      "go.mod": "module example.com/app\n",
      "legacy/go.mod": "go 1.22\n",
    })

    expect(await resolver.resolve("example.com/app/legacy", "main.go")).toEqual([])
    expect(await resolver.resolve("example.com/app/legacy/store", "main.go")).toEqual([])
    expect(await resolver.resolve("example.com/app/store", "main.go")).toEqual(["store"])
    expect(log.warnings).toEqual([
      "legacy/go.mod declares no module path, so imports of its packages are resolved as outside the workspace",
    ])
  })

  it.each([
    ["a module of another path", "module example.com/other\n"],
    ["a module the go tool would refuse", 'module "example.com/app/tools\n'],
    ["a module declaring no path", "go 1.22\n"],
  ])("is not under the module around it for %s", async (_case, nested) => {
    const { resolver } = await resolverOver({
      "go.mod": "module example.com/app\n",
      "tools/go.mod": nested,
    })

    expect(await resolver.resolve("example.com/app/tools", "main.go")).toEqual([])
    expect(await resolver.resolve("example.com/app/tools/gen/cmd", "main.go")).toEqual([])
  })

  it("is outside the module a go.work uses, where a go.mod it does not use is between", async () => {
    const { resolver } = await resolverOver({
      "go.work": "go 1.22\n\nuse .\n",
      "go.mod": "module example.com/app\n",
      "scratch/go.mod": "module example.com/scratch\n",
    })

    expect(await resolver.resolve("example.com/app/scratch/x", "main.go")).toEqual([])
    expect(await resolver.resolve("example.com/app/store", "main.go")).toEqual(["store"])
  })

  it.each<[string, Record<string, string>]>([
    [
      "the module a go.work uses",
      {
        "go.work": "go 1.22\n\nuse .\n",
        "go.mod": "module example.com/app\n\nreplace example.com/app/legacy => ./legacy\n",
      },
    ],
    [
      "the go.work",
      {
        "go.work": "go 1.22\n\nuse .\n\nreplace example.com/app/legacy v1.2.0 => .\\legacy\n",
        "go.mod": "module example.com/app\n",
      },
    ],
    [
      "the importing file's module, in a block",
      {
        "go.mod":
          'module example.com/app\n\nreplace (\n\texample.com/kit => ../kit\n\texample.com/app/legacy => "./legacy/"\n)\n',
      },
    ],
  ])("is the directory %s replaces a module with", async (_case, files) => {
    const { resolver } = await resolverOver({ ...files, "legacy/go.mod": "module legacy\n" })

    expect(await resolver.resolve("example.com/app/legacy/store", "main.go")).toEqual([
      "legacy/store",
    ])
    expect(await resolver.resolve("example.com/app/store", "main.go")).toEqual(["store"])
    expect(await resolver.resolve("example.com/kit/log", "main.go")).toEqual([])
  })

  it("is what a module replaces for that module's files alone, where there is no go.work", async () => {
    const { resolver } = await resolverOver({
      "api/go.mod": "module example.com/api\n\nreplace example.com/kit => ../forks/kit\n",
      "forks/kit/go.mod": "module example.com/fork\n",
      "kit/go.mod": "module example.com/kit\n",
      "web/go.mod":
        "module example.com/web\n\nreplace example.com/kit => example.com/other v1.0.0\n",
    })

    expect(await resolver.resolve("example.com/kit/log", "api/cmd/main.go")).toEqual([
      "forks/kit/log",
    ])
    expect(await resolver.resolve("example.com/kit/log", "web/main.go")).toEqual(["kit/log"])
    expect(await resolver.resolve("example.com/kit/log", "main.go")).toEqual(["kit/log"])
  })

  it.each(["example.com/app/../secret", "example.com/app/./store", "example.com/app/.."])(
    "is nowhere for %s, an import path the go tool refuses",
    async (path) => {
      const { resolver } = await resolverOver({ "go.mod": "module example.com/app\n" })

      expect(await resolver.resolve(path, "main.go")).toEqual([])
    },
  )

  it("passes over a go.mod below the root that cannot be read, and no other", async () => {
    const { resolver, log } = await resolverOver({
      "api/go.mod": "module example.com/api\n",
      "examples/go.mod": 'module "example.com/examples\n',
    })

    expect(await resolver.resolve("example.com/api/store", "main.go")).toEqual(["api/store"])
    expect(await resolver.resolve("example.com/examples/basic", "main.go")).toEqual([])
    expect(log.warnings).toEqual([
      "examples/go.mod:1: a quoted argument is not closed, so what it declares cannot be read, and the search for Go modules passes over it.",
    ])
  })

  it("resolves nothing to the workspace where the root's go.mod cannot be read, saying why", async () => {
    const { resolver, log } = await resolverOver({ "go.mod": 'module "example.com/app\n' })

    expect(await resolver.resolve("example.com/app/store", "main.go")).toEqual([])
    expect(log.warnings).toEqual([
      "Go imports are resolved without the workspace's modules: go.mod:1: a quoted argument is not closed, so what it declares cannot be read",
    ])
  })

  it.each([
    ["passes over", undefined, []],
    ["passes over", true, []],
    ["finds", false, ["generated/api"]],
  ])(
    "%s a module a .gitignore leaves out where respectGitignore is %s",
    async (_verb, respectGitignore, directories) => {
      const { resolver } = await resolverOver(
        {
          ".gitignore": "generated/\n",
          "go.mod": "module example.com/app\n",
          "generated/go.mod": "module example.com/gen\n",
        },
        respectGitignore,
      )

      expect(await resolver.resolve("example.com/gen/api", "main.go")).toEqual(directories)
    },
  )
})
