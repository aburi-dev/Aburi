import type { DirectoryPackageLayout, ModuleLayout } from "@aburi/types"
import { compareCodeUnit } from "./order"

/** What a language that declares no `moduleLayout` is probed with: TypeScript's and JavaScript's. */
export const ECMASCRIPT_MODULE_LAYOUT: ModuleLayout = {
  extensions: ["ts", "tsx", "js", "jsx", "mts", "cts", "mjs", "cjs"],
  directoryModule: "index",
}

/** By language, how its modules are laid out; a language missing from it has the ECMAScript layout. */
export type ModuleLayouts = ReadonlyMap<string, ModuleLayout>

export function layoutOf(layouts: ModuleLayouts, language: string): ModuleLayout {
  return layouts.get(language) ?? ECMASCRIPT_MODULE_LAYOUT
}

/**
 * Whether a language's bare specifiers may name the workspace's packages, which are npm's, read
 * from `package.json`: an ECMAScript language's may. A language laying its modules out its own way
 * maps its packages through its own resolver alone.
 */
export function namesWorkspacePackages(layout: ModuleLayout): boolean {
  return layout === ECMASCRIPT_MODULE_LAYOUT
}

/**
 * The workspace-relative paths a bare specifier written in a file maps to, each probed in turn as
 * a relative specifier's path is: `paths`, which the language's build config and the manifests of
 * the workspace's packages name, then `guessed`, the sources built output they name is commonly
 * built from, which nothing the scan read vouches for.
 */
export interface MappedSpecifier {
  readonly paths: readonly string[]
  /** Absent where nothing is guessed. */
  readonly guessed?: readonly string[]
}

/** The file a specifier leads to, and whether it was reached by a guess (`MappedSpecifier`). */
export interface SpecifierTarget {
  readonly file: string
  readonly guessed: boolean
}

export function isRelativeSpecifier(specifier: string): boolean {
  return (
    specifier === "." ||
    specifier === ".." ||
    specifier.startsWith("./") ||
    specifier.startsWith("../")
  )
}

const EMITTED_EXTENSION_SOURCES: ReadonlyMap<string, readonly string[]> = new Map([
  ["js", ["ts", "tsx", "js", "jsx"]],
  ["jsx", ["tsx", "ts", "jsx", "js"]],
  ["mjs", ["mts", "mjs"]],
  ["cjs", ["cts", "cjs"]],
])

interface ResolveSpecifierInput {
  fromDirectory: string
  specifier: string
  layout: ModuleLayout
  knownFiles: ReadonlySet<string>
}

/**
 * The file a path-relative specifier leads to among the files the scan read, or null. For a
 * language whose packages are directories, that is the package's first file by code unit, which
 * stands for the package: a reader keys what it declares by the file's package (`packageKey`).
 */
export function resolveRelativeSpecifier(input: ResolveSpecifierInput): string | null {
  const joined = joinPosix(input.fromDirectory, input.specifier)
  if (joined === null) return null

  const { layout } = input
  if (isDirectoryPackage(layout)) {
    if (input.knownFiles.has(joined)) return joined
    return packageFilesIn(input.knownFiles, layout.extensions).get(joined)?.[0] ?? null
  }
  const { extensions, directoryModule } = layout
  const lastSegment = input.specifier.slice(input.specifier.lastIndexOf("/") + 1)
  const namesDirectory = lastSegment === "" || lastSegment === "." || lastSegment === ".."
  if (!namesDirectory) {
    for (const candidate of emittedExtensionSources(joined, extensions) ?? [joined]) {
      if (input.knownFiles.has(candidate)) return candidate
    }
    for (const ext of extensions) {
      const candidate = `${joined}.${ext}`
      if (input.knownFiles.has(candidate)) return candidate
    }
  }
  const indexStem = joined === "" ? directoryModule : `${joined}/${directoryModule}`
  for (const ext of extensions) {
    const candidate = `${indexStem}.${ext}`
    if (input.knownFiles.has(candidate)) return candidate
  }
  return null
}

/** Whether the layout's modules are directories: Go's packages. */
export function isDirectoryPackage(layout: ModuleLayout): layout is DirectoryPackageLayout {
  return layout.directoryPackage === true
}

/**
 * What the declarations of a file's package are keyed by: its language and directory, and the
 * package it declares apart from the directory's, written so that no file's path can spell it.
 */
export function packageKey(
  language: string,
  file: string,
  separatePackage: string | undefined,
): string {
  const directory = `${language}\0${dirname(file)}/`
  return separatePackage === undefined ? directory : `${directory}\0${separatePackage}`
}

interface PackageIndex {
  readonly size: number
  readonly byExtensions: Map<string, ReadonlyMap<string, readonly string[]>>
}

const PACKAGE_INDEXES = new WeakMap<ReadonlySet<string>, PackageIndex>()

// By directory, the files of the extensions directly in it, in code-unit order. The sets probed
// are built once per scan, so the index is kept beside the set it was read from.
function packageFilesIn(
  knownFiles: ReadonlySet<string>,
  extensions: readonly string[],
): ReadonlyMap<string, readonly string[]> {
  let index = PACKAGE_INDEXES.get(knownFiles)
  if (index === undefined || index.size !== knownFiles.size) {
    index = { size: knownFiles.size, byExtensions: new Map() }
    PACKAGE_INDEXES.set(knownFiles, index)
  }
  const key = extensions.join("\0")
  const known = index.byExtensions.get(key)
  if (known !== undefined) return known
  const byDirectory = new Map<string, string[]>()
  for (const file of knownFiles) {
    const dot = file.lastIndexOf(".")
    if (dot <= file.lastIndexOf("/") || !extensions.includes(file.slice(dot + 1))) continue
    const directory = dirname(file)
    const files = byDirectory.get(directory)
    if (files === undefined) byDirectory.set(directory, [file])
    else files.push(file)
  }
  for (const files of byDirectory.values()) files.sort(compareCodeUnit)
  index.byExtensions.set(key, byDirectory)
  return byDirectory
}

function emittedExtensionSources(joined: string, extensions: readonly string[]): string[] | null {
  const dot = joined.lastIndexOf(".")
  if (dot <= joined.lastIndexOf("/") + 1) return null
  const written = joined.slice(dot + 1)
  const sources = EMITTED_EXTENSION_SOURCES.get(written)
  if (sources === undefined) return null
  const stem = joined.slice(0, dot)
  return sources
    .filter((ext) => ext === written || extensions.includes(ext))
    .map((ext) => `${stem}.${ext}`)
}

export function dirname(posixPath: string): string {
  const idx = posixPath.lastIndexOf("/")
  if (idx < 0) return ""
  return posixPath.slice(0, idx)
}

export function joinPosix(base: string, specifier: string): string | null {
  const baseSegments = base === "" ? [] : base.split("/")
  const relSegments = specifier.split("/")
  const stack: string[] = [...baseSegments]
  for (const seg of relSegments) {
    if (seg === "" || seg === ".") continue
    if (seg === "..") {
      if (stack.length === 0) return null
      stack.pop()
      continue
    }
    stack.push(seg)
  }
  return stack.join("/")
}
