import { mkdir, readdir, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { CACHE_DIRNAME } from "@aburi/cli"
import { linkDirectory } from "@aburi/test-support"
import { describe, expect, it, onTestFinished } from "vitest"
import type { AburiServerOptions } from "../src"
import { call, ECHOING_CLI, irOf, useServer } from "./server"
import { BUNDLED_BIN, installWorkspaceCli, writeCli, writeRepository } from "./workspace"

const server = useServer()
const { workspace, cli, connected } = server

/** What a package manager does to put the workspace's `@aburi/cli` at a directory, or none (`null`). */
type Install = (directory: string | null) => Promise<void>

async function linkedInstall(): Promise<Install> {
  const linked = join(workspace.root, "node_modules/@aburi/cli")
  await mkdir(dirname(linked), { recursive: true })
  // pnpm links a package's store directory, and an update links another in its place.
  return async (directory) => {
    await rm(linked, { force: true, recursive: true })
    if (directory !== null) await linkDirectory(directory, linked)
  }
}

async function pnpInstall(): Promise<Install> {
  let mapped: string | null = null
  pnpRuntime(workspace.root, () => mapped)
  return async (directory) => {
    mapped = directory
  }
}

/**
 * Stands in for a Yarn PnP runtime whose project holds `root`, mapping `@aburi/cli` to what
 * `mapped` gives when asked, and failing as PnP does for a package its map lacks.
 */
function pnpRuntime(root: string, mapped: () => string | null): void {
  const builtin = process.getBuiltinModule("node:module") as typeof import("node:module") & {
    findPnpApi?: (lookupSource: string) => unknown
  }
  const api = {
    resolveToUnqualified(request: string): string {
      const directory = request === "@aburi/cli" ? mapped() : null
      if (directory !== null) return directory
      throw Object.assign(new Error(`${request} is not in the map`), {
        code: "MODULE_NOT_FOUND",
        pnpCode: "UNDECLARED_DEPENDENCY",
      })
    },
  }
  builtin.findPnpApi = (lookupSource) => (lookupSource.startsWith(root) ? api : null)
  onTestFinished(() => {
    delete builtin.findPnpApi
  })
}

describe("the aburi MCP server", () => {
  it("answers scan with the census lines of a workspace aburi that knows no --quiet", async () => {
    await writeRepository(workspace)
    await installWorkspaceCli(
      workspace,
      `import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
if (process.argv.includes("--quiet")) {
  process.stderr.write("error: unknown option '--quiet'\\n")
  process.exit(2)
}
const output = process.argv[process.argv.indexOf("--output-dir") + 1]
mkdirSync(output, { recursive: true })
writeFileSync(join(output, "aburi.ir.json"), '{"components":[{"id":"api"}]}')
process.stdout.write("1 kept · 0 dropped · 1 files\\ncalls 0\\n→ " + join(output, "aburi.ir.json") + "\\n")
`,
    )
    const client = await connected()
    const scanned = await call(client, "scan")

    expect(scanned.isError).toBe(false)
    expect(scanned.text).toBe("1 kept · 0 dropped · 1 files\ncalls 0\n")
    expect(scanned.structured.components).toEqual(["api"])
  })

  it("answers explain uncapped from a workspace aburi that knows no explain --max-bytes", async () => {
    await writeRepository(workspace)
    await installWorkspaceCli(
      workspace,
      `import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
if (process.argv[2] === "explain") {
  if (process.argv.includes("--max-bytes")) {
    process.stderr.write("error: unknown option '--max-bytes'\\n")
    process.exit(2)
  }
  process.stdout.write("every page\\n")
} else {
  const output = process.argv[process.argv.indexOf("--output-dir") + 1]
  mkdirSync(output, { recursive: true })
  writeFileSync(join(output, "aburi.ir.json"), '{"components":[]}')
}
`,
    )
    const client = await connected()

    const explained = await call(client, "explain", { target: "*" })

    expect(explained.isError).toBe(false)
    expect(explained.text).toBe("every page\n")
    expect(explained.structured.runs.map((run) => run.exitCode)).toEqual([0, 2, 0])
    expect(explained.structured.runs[2]?.argv).not.toContain("--max-bytes")
  })

  it("runs the aburi the workspace installed, when it has one", async () => {
    await writeRepository(workspace)
    const bin = await installWorkspaceCli(
      workspace,
      `process.stderr.write("the workspace's aburi " + process.argv[2] + "\\n")\nprocess.exitCode = 1\n`,
    )
    const client = await connected()
    const scanned = await call(client, "scan")

    expect(scanned.isError).toBe(true)
    expect(scanned.text).toBe(
      "aburi scan exited 1 without an answer.\nthe workspace's aburi scan\n",
    )
    expect(scanned.structured.runs.map((run) => run.bin)).toEqual([bin])
  })

  it.each<[string, () => Promise<Install>]>([
    ["linked into node_modules", linkedInstall],
    ["mapped by a PnP runtime", pnpInstall],
    [
      "linked into node_modules, under the PnP runtime of another project",
      () => {
        pnpRuntime(cli.root, () => null)
        return linkedInstall()
      },
    ],
  ])(
    "runs the workspace's aburi %s as it is at each call, and its own once that is gone",
    async (_, layout) => {
      await writeRepository(workspace)
      const install = await layout()
      const client = await connected()
      const bins: string[] = []
      for (const directory of [join(cli.root, "one"), join(cli.root, "two"), null]) {
        if (directory !== null) await writeCli(directory, ECHOING_CLI)
        await install(directory)
        bins.push(...(await call(client, "scan")).structured.runs.map((run) => run.bin))
      }

      expect(bins).toEqual([
        join(cli.root, "one", "bin.mjs"),
        join(cli.root, "two", "bin.mjs"),
        BUNDLED_BIN,
      ])
    },
  )

  it.each<[string, (installed: string) => Promise<unknown>, (installed: string) => string[]]>([
    [
      "has a package.json that does not parse",
      (installed) => writeFile(join(installed, "package.json"), '{ "name": "@aburi/cli",'),
      (installed) => [`${join(installed, "package.json")} does not parse: `],
    ],
    [
      "is a directory with no package.json",
      () => Promise.resolve(),
      (installed) => [`${join(installed, "package.json")} does not exist.`],
    ],
    [
      "has a package.json that is a directory",
      (installed) => mkdir(join(installed, "package.json")),
      (installed) => [`${join(installed, "package.json")} cannot be read: EISDIR`],
    ],
    [
      "declares a bin that is not there",
      async (installed) => {
        await rm(await writeCli(installed, ECHOING_CLI))
      },
      (installed) => [
        `${join(installed, "bin.mjs")} does not exist (it is build output; build the workspace, or install a published @aburi/cli).`,
      ],
    ],
    [
      "is a file",
      async (installed) => {
        await rm(installed, { recursive: true })
        await writeFile(installed, "")
      },
      (installed) => [`${installed} is not a directory.`],
    ],
    [
      "links to a directory since removed",
      async (installed) => {
        const store = join(cli.root, "pruned")
        await mkdir(store)
        await rm(installed, { recursive: true })
        await linkDirectory(store, installed)
        await rm(store, { recursive: true })
      },
      (installed) => [`${installed} links to `, ", which does not exist."],
    ],
  ])("fails a call whose workspace @aburi/cli %s, naming the path", async (_, breaks, named) => {
    await writeRepository(workspace)
    const installed = join(workspace.root, "node_modules/@aburi/cli")
    await mkdir(installed, { recursive: true })
    await breaks(installed)
    const client = await connected()
    const scanned = await call(client, "scan")

    expect(scanned.isError).toBe(true)
    expect(scanned.structured.runs).toEqual([])
    expect(scanned.text).toContain("The workspace's @aburi/cli cannot be run: ")
    for (const part of named(installed)) expect(scanned.text).toContain(part)
  })

  it("gives the id of a scan whose run could not start to the next scan, leaving nothing of it", async () => {
    await writeRepository(workspace)
    const installed = join(workspace.root, "node_modules/@aburi/cli")
    await mkdir(installed, { recursive: true })
    await writeFile(join(installed, "package.json"), '{ "name": "@aburi/cli",')
    const client = await connected()
    const directory = server.open?.aburi.directory ?? ""

    const refused = await call(client, "scan")
    const left = await readdir(directory)
    await rm(installed, { recursive: true })
    const next = await call(client, "scan")

    expect(refused.structured.runs).toEqual([])
    expect(left).toEqual([CACHE_DIRNAME])
    expect(next.isError).toBe(false)
    expect(irOf(next)).toBe(join(directory, "scan-1", "aburi.ir.json"))
    expect((await readdir(directory)).sort()).toEqual([CACHE_DIRNAME, "scan-1"])
  })

  it.each<[string, Partial<AburiServerOptions>, string, Record<string, unknown>, string[]]>([
    [
      "--config",
      { configPath: "/elsewhere/aburi.json" },
      "scan",
      {},
      ["--config", "/elsewhere/aburi.json"],
    ],
    ["maxBytes", {}, "diff", { refspec: "HEAD..HEAD", maxBytes: 100 }, ["--max-bytes", "100"]],
    [
      "failOnScope",
      {},
      "diff",
      { refspec: "HEAD..HEAD", failOnScope: "non-test" },
      ["--fail-on-scope", "non-test"],
    ],
    [
      "a failOnScope of both narrowings",
      {},
      "diff",
      { refspec: "HEAD..HEAD", failOnScope: "non-test,exported" },
      ["--fail-on-scope", "non-test,exported"],
    ],
  ])("passes %s on to the run", async (_, options, tool, args, passed) => {
    await writeRepository(workspace)
    await installWorkspaceCli(workspace, ECHOING_CLI)
    const client = await connected({}, options)
    const answer = await call(client, tool, args)
    const received = JSON.parse(answer.text.split("\n")[1] ?? "") as string[]

    const at = received.indexOf(passed[0] ?? "")
    expect(received.slice(at, at + passed.length)).toEqual(passed)
  })
})
