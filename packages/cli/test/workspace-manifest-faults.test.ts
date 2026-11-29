import { mkdir } from "node:fs/promises"
import { resolve } from "node:path"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { EXIT, type ExitCode } from "../src"
import { componentSearchFailure } from "../src/commands/scan-components"
import { runCliIn } from "./run-cli"
import { TYPESCRIPT, writeConfig, writeFileAt } from "./workspace"

const workspace = useScratchWorkspace("workspace-manifest-faults")

const REPOSITORY = "repo"

const WORKSPACE: Readonly<Record<string, string>> = {
  "package.json": '{"name":"root","private":true}',
  "pnpm-workspace.yaml": "packages:\n  - packages/*\n",
  "packages/a/package.json": '{"name":"a"}',
  "packages/a/src/index.ts": "export const x = 1\n",
}

const COMMANDS = [
  ["scan", ["scan", "--format", "json"], "Failed to resolve components: "],
  ["init", ["init"], "Failed to detect components: "],
] as const

interface Fault {
  readonly fault: string
  readonly file: string
  /** What the file holds; `null` puts a directory in its place. */
  readonly content: string | null
  readonly says: string
  readonly exit: ExitCode
  /** What the message names, when it is not the file's path. */
  readonly names?: string
}

const FAULTS: readonly Fault[] = [
  {
    fault: "a workspace package's package.json that is not JSON",
    file: "packages/a/package.json",
    content: '{"name":"a",',
    says: "Failed to parse JSON at",
    exit: EXIT.INPUT_ERROR,
  },
  {
    fault: "a root package.json that is not JSON",
    file: "package.json",
    content: '{"name":"root",',
    says: "Failed to parse JSON at",
    exit: EXIT.INPUT_ERROR,
  },
  {
    fault: "a pnpm-workspace.yaml that does not parse",
    file: "pnpm-workspace.yaml",
    content: "packages:\n  - [packages/*\n",
    says: "Failed to parse pnpm-workspace.yaml at",
    exit: EXIT.INPUT_ERROR,
  },
  {
    fault: "a pnpm-workspace.yaml that holds a list",
    file: "pnpm-workspace.yaml",
    content: "- packages/*\n",
    says: "pnpm-workspace.yaml at",
    exit: EXIT.INPUT_ERROR,
  },
  {
    fault: "a pnpm-workspace.yaml whose entry is not a pattern",
    file: "pnpm-workspace.yaml",
    content: "packages:\n  - packages/*:\n",
    says: '"packages" in',
    exit: EXIT.INPUT_ERROR,
  },
  {
    fault: "a pnpm-workspace.yaml that declares a package outside the root",
    file: "pnpm-workspace.yaml",
    content: "packages:\n  - ../outside/*\n",
    says: "pnpm workspace root",
    exit: EXIT.INPUT_ERROR,
    names: '"../outside/b"',
  },
  {
    fault: "a pnpm-workspace.yaml that is a directory",
    file: "pnpm-workspace.yaml",
    content: null,
    says: "Manifest at",
    exit: EXIT.RUNTIME,
  },
]

describe.each(COMMANDS)("aburi %s — a workspace manifest at fault", (command, argv, prefix) => {
  it.each(FAULTS)(
    "reports $fault with exit $exit",
    async ({ file, content, says, exit, names }) => {
      const root = resolve(workspace.root, REPOSITORY)
      for (const [path, source] of Object.entries(WORKSPACE)) {
        if (path !== file) await writeFileAt(root, path, source)
        else if (content !== null) await writeFileAt(root, path, content)
        else await mkdir(resolve(root, path), { recursive: true })
      }
      await writeFileAt(workspace.root, "outside/b/package.json", '{"name":"b"}')
      if (command === "scan") await writeConfig(root, TYPESCRIPT)

      const { code, stderr } = await runCliIn(root, [...argv])

      expect(code, stderr).toBe(exit)
      expect(stderr).toContain(`${prefix}${says} `)
      const named = names ?? resolve(root, file)
      expect(stderr.replaceAll("\\", "/")).toContain(named.replaceAll("\\", "/"))
    },
  )
})

describe("componentSearchFailure — a throw that is no manifest's fault", () => {
  it.each([
    ["a TypeError", "resolve", "resolving", new TypeError("x.map is not a function")],
    ["a string", "detect", "detecting", "boom"],
  ] as const)(
    "reports %s thrown while it %ss components as a bug in Aburi",
    (_, verb, doing, thrown) => {
      const error = componentSearchFailure(verb, thrown)

      expect([error.code, error.cause]).toEqual(["runtime-error", thrown])
      expect(error.message).toMatch(new RegExp(`^Internal error while ${doing} components: `))
      expect(error.message).toContain("This is a bug in Aburi")
    },
  )

  it("reports an IO failure as the machine's, under the search's own words", () => {
    const thrown = Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" })

    const error = componentSearchFailure("resolve", thrown)

    expect([error.code, error.message]).toEqual([
      "runtime-error",
      "Failed to resolve components: EACCES: permission denied",
    ])
  })
})
