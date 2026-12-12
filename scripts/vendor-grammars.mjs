import { createHash } from "node:crypto"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex")

async function readIfPresent(path) {
  try {
    return await readFile(path)
  } catch (error) {
    if (error.code === "ENOENT") return null
    throw new Error(
      `copy-grammars: cannot read ${path} (${error.code}). Remove ${dirname(path)} and re-run the build.`,
      { cause: error },
    )
  }
}

async function writeIfChanged(destination, content) {
  const existing = await readIfPresent(destination)
  if (existing !== null && digest(existing) === digest(content)) return false
  const temporary = `${destination}.${process.pid}.tmp`
  await writeFile(temporary, content)
  await rename(temporary, destination)
  return true
}

async function buildNotice(require, packageName, grammars) {
  const { version } = require("@vscode/tree-sitter-wasm/package.json")
  const { registrations } = require("@vscode/tree-sitter-wasm/cgmanifest.json")
  const licence = await readFile(require.resolve("@vscode/tree-sitter-wasm/LICENSE"), "utf8")

  const registered = registrations.map((entry) => {
    const { name, repositoryUrl, commitHash } = entry.component.git
    return `  ${name} ${entry.version} (${entry.license}) — ${repositoryUrl} @ ${commitHash}`
  })

  return `${[
    "The .wasm files in this directory are prebuilt tree-sitter grammars, copied verbatim",
    `from @vscode/tree-sitter-wasm@${version} at build time by scripts/copy-grammars.mjs.`,
    "They are not Aburi sources.",
    "",
    ...grammars.map((name) => `  ${name}`),
    "",
    "Upstream: https://github.com/microsoft/vscode-tree-sitter-wasm",
    "",
    "That package's cgmanifest.json registers the following component for the binaries it",
    "ships:",
    "",
    ...registered,
    "",
    "The grammar projects themselves are not separately registered there and their own",
    "licence texts are not in that tarball. The licence reproduced below is therefore",
    "@vscode/tree-sitter-wasm's own, exactly as a consumer received it before Aburi began",
    "redistributing these binaries.",
    "",
    `Regenerate with \`pnpm --filter ${packageName} build\`; bump the grammars by`,
    "bumping the @vscode/tree-sitter-wasm devDependency.",
    "",
    "--- @vscode/tree-sitter-wasm LICENSE ---",
    "",
    licence.trimEnd(),
  ].join("\n")}\n`
}

/**
 * The vendoring step of a language package whose `scripts/copy-grammars.mjs` is `scriptUrl`: the
 * grammars it names, copied from that package's own @vscode/tree-sitter-wasm devDependency into
 * its `wasm/` with a NOTICE. Vitest's globalSetup calls `vendor` with a context of its own, so it
 * takes no destination; the build runs the script, which may name one.
 */
export function grammarVendor(scriptUrl, grammars) {
  const packageDir = dirname(dirname(fileURLToPath(scriptUrl)))
  const require = createRequire(join(packageDir, "package.json"))
  const { name: packageName } = require("./package.json")

  async function vendorInto(destination) {
    await mkdir(destination, { recursive: true })
    const written = await Promise.all(
      grammars.map(async (name) => {
        const source = await readFile(require.resolve(`@vscode/tree-sitter-wasm/wasm/${name}`))
        return writeIfChanged(join(destination, name), source)
      }),
    )
    const notice = await buildNotice(require, packageName, grammars)
    const noticeWritten = await writeIfChanged(join(destination, "NOTICE"), notice)

    const count = written.filter(Boolean).length
    const shown = relative(process.cwd(), destination) || "."
    console.log(
      count === 0 && !noticeWritten
        ? `${shown} already holds the ${grammars.length} tree-sitter grammar(s)`
        : `vendored ${count} tree-sitter grammar(s)${noticeWritten ? " and NOTICE" : ""} into ${shown}`,
    )
  }

  return {
    vendor: () => vendorInto(join(packageDir, "wasm")),
    async runAsScript() {
      if (process.argv[1] === undefined) return
      if (scriptUrl !== pathToFileURL(process.argv[1]).href) return
      const [destination] = process.argv.slice(2)
      await vendorInto(destination === undefined ? join(packageDir, "wasm") : resolve(destination))
    },
  }
}
