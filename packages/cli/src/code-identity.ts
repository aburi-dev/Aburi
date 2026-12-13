import { createHash } from "node:crypto"
import { readdir, readFile, realpath, stat } from "node:fs/promises"
import { createRequire } from "node:module"
import { dirname, extname, isAbsolute, join, relative, sep } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { compareCodeUnit, errorCode } from "@aburi/core"
import { moduleResolve } from "import-meta-resolve"
import { CliError } from "./errors"
import { readGeneratorInfo } from "./generator-info"
import { importConditions, installedPackage } from "./plugin-loader"

/** What each piece of the code that extracts read as when this process first named it. */
const loaded = new Map<string, Promise<string>>()

/**
 * Names the code that extracts a scan's files: this CLI's version, and the code of this CLI and of
 * each plugin module with what it imports. Code is named by its package and content, never by
 * where it is installed, so a build, an edit or an install of any of it reads no extraction
 * another kept, and the same code installed elsewhere reads them all. Each piece is named as this
 * process first read it, which is the code it runs.
 */
export async function codeIdentity(pluginModules: Iterable<string>): Promise<string> {
  const codes = await Promise.all(piecesOf(pluginModules).map(loadedCode))
  const hash = createHash("sha256").update((await readGeneratorInfo()).version)
  for (const code of [...new Set(codes)].sort(compareCodeUnit)) hash.update(`\0${code}`)
  return hash.digest("hex")
}

/**
 * Whether any piece of the code {@link codeIdentity} names for these modules reads otherwise on
 * disk now than when this process first named it. A piece named for the first time is named now,
 * and so reads as it was loaded.
 */
export async function codeChangedSinceLoaded(pluginModules: Iterable<string>): Promise<boolean> {
  const changed = await Promise.all(
    piecesOf(pluginModules).map(async (piece) => {
      const then = loaded.get(piece.key)
      if (then === undefined) {
        await loadedCode(piece)
        return false
      }
      const [before, now] = await Promise.all([then, piece.read()])
      return before !== now
    }),
  )
  return changed.includes(true)
}

/** The CLI's own code, and each plugin module with what it imports. */
interface CodePiece {
  readonly key: string
  read(): Promise<string>
}

function piecesOf(pluginModules: Iterable<string>): CodePiece[] {
  const own = dirname(fileURLToPath(import.meta.url))
  return [
    { key: `cli\0${own}`, read: () => digestOf((walk) => walk.ownCode(own)) },
    ...[...new Set(pluginModules)].map((module) => ({
      key: `plugin\0${module}`,
      read: () => digestOf((walk) => walk.module(module)),
    })),
  ]
}

function loadedCode(piece: CodePiece): Promise<string> {
  const named = loaded.get(piece.key)
  if (named !== undefined) return named
  const read = piece.read()
  loaded.set(piece.key, read)
  // A read that failed says how the disk was at that moment, such as part way through a build.
  void read.catch(() => {
    if (loaded.get(piece.key) === read) loaded.delete(piece.key)
  })
  return read
}

async function digestOf(visit: (walk: CodeWalk) => Promise<void>): Promise<string> {
  const walk = new CodeWalk()
  await visit(walk)
  const hash = createHash("sha256")
  for (const line of walk.lines()) hash.update(`\0${line}`)
  return hash.digest("hex")
}

export class CodeChangedError extends CliError {
  constructor() {
    super(
      "The code that extracts the files changed since aburi watch loaded it: a plugin, or Aburi " +
        "itself, was edited, rebuilt or reinstalled, and a running process cannot load it again. " +
        "Start aburi watch again to scan with it.",
      "runtime-error",
    )
    this.name = "CodeChangedError"
  }
}

/** The package a file is named under: the nearest directory above it whose manifest has a name. */
interface Owner {
  readonly root: string
  readonly name: string
  readonly manifest: Readonly<Record<string, unknown>>
  /** Inside a `node_modules` directory, as a package manager put it there. */
  readonly installed: boolean
}

const SCRIPT_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx"])

// Read off the text, so a module in any syntax Node loads is followed. A string the patterns take
// for a specifier that is none resolves to nothing, or at worst adds a file to the identity.
const IMPORTED = /\b(?:from|import)\s*\(?\s*(["'`])([^"'`\r\n]+)\1/g
const RESOLVED = /\bimport\.meta\.resolve\s*\(\s*(["'`])([^"'`\r\n]+)\1/g
const REQUIRED = /\brequire(?:\.resolve)?\s*\(\s*(["'`])([^"'`\r\n]+)\1/g
const ASSET = /\bnew\s+URL\s*\(\s*(["'`])([^"'`\r\n]+)\1\s*,\s*import\.meta\.url\s*\)/g

/** What the manifest of a package outside `node_modules` decides about how its files load. */
const LOADING_FIELDS = ["type", "main", "exports", "imports"]

class CodeWalk {
  readonly #lines = new Set<string>()
  readonly #files = new Set<string>()
  readonly #packages = new Set<string>()
  readonly #shipped = new Set<string>()
  readonly #owners = new Map<string, Promise<Owner | null>>()

  lines(): string[] {
    return [...this.#lines].sort(compareCodeUnit)
  }

  /** The CLI's own code: the directory its modules load from, chunks and worker scripts with them. */
  async ownCode(directory: string): Promise<void> {
    const owner = await this.#owner(directory)
    if (owner?.installed === true) {
      await this.#shippedFiles(owner)
      return
    }
    for (const file of await filesUnder(directory)) await this.#local(file)
  }

  async module(path: string): Promise<void> {
    const file = await realpath(path)
    const owner = await this.#owner(dirname(file))
    if (owner?.installed === true) await this.#shippedFiles(owner)
    else await this.#local(file)
  }

  async #reach(path: string): Promise<void> {
    const file = await existingFile(path)
    if (file === null) return
    const owner = await this.#owner(dirname(file))
    if (owner?.installed === true) await this.#installed(owner)
    else await this.#local(file)
  }

  // Code outside every installed package can change under one version, so it is named by its
  // content, and what it loads is followed.
  async #local(file: string): Promise<void> {
    if (this.#files.has(file)) return
    this.#files.add(file)
    const bytes = await readFile(file)
    const owner = await this.#owner(dirname(file))
    this.#lines.add(`file\0${placeOf(file, owner)}\0${digest(bytes)}`)
    if (owner !== null) {
      const loading = LOADING_FIELDS.map((field) => owner.manifest[field] ?? null)
      this.#lines.add(`loads\0${owner.name}\0${stableJson(loading)}`)
    }
    if (!SCRIPT_EXTENSIONS.has(extname(file))) return
    for (const target of referencedFiles(bytes.toString("utf8"), file)) await this.#reach(target)
  }

  // A plugin's own package is read whole wherever it is installed, so one edited in place reads
  // as other code.
  async #shippedFiles(owner: Owner): Promise<void> {
    if (!this.#shipped.has(owner.root)) {
      this.#shipped.add(owner.root)
      for (const file of await filesUnder(owner.root)) {
        this.#lines.add(`file\0${placeOf(file, owner)}\0${digest(await readFile(file))}`)
      }
    }
    await this.#installed(owner)
  }

  // An installed dependency is what its version was published as, and so are the ones it brings.
  async #installed(owner: Owner): Promise<void> {
    if (this.#packages.has(owner.root)) return
    this.#packages.add(owner.root)
    const version = owner.manifest.version
    this.#lines.add(
      `package\0${owner.name}\0${typeof version === "string" ? version : stableJson(owner.manifest)}`,
    )
    for (const name of runtimeDependencies(owner.manifest)) {
      const directory = installedPackage(name, owner.root)
      // An optional dependency left out, or a peer the workspace does not install.
      if (directory === null) continue
      const root = await realpath(directory)
      const dependency = await this.#owner(root)
      if (dependency === null) continue
      if (dependency.installed) await this.#installed(dependency)
      else for (const entry of entryPoints(dependency)) await this.#reach(entry)
    }
  }

  #owner(directory: string): Promise<Owner | null> {
    let owner = this.#owners.get(directory)
    if (owner === undefined) {
      owner = this.#ownerAt(directory)
      this.#owners.set(directory, owner)
    }
    return owner
  }

  // A manifest without a name, such as a `{"type":"module"}` beside a build's ES modules, marks
  // no package: the search goes on above it.
  async #ownerAt(directory: string): Promise<Owner | null> {
    const manifest = await readManifest(join(directory, "package.json"))
    if (manifest !== null && typeof manifest.name === "string") {
      const installed = directory.split(sep).includes("node_modules")
      return { root: directory, name: manifest.name, manifest, installed }
    }
    const parent = dirname(directory)
    return parent === directory ? null : this.#owner(parent)
  }
}

/** Where a file sits, as the same file reads wherever its package is installed. */
function placeOf(file: string, owner: Owner | null): string {
  if (owner === null) return file
  return `${owner.name}/${relative(owner.root, file).split(sep).join("/")}`
}

function referencedFiles(text: string, file: string): string[] {
  const parent = pathToFileURL(file)
  const found: string[] = []
  const take = (url: URL | null): void => {
    if (url?.protocol === "file:") found.push(fileURLToPath(url))
  }
  for (const [, , specifier = ""] of text.matchAll(IMPORTED))
    take(resolvedImport(specifier, parent))
  for (const [, , specifier = ""] of text.matchAll(RESOLVED))
    take(resolvedImport(specifier, parent))
  for (const [, , specifier = ""] of text.matchAll(ASSET)) {
    take(URL.canParse(specifier, parent) ? new URL(specifier, parent) : null)
  }
  const require = createRequire(parent)
  for (const [, , specifier = ""] of text.matchAll(REQUIRED)) {
    const path = resolvedRequire(require, specifier)
    if (path !== null) found.push(path)
  }
  return found
}

function resolvedImport(specifier: string, parent: URL): URL | null {
  try {
    return moduleResolve(specifier, parent, importConditions())
  } catch {
    return null
  }
}

function resolvedRequire(require: NodeJS.Require, specifier: string): string | null {
  try {
    const path = require.resolve(specifier)
    // A builtin resolves to its own name.
    return isAbsolute(path) ? path : null
  } catch {
    return null
  }
}

function runtimeDependencies(manifest: Readonly<Record<string, unknown>>): string[] {
  const names = new Set<string>()
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
    const listed = manifest[field]
    if (typeof listed === "object" && listed !== null) {
      for (const name of Object.keys(listed)) names.add(name)
    }
  }
  return [...names].sort(compareCodeUnit)
}

/** Every file a manifest names as a way into its package. */
function entryPoints(owner: Owner): string[] {
  const targets: string[] = []
  const collect = (value: unknown): void => {
    if (typeof value === "string") {
      if (value.startsWith("./") || !value.includes(":")) targets.push(join(owner.root, value))
    } else if (typeof value === "object" && value !== null) {
      for (const inner of Object.values(value)) collect(inner)
    }
  }
  for (const field of ["main", "module", "exports", "imports", "bin"])
    collect(owner.manifest[field])
  return targets.length > 0 ? targets : [join(owner.root, "index.js")]
}

async function readManifest(path: string): Promise<Readonly<Record<string, unknown>> | null> {
  let text: string
  try {
    text = await readFile(path, "utf8")
  } catch (error) {
    // Node's search for a package scope passes over each of these.
    const code = errorCode(error)
    if (code === "ENOENT" || code === "ENOTDIR" || code === "EISDIR") return null
    throw error
  }
  try {
    const manifest: unknown = JSON.parse(text)
    return typeof manifest === "object" && manifest !== null && !Array.isArray(manifest)
      ? (manifest as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

/** The file's real path, or null where no file is there. */
async function existingFile(path: string): Promise<string | null> {
  try {
    return (await stat(path)).isFile() ? await realpath(path) : null
  } catch (error) {
    const code = errorCode(error)
    if (code === "ENOENT" || code === "ENOTDIR") return null
    throw error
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

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex")
}

/** JSON whose objects list their keys in one order, so equal values give equal text. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) => {
    if (typeof inner !== "object" || inner === null || Array.isArray(inner)) return inner
    return Object.fromEntries(Object.entries(inner).sort(([a], [b]) => compareCodeUnit(a, b)))
  })
}
