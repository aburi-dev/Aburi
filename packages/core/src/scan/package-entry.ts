import { type PackageEntryFields, packageName, type WorkspacePackage } from "../component-manifest"

/**
 * The workspace paths an import of a workspace package by its name can load, each to probe as a
 * relative specifier's, so `./index.js` finds `index.ts`. The scan cannot know which condition a
 * consumer resolves, so it tries every target in the order the manifest writes them.
 */
export function packageEntryPaths(pkg: WorkspacePackage, specifier: string): string[] {
  if (packageName(specifier) !== pkg.name) return []
  const subpath = `.${specifier.slice(pkg.name.length)}`
  const entry = pkg.entry ?? {}
  const leaves =
    entry.exports == null ? legacyEntries(entry, subpath) : exportedEntries(entry.exports, subpath)
  const paths: string[] = []
  for (const leaf of leaves) {
    const path = packagePath(pkg.root, leaf)
    if (path !== null && !paths.includes(path)) paths.push(path)
  }
  return paths
}

// Where a build commonly writes its output, and the directories it splits one output into by
// module format or target.
const OUTPUT_DIRECTORIES: ReadonlySet<string> = new Set(["dist", "build", "lib", "out"])
const FORMAT_DIRECTORIES: ReadonlySet<string> = new Set([
  "browser",
  "cjs",
  "commonjs",
  "es",
  "esm",
  "legacy",
  "mjs",
  "modern",
  "module",
  "node",
  "types",
])
const SOURCE_DIRECTORY = "src"
const EMITTED_EXTENSION = /(\.d\.[cm]?ts|\.[cm]?jsx?)$/

/**
 * Where the sources of `output`, a file under `root` that the package's manifest names, are
 * commonly kept, though nothing says so: with the output directory, and a format directory under
 * it, replaced by `src` and then by the package's own directory. Each is written without the
 * output's extension, which a bundler need not keep (`dist/index.mjs` from `src/index.ts`).
 */
export function builtOutputGuesses(root: string, output: string): string[] {
  const prefix = root === "." || root === "" ? "" : `${root}/`
  if (!output.startsWith(prefix)) return []
  const [first, ...rest] = output.slice(prefix.length).split("/")
  if (first === undefined || !OUTPUT_DIRECTORIES.has(first) || rest.length === 0) return []
  const written = rest.join("/")
  if (!EMITTED_EXTENSION.test(written)) return []
  const stems = [written.replace(EMITTED_EXTENSION, "")]
  const [format, ...within] = rest
  if (format !== undefined && FORMAT_DIRECTORIES.has(format) && within.length > 0) {
    stems.push(within.join("/").replace(EMITTED_EXTENSION, ""))
  }
  return [
    ...stems.map((stem) => `${prefix}${SOURCE_DIRECTORY}/${stem}`),
    ...stems.map((stem) => `${prefix}${stem}`),
  ]
}

function legacyEntries(entry: PackageEntryFields, subpath: string): string[] {
  if (subpath !== ".") return [subpath]
  const fields = [entry.main, entry.module, entry.types, entry.typings]
  return [...fields.filter((field): field is string => typeof field === "string"), "."]
}

function exportedEntries(exports: unknown, subpath: string): string[] {
  if (!isSubpathMap(exports)) return subpath === "." ? targetsOf(exports, null) : []
  const exact = exports[subpath]
  if (exact !== undefined) return targetsOf(exact, null)
  let best: { key: string; match: string } | null = null
  for (const key of Object.keys(exports)) {
    const star = key.indexOf("*")
    if (star === -1 || key.indexOf("*", star + 1) !== -1) continue
    const [prefix, suffix] = [key.slice(0, star), key.slice(star + 1)]
    if (!subpath.startsWith(prefix) || !subpath.endsWith(suffix)) continue
    if (subpath.length < key.length) continue
    // Node takes the pattern with the longest prefix, then the longest key.
    if (best !== null && comparePatterns(best.key, key) <= 0) continue
    best = { key, match: subpath.slice(prefix.length, subpath.length - suffix.length) }
  }
  return best === null ? [] : targetsOf(exports[best.key], best.match)
}

function isSubpathMap(exports: unknown): exports is Readonly<Record<string, unknown>> {
  if (typeof exports !== "object" || exports === null || Array.isArray(exports)) return false
  return Object.keys(exports).some((key) => key.startsWith("."))
}

function comparePatterns(a: string, b: string): number {
  const prefixA = a.indexOf("*")
  const prefixB = b.indexOf("*")
  if (prefixA !== prefixB) return prefixB - prefixA
  return b.length - a.length
}

function targetsOf(target: unknown, match: string | null): string[] {
  if (typeof target === "string") {
    if (!target.startsWith("./")) return []
    return [match === null ? target : target.replaceAll("*", match)]
  }
  if (Array.isArray(target)) return target.flatMap((entry) => targetsOf(entry, match))
  if (typeof target === "object" && target !== null) {
    return Object.values(target).flatMap((entry) => targetsOf(entry, match))
  }
  return []
}

function packagePath(root: string, leaf: string): string | null {
  const segments = leaf.split("/").filter((segment) => segment.length > 0 && segment !== ".")
  if (segments.includes("..")) return null
  const path = segments.join("/")
  if (root === "." || root === "") return path.length === 0 ? "." : path
  return path.length === 0 ? root : `${root}/${path}`
}
