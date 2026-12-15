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
