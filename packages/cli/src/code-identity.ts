import { createHash } from "node:crypto"
import { readdir, readFile, stat } from "node:fs/promises"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { compareCodeUnit } from "@aburi/core"
import { resolve as resolveModule } from "import-meta-resolve"
import { readGeneratorInfo } from "./generator-info"

/** The packages a scan runs besides its plugins, each read where this CLI imports it from. */
const SCAN_PACKAGES = ["@aburi/core", "@aburi/types", "@aburi/plugin-registry", "@aburi/config"]

const digests = new Map<string, Promise<string>>()

/**
 * Names the code that extracts a scan's files: this CLI's version, and the files of this CLI, the
 * packages it scans with and each plugin module, so a build or an install of any of them reads
 * no extraction another kept.
 */
export async function codeIdentity(pluginModules: Iterable<string>): Promise<string> {
  const modules = [
    fileURLToPath(import.meta.url),
    ...SCAN_PACKAGES.map((name) => fileURLToPath(resolveModule(name, import.meta.url))),
    ...pluginModules,
  ]
  const hash = createHash("sha256").update((await readGeneratorInfo()).version)
  for (const module of modules) hash.update(`\0${module}\0${await moduleDigest(module)}`)
  return hash.digest("hex")
}

function moduleDigest(module: string): Promise<string> {
  let digest = digests.get(module)
  if (digest === undefined) {
    digest = digestCode(module)
    digests.set(module, digest)
  }
  return digest
}

// A module's code is the files beside it, which its chunks and assets are; a module at its
// package's root is read alone, since beside it lies everything else the package holds.
async function digestCode(module: string): Promise<string> {
  const directory = dirname(module)
  const root = await packageRoot(directory)
  const files = directory === root ? [module] : await filesUnder(directory)
  const hash = createHash("sha256")
  if (root !== null) hash.update(await readFile(join(root, "package.json")))
  for (const file of files) {
    hash.update(`\0${relative(directory, file)}\0`)
    hash.update(await readFile(file))
  }
  return hash.digest("hex")
}

async function packageRoot(from: string): Promise<string | null> {
  for (let directory = from; ; directory = dirname(directory)) {
    if (await isFile(join(directory, "package.json"))) return directory
    if (dirname(directory) === directory) return null
  }
}

async function filesUnder(directory: string): Promise<string[]> {
  const files: string[] = []
  const entries = await readdir(directory, { withFileTypes: true })
  entries.sort((a, b) => compareCodeUnit(a.name, b.name))
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue
    const path = join(directory, entry.name)
    if (entry.isDirectory()) files.push(...(await filesUnder(path)))
    else if (entry.isFile()) files.push(path)
  }
  return files
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}
