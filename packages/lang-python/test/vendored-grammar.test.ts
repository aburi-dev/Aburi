import { execFile } from "node:child_process"
import { readdir, readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { useScratchWorkspace } from "@aburi/test-support"
import { expect, it } from "vitest"

const run = promisify(execFile)
const require = createRequire(import.meta.url)

const SCRIPT = fileURLToPath(new URL("../scripts/copy-grammars.mjs", import.meta.url))
const GRAMMAR = "tree-sitter-python.wasm"

const workspace = useScratchWorkspace("python-vendored-grammar")

it("vendors the Python grammar byte for byte as upstream ships it, with a NOTICE naming the upstream", async () => {
  const destination = join(workspace.root, "wasm")
  const { version } = require("@vscode/tree-sitter-wasm/package.json") as { version: string }

  await run(process.execPath, [SCRIPT, destination])

  expect((await readdir(destination)).sort()).toEqual(["NOTICE", GRAMMAR])
  const [vendored, shipped] = await Promise.all([
    readFile(join(destination, GRAMMAR)),
    readFile(require.resolve(`@vscode/tree-sitter-wasm/wasm/${GRAMMAR}`)),
  ])
  expect(vendored.equals(shipped)).toBe(true)
  expect(await readFile(join(destination, "NOTICE"), "utf8")).toContain(
    `@vscode/tree-sitter-wasm@${version}`,
  )
})
