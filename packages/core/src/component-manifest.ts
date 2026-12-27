import { basename, join } from "node:path"
import { CORE_FRAMEWORK_DETECTION, type VocabRegistry } from "@aburi/types"
import { toNfc } from "./codepoints"
import { isRecord } from "./collections"
import type { DeclaredName } from "./component-id"
import { unnameableSite } from "./id"
import { compareCodeUnit } from "./order"
import { blockedTargets, exportsTargets, subpathGlobs } from "./package-exports"
import { parseManifestJson, readManifestText } from "./workspace-fs"

/** A dependency a `package.json` names → the framework id detection records for that package. */
export type FrameworkDetectionTable = ReadonlyMap<string, string>

/** Every framework id Aburi's own table can record. */
export const DETECTED_FRAMEWORKS: ReadonlySet<string> = new Set(CORE_FRAMEWORK_DETECTION.values())

/** The frameworks a recorded one is built on, which a package may get from a manifest above it. */
export const CORE_IMPLIED_FRAMEWORKS: ReadonlyMap<string, readonly string[]> = new Map([
  ["nextjs", ["react"]],
  ["nuxt", ["vue", "nitro"]],
  ["react-router", ["react"]],
  ["remix", ["react"]],
  ["sveltekit", ["svelte"]],
])

/** Aburi's own table, then each dependency a registered plugin adds, in registration order. */
export function frameworkDetectionTable(
  registry: Pick<VocabRegistry, "listFrameworkDetection">,
): FrameworkDetectionTable {
  const table = new Map(CORE_FRAMEWORK_DETECTION)
  for (const { dependency, framework } of registry.listFrameworkDetection()) {
    if (!table.has(dependency)) table.set(dependency, framework)
  }
  return table
}

/** What detection can record, and what a recorded framework is built on, for one registry. */
export interface FrameworkEvidence {
  readonly detected: ReadonlySet<string>
  readonly implied: ReadonlyMap<string, readonly string[]>
  /** What only a language's own manifests record, which say nothing of a `package.json`'s. */
  readonly ofLanguages: ReadonlySet<string>
}

export function frameworkEvidence(
  registry: Pick<VocabRegistry, "listFrameworkDetection" | "listPlugins">,
): FrameworkEvidence {
  const entries = registry.listFrameworkDetection()
  const implied = new Map<string, Set<string>>()
  for (const [framework, bases] of CORE_IMPLIED_FRAMEWORKS) implied.set(framework, new Set(bases))
  for (const { framework, implies } of entries) {
    if (implies.length === 0) continue
    const known = implied.get(framework)
    if (known === undefined) implied.set(framework, new Set(implies))
    else for (const base of implies) known.add(base)
  }
  const detected = new Set([
    ...CORE_FRAMEWORK_DETECTION.values(),
    ...entries.map((e) => e.framework),
  ])
  const ofLanguages = registry
    .listPlugins()
    .flatMap(({ provides }) => provides.workspaceDetectors ?? [])
    .flatMap(({ frameworks = [] }) => frameworks.filter((framework) => !detected.has(framework)))
  return {
    detected,
    implied: new Map([...implied].map(([framework, bases]) => [framework, [...bases]])),
    ofLanguages: new Set(ofLanguages),
  }
}

export const NPM_MANIFEST = "package.json"

const NX_MANIFEST = "project.json"

const MANIFEST_PRIORITY: readonly string[] = [
  NPM_MANIFEST,
  NX_MANIFEST,
  "Cargo.toml",
  "pyproject.toml",
  "go.mod",
]

/** The manifests whose name Aburi reads itself: the JSON its own detectors report. */
const SELF_READ_MANIFESTS: ReadonlySet<string> = new Set([NPM_MANIFEST, NX_MANIFEST])

/** A manifest a detector reported for a candidate directory. */
export interface ManifestSource {
  /** Absolute. */
  path: string
  /** The tool whose detector reported it. */
  tool: string
  /** The name the detector read from it; absent where it read none. */
  name?: string
}

function compareSources(a: ManifestSource, b: ManifestSource): number {
  const kindA = basename(a.path)
  const kindB = basename(b.path)
  return (
    manifestRank(kindA) - manifestRank(kindB) ||
    compareCodeUnit(kindA, kindB) ||
    compareCodeUnit(a.path, b.path) ||
    compareCodeUnit(a.tool, b.tool) ||
    compareCodeUnit(a.name ?? "", b.name ?? "")
  )
}

function manifestRank(kind: string): number {
  const rank = MANIFEST_PRIORITY.indexOf(kind)
  return rank < 0 ? MANIFEST_PRIORITY.length : rank
}

/** The `package.json` directly in `absoluteRoot`, read whether or not a detector reported it. */
export async function readNpmManifest(absoluteRoot: string): Promise<NpmManifest | null> {
  // Its fields are read as unknown wherever they are used, so the parse is typed as the npm shape.
  return readJsonManifest(join(absoluteRoot, NPM_MANIFEST))
}

/**
 * The names a candidate directory's manifests declare, in the order its id and name are taken from:
 * its own `package.json` first, then each source by file name, path and tool.
 */
export async function declaredNamesOf(
  absoluteRoot: string,
  npmManifest: ManifestIdentity | null,
  sources: readonly ManifestSource[],
): Promise<DeclaredName[]> {
  const ownManifest = join(absoluteRoot, NPM_MANIFEST)
  const ordered = [...sources].sort(compareSources)
  const identityOf = async (source: ManifestSource): Promise<ManifestIdentity | null> => {
    if (source.name !== undefined) return { name: source.name }
    if (source.path === ownManifest) return npmManifest
    return SELF_READ_MANIFESTS.has(basename(source.path)) ? readJsonManifest(source.path) : null
  }
  // Which read fails first is timing, so the failure reported is the first source's.
  const settled = await Promise.allSettled(
    ordered.map(async (source) => ({
      identity: await identityOf(source),
      manifest: basename(source.path),
    })),
  )
  const identities = settled.map((outcome) => {
    if (outcome.status === "rejected") throw outcome.reason
    return outcome.value
  })
  return declaredNames([{ identity: npmManifest, manifest: NPM_MANIFEST }, ...identities])
}

function declaredNames(
  manifests: readonly { identity: ManifestIdentity | null; manifest: string }[],
): DeclaredName[] {
  const names: DeclaredName[] = []
  for (const { identity, manifest } of manifests) {
    const name = identity?.name
    if (typeof name === "string" && name.length > 0) names.push({ name, manifest })
  }
  return names
}

/** A `package.json#name` and the workspace-relative root whose manifest declares it. */
export interface WorkspacePackage {
  name: string
  root: string
  /** Absent when the manifest names no entry point. */
  entry?: PackageEntryFields
}

/** The fields of a package's `package.json` that say which file an import of it by name loads. */
export interface PackageEntryFields {
  exports?: unknown
  main?: unknown
  module?: unknown
  types?: unknown
  typings?: unknown
}

const ENTRY_FIELDS = ["exports", "main", "module", "types", "typings"] as const

/**
 * The package a bare specifier imports: `@scope/name` for a scoped one, otherwise its first segment.
 * `null` for one no package can be named by: a subpath import (`#x`), private to the importing
 * package, and a bundler's alias spelled with an empty scope (`@/x`) or a `~`.
 */
export function packageName(specifier: string): string | null {
  const [first, second] = specifier.split("/")
  if (first === undefined || first.length === 0) return null
  if (first.startsWith("#") || first === "@" || first.startsWith("~")) return null
  if (!first.startsWith("@")) return first
  if (second === undefined || second.length === 0) return null
  return `${first}/${second}`
}

export async function readWorkspacePackages(
  workspaceRoot: string,
  roots: readonly string[],
): Promise<WorkspacePackage[]> {
  const unique = [...new Set(roots)].sort(compareCodeUnit)
  // Which read fails first is timing, so the failure reported is the first root's.
  const settled = await Promise.allSettled(
    unique.map(async (root) => ({
      root,
      manifest: await readJsonManifest(join(workspaceRoot, root, NPM_MANIFEST)),
    })),
  )
  return settled.flatMap((outcome) => {
    if (outcome.status === "rejected") throw outcome.reason
    const { root, manifest } = outcome.value
    const name: unknown = manifest?.name
    if (typeof name !== "string" || name.length === 0) return []
    const entry = entryFieldsOf(manifest ?? {})
    return [entry === null ? { name, root } : { name, root, entry }]
  })
}

function entryFieldsOf(manifest: PackageEntryFields): PackageEntryFields | null {
  const entry: PackageEntryFields = {}
  for (const field of ENTRY_FIELDS) {
    if (manifest[field] !== undefined) entry[field] = manifest[field]
  }
  return Object.keys(entry).length === 0 ? null : entry
}

export interface ManifestIdentity {
  name?: string
}

export interface NpmManifest extends ManifestIdentity {
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  exports?: unknown
  main?: string
  module?: string
  types?: string
  typings?: string
}

async function readJsonManifest(path: string): Promise<Readonly<Record<string, unknown>> | null> {
  const raw = await readManifestText(path)
  if (raw === null) return null
  const parsed = parseManifestJson(raw, path)
  return isRecord(parsed) ? parsed : null
}

const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const

/** Every package a manifest names in one of its dependency fields. */
export function dependencyNamesOf(manifest: NpmManifest | null): Set<string> {
  const names = new Set<string>()
  for (const field of DEPENDENCY_FIELDS) {
    const block: unknown = manifest?.[field]
    if (isRecord(block)) for (const name of Object.keys(block)) names.add(name)
  }
  return names
}

// A range that leads to a directory, which may be one of the workspace's own.
const DIRECTORY_RANGE = /^(?:workspace|link|portal|file):/

/**
 * The packages a manifest's dependency fields let its files import from outside the workspace,
 * sorted: each it names, but by a range that leads to a directory, and the package whose types an
 * `@types` one declares.
 */
export function importableDependenciesOf(manifest: NpmManifest | null): string[] {
  const names = new Set<string>()
  for (const field of DEPENDENCY_FIELDS) {
    const block: unknown = manifest?.[field]
    if (!isRecord(block)) continue
    for (const [name, range] of Object.entries(block)) {
      if (typeof range === "string" && DIRECTORY_RANGE.test(range)) continue
      names.add(name)
      const typed = packageTypedBy(name)
      if (typed !== null) names.add(typed)
    }
  }
  return [...names].sort(compareCodeUnit)
}

// DefinitelyTyped publishes `@scope/name`'s types as `@types/scope__name`.
function packageTypedBy(name: string): string | null {
  const [scope, typed] = name.split("/")
  if (scope !== "@types" || typed === undefined || typed.length === 0) return null
  const [first = typed, second] = typed.split("__")
  return second === undefined ? first : `@${first}/${second}`
}

export function collectFrameworks(
  manifest: NpmManifest | null,
  table: FrameworkDetectionTable,
): string[] {
  return frameworksSignalledBy(dependencyNamesOf(manifest), table)
}

/** The frameworks detection records for a package that depends on `names`, sorted. */
export function frameworksSignalledBy(
  names: ReadonlySet<string>,
  table: FrameworkDetectionTable,
): string[] {
  const out = new Set<string>()
  for (const [dep, framework] of table) {
    if (names.has(dep)) out.add(framework)
  }
  return [...out].sort(compareCodeUnit)
}

export type IgnoredPublicApiReason =
  | "package-directory"
  | "directory"
  | "absolute-path"
  | "parent-segment"
  | "drive-shaped-name"
  | "unspellable-name"

/** A string `package.json` value that gives no `publicApi` entry. */
export interface IgnoredPublicApiValue {
  /** `main`, `module`, `types`, `typings`, or the place in `exports`: `exports["./lib/"]`. */
  field: string
  value: string
  reason: IgnoredPublicApiReason
}

export interface PublicApi {
  /** Workspace-relative, sorted. */
  entries: string[]
  ignored: IgnoredPublicApiValue[]
}

const TOP_LEVEL_PATH_FIELDS: ReadonlySet<string> = new Set(["main", "module", "types", "typings"])

export function collectPublicApi(manifest: NpmManifest | null, root: string): PublicApi {
  const found = new Set<string>()
  const ignored: IgnoredPublicApiValue[] = []
  const fromRoot = (path: string): string => (root === "." ? path : `${root}/${path}`)
  const take = (
    field: string,
    raw: unknown,
    entriesOf: (path: string) => readonly string[],
  ): void => {
    if (typeof raw !== "string") return
    const outcome = normalizePackagePath(raw)
    if (typeof outcome === "string")
      for (const entry of entriesOf(outcome)) found.add(fromRoot(entry))
    else ignored.push({ field, value: raw, reason: outcome.reason })
  }
  // The manifest's own key order, so what is ignored is said in the order the file reads.
  for (const [field, raw] of Object.entries(manifest ?? {})) {
    if (TOP_LEVEL_PATH_FIELDS.has(field)) take(field, raw, wholePath)
    if (field !== "exports") continue
    const targets = exportsTargets(raw)
    for (const { field: at, value, subpath } of targets) {
      take(at, value, subpath.includes("*") ? subpathGlobs : wholePath)
    }
    for (const target of blockedTargets(targets)) {
      const path = normalizePackagePath(target)
      if (typeof path !== "string") continue
      for (const glob of subpathGlobs(path)) found.add(`!${fromRoot(glob)}`)
    }
  }
  return { entries: [...found].sort(compareCodeUnit), ignored }
}

const wholePath = (path: string): readonly string[] => [path]

function normalizePackagePath(raw: string): string | { reason: IgnoredPublicApiReason } {
  if (raw.startsWith("/")) return { reason: "absolute-path" }
  const segments = toNfc(raw).split("/")
  const kept = segments.filter((segment) => segment.length > 0 && segment !== ".")
  if (kept.length === 0) return { reason: "package-directory" }
  const last = segments[segments.length - 1]
  if (last === "" || last === ".") return { reason: "directory" }
  const path = kept.join("/")
  const site = unnameableSite(path)
  if (site !== null) return { reason: site.reason }
  // An entry is the value's own spelling, so `./src/../index.js` is refused though it stays inside.
  if (kept.includes("..")) return { reason: "parent-segment" }
  return path
}
