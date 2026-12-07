import { join } from "node:path"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { codeIdentity } from "../src/code-identity"
import { writeFileAt } from "./workspace"

const workspace = useScratchWorkspace("code-identity")

type Files = Readonly<Record<string, string>>

/** A plugin kept in the workspace, at its package's root, with a module and an asset beside it. */
const LOCAL: Files = {
  "package.json": '{"name":"app","type":"module"}',
  "aburi-plugin.mjs":
    'import { rules } from "./lib/rules.mjs"\nimport { grammar } from "./lib/grammar.mjs"\nexport default { rules, grammar }\n',
  "lib/rules.mjs": "export const rules = [1]\n",
  "lib/grammar.mjs": 'export const grammar = new URL("../wasm/grammar.wasm", import.meta.url)\n',
  "wasm/grammar.wasm": "one",
}
const LOCAL_MODULE = "aburi-plugin.mjs"

/** A plugin installed as a package, its module beside a manifest that names no package. */
const INSTALLED: Files = {
  "node_modules/aburi-plugin-x/package.json":
    '{"name":"aburi-plugin-x","version":"1.0.0","dependencies":{"dep":"^1.0.0"}}',
  "node_modules/aburi-plugin-x/dist/esm/package.json": '{"type":"module"}',
  "node_modules/aburi-plugin-x/dist/esm/index.js": "export default {}\n",
  "node_modules/aburi-plugin-x/wasm/grammar.wasm": "one",
  "node_modules/dep/package.json": '{"name":"dep","version":"1.0.0"}',
  "node_modules/dep/index.js": "module.exports = 1\n",
}
const INSTALLED_MODULE = "node_modules/aburi-plugin-x/dist/esm/index.js"

async function identityOf(at: string, files: Files, module: string): Promise<string> {
  const root = join(workspace.root, at)
  for (const [path, content] of Object.entries(files)) await writeFileAt(root, path, content)
  return codeIdentity([join(root, module)])
}

describe("codeIdentity", () => {
  it.each<[string, Files, string]>([
    ["kept in the workspace", LOCAL, LOCAL_MODULE],
    ["installed as a package", INSTALLED, INSTALLED_MODULE],
  ])("is the same for a plugin %s wherever its code is", async (_case, files, module) => {
    expect(await identityOf("one", files, module)).toBe(await identityOf("two", files, module))
  })

  it.each<[string, Files, string, Files]>([
    [
      "a module a plugin in the workspace imports",
      LOCAL,
      LOCAL_MODULE,
      { "lib/rules.mjs": "export const rules = [2]\n" },
    ],
    [
      "an asset a module it imports locates beside itself",
      LOCAL,
      LOCAL_MODULE,
      { "wasm/grammar.wasm": "two" },
    ],
    [
      "how the package it sits in loads its files",
      LOCAL,
      LOCAL_MODULE,
      { "package.json": '{"name":"app","type":"commonjs"}' },
    ],
    [
      "a file of an installed plugin's package beyond the manifest nearest its module",
      INSTALLED,
      INSTALLED_MODULE,
      { "node_modules/aburi-plugin-x/wasm/grammar.wasm": "two" },
    ],
    [
      "the version of a package an installed plugin depends on",
      INSTALLED,
      INSTALLED_MODULE,
      { "node_modules/dep/package.json": '{"name":"dep","version":"1.0.1"}' },
    ],
  ])("changes with %s", async (_case, files, module, edit) => {
    expect(await identityOf("before", files, module)).not.toBe(
      await identityOf("after", { ...files, ...edit }, module),
    )
  })

  it("reads the code again after a read that failed", async () => {
    const module = join(workspace.root, "late", LOCAL_MODULE)
    await expect(codeIdentity([module])).rejects.toThrow()

    await identityOf("late", LOCAL, LOCAL_MODULE)

    await expect(codeIdentity([module])).resolves.toMatch(/^[0-9a-f]{64}$/)
  })
})
