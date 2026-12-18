import type { ModuleLayout } from "@aburi/types"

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

export function resolveRelativeSpecifier(input: ResolveSpecifierInput): string | null {
  const joined = joinPosix(input.fromDirectory, input.specifier)
  if (joined === null) return null

  const { extensions, directoryModule } = input.layout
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
