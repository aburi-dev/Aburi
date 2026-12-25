import { dirname, isAbsolute, join, posix, relative, sep } from "node:path"
import type {
  DeclaredWorkspace,
  DetectedWorkspace,
  LanguagePlugin,
  Logger,
  RelativePath,
  WorkspaceDetectionContext,
  WorkspaceDetector,
  WorkspaceManager,
  WorkspaceMember,
} from "@aburi/types"
import { parse as parseYaml } from "yaml"
import { toNfc } from "./codepoints"
import { isRecord } from "./collections"
import { CoreError } from "./errors"
import { documentPathOrViolation, type UnnameableSite, unnameableSite } from "./id"
import { silentLogger } from "./logger"
import { compareBy, compareCodeUnit } from "./order"
import { dropPatternMatcher } from "./scan/drop-patterns"
import { describeJsonType, describeThrown } from "./scan/faults"
import { openGitignoreTree } from "./scan/gitignore"
import { walk } from "./scan/walk"
import { parseManifestJson, pathExists, readManifestText } from "./workspace-fs"

export interface DetectManagersResult {
  managers: WorkspaceManager[]
  workspaces: WorkspaceCandidate[]
  unresolved: UnresolvedDeclaration[]
  unnameableRoots: UnnameableRoot[]
}

/** A manifest's package patterns, none of which named a package. */
export interface UnresolvedDeclaration {
  /** The tool whose manifest declared them, as spelled on `managers[].tool`. */
  tool: string
  manifestPath: string
  /** Every string the manifest lists, including ones the resolver drops. */
  patterns: readonly string[]
}

/** A language plugin's workspace detector, as Component detection asks it. */
export type WorkspaceDetectingPlugin = Pick<LanguagePlugin, "manifest" | "detectWorkspaces">

export interface DetectManagersOptions {
  /**
   * Whether `.gitignore` is honoured, default `true`. The nx search honours it as nx does: a
   * `project.json` it excludes is no project, and a directory it excludes is not listed.
   * Declared package patterns never read it, as pnpm and npm do not.
   */
  respectGitignore?: boolean | undefined
  /** `config.ignore`: a directory it names holds no project a search finds. */
  ignore?: readonly string[] | undefined
  /** The language plugins whose workspace detectors are asked beside Aburi's own. */
  languages?: readonly WorkspaceDetectingPlugin[] | undefined
  /** Where a detector says what it passes over; silent by default. */
  logger?: Logger | undefined
}

/** A package directory no Document path can spell, left off `managers[].roots`. */
export interface UnnameableRoot {
  tool: string
  /** The manifest of the detector that found it, as on {@link UnresolvedDeclaration}. */
  manifestPath: string
  /** As spelled on disk, which is what a rename starts from. */
  relativeRoot: string
  reason: UnnameableSite["reason"]
  unnameablePrefix: string
}

export interface WorkspaceCandidate {
  /** Workspace-root-relative POSIX path of the candidate directory. */
  relativeRoot: RelativePath
  absoluteRoot: string
  /** Tool that produced this candidate (the same path may appear once per tool). */
  managerTool: string
  /** Absolute. */
  manifestPath: string
  /** What a language plugin's detector read from the manifest, which Aburi does not read itself. */
  name?: string
  publicApi?: readonly string[]
  frameworks?: readonly string[]
  /** Set where no file declares the candidate a member: a detector's search of the tree found it. */
  searched?: true
}

interface Detector {
  /** The language plugin that answers, `null` for Aburi's own. */
  readonly plugin: string | null
  readonly declared: readonly WorkspaceDetector[]
  detect(ctx: WorkspaceDetectionContext): Promise<readonly DetectedWorkspace[]>
}

const JS_PACKAGE_MANAGERS = ["bun", "npm", "pnpm", "yarn"] as const

const CORE_DETECTORS: readonly Detector[] = [
  {
    plugin: null,
    declared: [{ tool: "pnpm", markers: ["pnpm-workspace.yaml"] }],
    detect: detectPnpm,
  },
  {
    plugin: null,
    declared: JS_PACKAGE_MANAGERS.map((tool) => ({ tool, markers: ["package.json"] })),
    detect: detectPackageJsonWorkspaces,
  },
  { plugin: null, declared: [{ tool: "turbo", markers: ["turbo.json"] }], detect: detectTurbo },
  { plugin: null, declared: [{ tool: "nx", markers: ["nx.json"] }], detect: detectNx },
]

export async function detectManagers(
  workspaceRoot: string,
  options: DetectManagersOptions = {},
): Promise<DetectManagersResult> {
  const detectors = [...CORE_DETECTORS, ...languageDetectors(options.languages ?? [])]
  const markers = markerProbe(workspaceRoot)
  const asked: AskedContext = {
    workspaceRoot,
    respectGitignore: options.respectGitignore ?? true,
    configIgnore: options.ignore ?? [],
    log: options.logger ?? silentLogger,
  }
  const searches = await Promise.allSettled(
    detectors.map((detector) => ask(detector, asked, markers)),
  )
  const answers: (readonly DetectedWorkspace[])[] = []
  const failures: unknown[] = []
  for (const search of searches) {
    if (search.status === "rejected") failures.push(search.reason)
    else answers.push(search.value)
  }
  if (failures.length > 0) throw firstFailure(failures)

  const merged = new MergedDetection(workspaceRoot)
  // Merged in the detectors' order, not their answers': what one run records never depends on timing.
  for (const answer of answers) for (const workspace of answer) merged.add(workspace)
  return merged.result()
}

// The searches run at once, so which of them fails first is timing; what the run reports is not.
function firstFailure(failures: readonly unknown[]): unknown {
  const unread = failures
    .filter(
      (failure): failure is CoreError =>
        failure instanceof CoreError && failure.code === "scan-directory-unreadable",
    )
    .sort(compareBy((failure) => failure.value ?? ""))
  return unread[0] ?? failures[0]
}

function languageDetectors(languages: readonly WorkspaceDetectingPlugin[]): Detector[] {
  return languages.flatMap((plugin) => {
    const { name, provides } = plugin.manifest
    // Own keys only, as the registry reads them: an inherited list was never checked.
    const declared = Object.hasOwn(provides, "workspaceDetectors")
      ? (provides.workspaceDetectors ?? [])
      : []
    if (declared.length === 0) return []
    const detect = plugin.detectWorkspaces
    if (typeof detect !== "function") {
      throw new CoreError(
        `Language plugin "${name}" declares workspaceDetectors and has no detectWorkspaces function to ask.`,
        { code: "workspace-detector-invalid", value: name },
      )
    }
    return [{ plugin: name, declared, detect: (ctx) => detect.call(plugin, ctx) }]
  })
}

type MarkerProbe = (marker: string) => Promise<boolean>

function markerProbe(workspaceRoot: string): MarkerProbe {
  const probed = new Map<string, Promise<boolean>>()
  return (marker) => {
    let present = probed.get(marker)
    if (present === undefined) {
      present = pathExists(join(workspaceRoot, marker))
      probed.set(marker, present)
    }
    return present
  }
}

type AskedContext = Omit<WorkspaceDetectionContext, "tools">

async function ask(
  detector: Detector,
  asked: AskedContext,
  markers: MarkerProbe,
): Promise<readonly DetectedWorkspace[]> {
  const present = await Promise.all(
    detector.declared.map(async ({ tool, markers: names, search }) => {
      if (search === true) return [tool]
      const found = await Promise.all(names.map(markers))
      return found.some(Boolean) ? [tool] : []
    }),
  )
  const tools = [...new Set(present.flat())]
  if (tools.length === 0) return []
  const ctx: WorkspaceDetectionContext = { ...asked, tools }
  if (detector.plugin === null) return detector.detect(ctx)
  let answer: unknown
  try {
    answer = await detector.detect(ctx)
  } catch (cause) {
    throw new CoreError(
      `Language plugin "${detector.plugin}" failed to detect workspaces: ${describeThrown(cause)}`,
      { code: "workspace-detector-failed", value: detector.plugin },
      { cause },
    )
  }
  return readAnswer(detector.plugin, tools, answer)
}

/** Checks a language plugin's answer field by field, since it may be a process's JSON as it stands. */
function readAnswer(
  plugin: string,
  tools: readonly string[],
  answer: unknown,
): DetectedWorkspace[] {
  const refuse = (fault: string): never => {
    throw new CoreError(
      `Language plugin "${plugin}" answered detectWorkspaces with something Aburi cannot use: ${fault}.`,
      { code: "workspace-detector-invalid", value: plugin },
    )
  }
  const strings = (value: unknown, at: string): string[] => {
    if (!Array.isArray(value)) return refuse(`${at} is ${describeJsonType(value)}, not a list`)
    return value.map((entry, i) =>
      typeof entry === "string"
        ? entry
        : refuse(`${at}[${i}] is ${describeJsonType(entry)}, not a string`),
    )
  }
  const path = (value: unknown, at: string): string => {
    if (typeof value !== "string") return refuse(`${at} is ${describeJsonType(value)}, not a path`)
    const spelled = spelledWorkspacePath(value)
    if (spelled === ".") return refuse(`${at} "${value}" names the workspace root, not a file`)
    const checked = documentPathOrViolation(spelled, at)
    return typeof checked === "string" ? checked : refuse(checked.message)
  }
  const member = (value: unknown, at: string): WorkspaceMember => {
    if (!isRecord(value)) return refuse(`${at} is ${describeJsonType(value)}, not an object`)
    const { root, name, publicApi, frameworks } = value
    if (typeof root !== "string") refuse(`${at}.root is ${describeJsonType(root)}, not a path`)
    if (name !== undefined && typeof name !== "string") {
      refuse(`${at}.name is ${describeJsonType(name)}, not a string`)
    }
    const spelledRoot = spelledWorkspacePath(root as string)
    // A member outside the workspace, or one no Document can spell, is refused or reported by its
    // root, so its manifest, spelled alike, is not the plugin's fault.
    const nameable = !isOutside(spelledRoot) && unnameableSite(spelledRoot) === null
    const manifest = value.manifest
    if (!nameable && typeof manifest !== "string") {
      refuse(`${at}.manifest is ${describeJsonType(manifest)}, not a path`)
    }
    const read: WorkspaceMember = {
      root: root as string,
      manifest: nameable ? path(manifest, `${at}.manifest`) : (manifest as string),
    }
    if (typeof name === "string") read.name = name
    if (publicApi !== undefined) {
      read.publicApi = strings(publicApi, `${at}.publicApi`).map((entry, i) => {
        const spelled = toNfc(entry)
        if (spelled.length === 0) refuse(`${at}.publicApi[${i}] is empty`)
        if (spelled.includes("\\")) {
          refuse(`${at}.publicApi[${i}] "${entry}" holds a backslash, which the IR cannot hold`)
        }
        return spelled
      })
    }
    if (frameworks !== undefined) {
      read.frameworks = strings(frameworks, `${at}.frameworks`).map((id, i) =>
        FRAMEWORK_ID.test(id)
          ? id
          : refuse(`${at}.frameworks[${i}] "${id}" is not a framework id (${FRAMEWORK_ID.source})`),
      )
    }
    return read
  }
  if (!Array.isArray(answer)) return refuse(`${describeJsonType(answer)}, not a list of workspaces`)
  return answer.map((value: unknown, i) => {
    const at = `workspace ${i}`
    if (!isRecord(value)) return refuse(`${at} is ${describeJsonType(value)}, not an object`)
    const { tool, patterns, members } = value
    if (typeof tool !== "string" || !tools.includes(tool)) {
      refuse(
        `${at} is for tool ${JSON.stringify(tool)}, which it was not asked about (it was asked about ${tools.join(", ")})`,
      )
    }
    if (!Array.isArray(members)) {
      refuse(`${at}.members is ${describeJsonType(members)}, not a list`)
    }
    const found = {
      tool: tool as string,
      members: (members as unknown[]).map((entry, j) => member(entry, `${at}.members[${j}]`)),
    }
    if (value.manifest === undefined) {
      if (patterns !== undefined) refuse(`${at} has patterns and no manifest declaring them`)
      return found
    }
    const declared: DeclaredWorkspace = {
      ...found,
      manifest: path(value.manifest, `${at}.manifest`),
    }
    if (patterns !== undefined) declared.patterns = strings(patterns, `${at}.patterns`)
    return declared
  })
}

const FRAMEWORK_ID = /^[a-z][a-z0-9-]*$/

/**
 * A path from the workspace root as the IR spells one: no `.` or empty segment, `.` for the root.
 * An absolute path is left whole, for the caller to refuse.
 */
function spelledWorkspacePath(path: string): string {
  if (isAbsolute(path)) return path
  const kept = path.split("/").filter((segment) => segment.length > 0 && segment !== ".")
  return kept.length === 0 ? "." : kept.join("/")
}

class MergedDetection {
  readonly #workspaceRoot: string
  readonly #managers = new Map<string, Set<RelativePath>>()
  readonly #workspaces = new Map<string, WorkspaceCandidate>()
  readonly #unresolved: UnresolvedDeclaration[] = []
  readonly #unnameableRoots: UnnameableRoot[] = []

  constructor(workspaceRoot: string) {
    this.#workspaceRoot = workspaceRoot
  }

  add(workspace: DetectedWorkspace): void {
    const { tool, members, patterns = [] } = workspace
    const declaredBy =
      workspace.manifest === undefined ? null : toNfc(spelledWorkspacePath(workspace.manifest))
    // A search is made in every repository, so one that met nothing says nothing of this one.
    if (declaredBy === null && members.length === 0) return
    const roots = this.#managers.get(tool) ?? new Set<RelativePath>()
    this.#managers.set(tool, roots)
    for (const member of members) {
      const spelled = spelledWorkspacePath(member.root)
      const unnameable = unnameableCandidate(spelled)
      if (unnameable !== null) {
        const manifestPath = declaredBy ?? toNfc(spelledWorkspacePath(member.manifest))
        this.#unnameableRoots.push({ tool, manifestPath, ...unnameable })
        continue
      }
      const relativeRoot = workspaceRelativeRoot(spelled, tool)
      roots.add(relativeRoot)
      const candidate: WorkspaceCandidate = {
        relativeRoot,
        absoluteRoot: join(this.#workspaceRoot, spelled),
        managerTool: tool,
        manifestPath: join(this.#workspaceRoot, member.manifest),
      }
      if (member.name !== undefined) candidate.name = member.name
      if (member.publicApi !== undefined) candidate.publicApi = member.publicApi
      if (member.frameworks !== undefined) candidate.frameworks = member.frameworks
      if (declaredBy === null) candidate.searched = true
      // Two manifests naming one package, as pnpm-workspace.yaml and package.json#workspaces can,
      // describe it once.
      const key = JSON.stringify([
        relativeRoot,
        tool,
        spelledWorkspacePath(member.manifest),
        member.name,
        member.publicApi,
        member.frameworks,
      ])
      const known = this.#workspaces.get(key)
      if (known === undefined) this.#workspaces.set(key, candidate)
      else if (declaredBy !== null) delete known.searched
    }
    if (declaredBy !== null && patterns.length > 0 && members.length === 0) {
      this.#unresolved.push({ tool, manifestPath: declaredBy, patterns })
    }
  }

  result(): DetectManagersResult {
    const managers = [...this.#managers]
      .map(([tool, roots]) => ({ tool, roots: [...roots].sort(compareCodeUnit) }))
      .sort(compareBy((manager) => manager.tool))
    const workspaces = [...this.#workspaces]
      .sort(
        ([keyA, a], [keyB, b]) =>
          compareCodeUnit(a.relativeRoot, b.relativeRoot) ||
          compareCodeUnit(a.managerTool, b.managerTool) ||
          compareCodeUnit(keyA, keyB),
      )
      .map(([, candidate]) => candidate)
    const unresolved = this.#unresolved.sort(
      (a, b) => compareCodeUnit(a.tool, b.tool) || compareCodeUnit(a.manifestPath, b.manifestPath),
    )
    const unnameableRoots = this.#unnameableRoots.sort(
      (a, b) =>
        compareCodeUnit(a.relativeRoot, b.relativeRoot) ||
        compareCodeUnit(a.tool, b.tool) ||
        compareCodeUnit(a.manifestPath, b.manifestPath),
    )
    return { managers, workspaces, unresolved, unnameableRoots }
  }
}

type UnnameableCandidate = Omit<UnnameableRoot, "tool" | "manifestPath">

// A root that is absolute is on another Windows drive, and one holding `..` is above the
// workspace: both are outside it, whatever their names, and are refused as such.
function isOutside(relativeRoot: string): boolean {
  return isAbsolute(relativeRoot) || relativeRoot.split("/").includes("..")
}

function unnameableCandidate(relativeRoot: string): UnnameableCandidate | null {
  if (isOutside(relativeRoot)) return null
  const site = unnameableSite(relativeRoot)
  if (site === null) return null
  return { relativeRoot, reason: site.reason, unnameablePrefix: site.prefix }
}

function workspaceRelativeRoot(relativeRoot: string, tool: string): RelativePath {
  const root = documentPathOrViolation(relativeRoot, `${tool} workspace root`)
  if (typeof root === "string") return root
  throw new CoreError(
    `${root.message}. A package outside the workspace root cannot be described by this IR, and the file walk never reaches it — declare it from the workspace that contains it, or move the workspace root.`,
    { code: "workspace-root-outside", value: relativeRoot },
  )
}

async function detectPnpm({
  workspaceRoot,
}: WorkspaceDetectionContext): Promise<DetectedWorkspace[]> {
  const manifest = "pnpm-workspace.yaml"
  const manifestPath = join(workspaceRoot, manifest)
  const text = await readManifestText(manifestPath)
  if (text === null) return []
  let parsed: unknown
  try {
    parsed = parseYaml(text)
  } catch (cause) {
    throw new CoreError(
      `Failed to parse pnpm-workspace.yaml at ${manifestPath}: ${describeYamlFailure(cause)}`,
      { code: "workspace-manifest-malformed", value: manifestPath },
      { cause },
    )
  }
  // pnpm refuses a file that holds anything but a mapping, and reads an empty one as none.
  if (parsed !== null && !isRecord(parsed)) {
    throw new CoreError(
      `pnpm-workspace.yaml at ${manifestPath} must be a mapping of settings, but it is ${describeJsonType(parsed)}. Every package it was meant to declare is missing from the workspace.`,
      { code: "workspace-manifest-malformed", value: manifestPath },
    )
  }
  const patterns = readPatternList(parsed, "packages", manifestPath)
  const members = await resolveDeclaredPackages(workspaceRoot, patterns)
  return [{ tool: "pnpm", manifest, patterns, members }]
}

// The parser's message goes on to quote the offending lines under the one that names the position.
function describeYamlFailure(cause: unknown): string {
  const [reason = ""] = describeThrown(cause).split("\n", 1)
  return reason.replace(/:$/, "")
}

async function detectPackageJsonWorkspaces({
  workspaceRoot,
}: WorkspaceDetectionContext): Promise<DetectedWorkspace[]> {
  const manifest = JS_PACKAGE_MANIFEST
  const manifestPath = join(workspaceRoot, manifest)
  const text = await readManifestText(manifestPath)
  if (text === null) return []
  const parsed = parseManifestJson(text, manifestPath)
  const patterns = extractWorkspacePatterns(parsed, manifestPath)
  if (patterns.length === 0) return []
  const tool = await detectJsPackageManagerTool(workspaceRoot)
  const members = await resolveDeclaredPackages(workspaceRoot, patterns)
  return [{ tool, manifest, patterns, members }]
}

function extractWorkspacePatterns(parsed: unknown, manifestPath: string): string[] {
  if (parsed === null || typeof parsed !== "object") return []
  const ws = (parsed as { workspaces?: unknown }).workspaces
  if (ws !== null && typeof ws === "object" && !Array.isArray(ws)) {
    return readPatternList(ws, "packages", manifestPath)
  }
  return readPatternList(parsed, "workspaces", manifestPath)
}

/** The JavaScript package manager the lockfile at `root` belongs to, `npm` when there is none. */
export async function detectJsPackageManagerTool(root: string): Promise<string> {
  if (await pathExists(join(root, "pnpm-lock.yaml"))) return "pnpm"
  if (await pathExists(join(root, "yarn.lock"))) return "yarn"
  if (await pathExists(join(root, "bun.lockb"))) return "bun"
  if (await pathExists(join(root, "bun.lock"))) return "bun"
  return "npm"
}

async function detectTurbo(): Promise<DetectedWorkspace[]> {
  return [{ tool: "turbo", manifest: "turbo.json", members: [] }]
}

async function detectNx({
  workspaceRoot,
  respectGitignore,
  configIgnore,
}: WorkspaceDetectionContext): Promise<DetectedWorkspace[]> {
  const members = await findWorkspaceManifests(workspaceRoot, "project.json", {
    respectGitignore,
    configIgnore,
    // The directories nx's own file walk passes over, and `dist`.
    ignore: ["**/.nx/cache/**", "**/.nx/workspace-data/**", "**/.yarn/cache/**", "**/dist/**"],
    // Nx looks for projects in dot directories, and discovery scans them.
    dot: true,
  })
  return [{ tool: "nx", manifest: "nx.json", members }]
}

export interface FindWorkspaceManifestsOptions {
  /** `WorkspaceDetectionContext.respectGitignore`: a manifest `.gitignore` excludes is none. */
  readonly respectGitignore: boolean
  /** `WorkspaceDetectionContext.configIgnore`: a manifest in a directory it names is none. */
  readonly configIgnore?: readonly string[] | undefined
  /** Globs from the workspace root of what the search passes over. */
  readonly ignore?: readonly string[]
  /** Whether the search enters a directory whose name opens with a dot. */
  readonly dot?: boolean
}

/**
 * Every file named `fileName` below the workspace root, at most ten levels down, each as the member
 * whose directory holds it: what a detector reports for a tool that finds its projects by their
 * manifests rather than by patterns a file declares. It walks no link, no nested checkout and no
 * `node_modules`, as discovery does not, so a member it finds owns the files discovery reads.
 */
// What a package manager installs: a manifest there is a dependency's, never a member's.
const INSTALLED_PACKAGES = "**/node_modules/**"

export async function findWorkspaceManifests(
  workspaceRoot: string,
  fileName: string,
  options: FindWorkspaceManifestsOptions,
): Promise<WorkspaceMember[]> {
  const gitignore = options.respectGitignore ? openGitignoreTree(workspaceRoot) : null
  // Asked of directories alone: `**/*.json` keeps those files out of a scan, not their projects.
  const ignored = dropPatternMatcher(options.configIgnore ?? [])
  const manifests = await walk([`**/${fileName}`], {
    cwd: workspaceRoot,
    ignore: [INSTALLED_PACKAGES, ...(options.ignore ?? [])],
    onlyFiles: true,
    absolute: true,
    dot: options.dot ?? false,
    followSymbolicLinks: false,
    skipNestedCheckouts: true,
    passesOverDirectory: async (directory) => ignored(toRelativePosix(workspaceRoot, directory)),
    deep: 10,
    gitignore,
  })
  const members: WorkspaceMember[] = []
  for (const manifestPath of manifests.sort(compareCodeUnit)) {
    if (gitignore?.ignores(toRelativePosix(workspaceRoot, manifestPath)) === true) continue
    members.push(memberAt(workspaceRoot, manifestPath))
  }
  return members
}

const JS_PACKAGE_MANIFEST = "package.json"

function resolveDeclaredPackages(
  workspaceRoot: string,
  patterns: readonly string[],
): Promise<WorkspaceMember[]> {
  return resolveMemberPatterns(workspaceRoot, patterns, { manifest: JS_PACKAGE_MANIFEST })
}

export interface ResolveMemberPatternsOptions {
  /** The file name a member's directory holds, which makes the directory a member. */
  readonly manifest: string
  /** Patterns of member directories left out, written as the member patterns are. */
  readonly exclude?: readonly string[]
}

/**
 * The members a workspace manifest's patterns declare, each a directory they match that holds
 * `manifest`, found as pnpm, npm, cargo and uv resolve such patterns: through links, into nested
 * checkouts, with no wildcard matching a leading dot, and `.gitignore` read by none of them.
 */
export async function resolveMemberPatterns(
  workspaceRoot: string,
  patterns: readonly string[],
  options: ResolveMemberPatternsOptions,
): Promise<WorkspaceMember[]> {
  const toManifest = (pattern: string) => pattern.replace(/\/?$/, `/${options.manifest}`)
  const manifests = await walk(patterns.filter((p) => p.length > 0).map(toManifest), {
    cwd: workspaceRoot,
    ignore: ["**/node_modules/**", ...(options.exclude ?? []).map(toManifest)],
    onlyFiles: true,
    dot: false,
    followSymbolicLinks: true,
    skipNestedCheckouts: false,
    expandDirectories: false,
    absolute: true,
    deep: 10,
    gitignore: null,
  })
  return manifests
    .sort(compareCodeUnit)
    .map((manifestPath) => memberAt(workspaceRoot, manifestPath))
}

/** The member a manifest found on disk declares, spelled as on disk: a rename starts from that. */
function memberAt(workspaceRoot: string, manifestPath: string): WorkspaceMember {
  return {
    root: spelledRelativePosix(workspaceRoot, dirname(manifestPath)),
    manifest: spelledRelativePosix(workspaceRoot, manifestPath),
  }
}

function readPatternList(value: unknown, key: string, manifestPath: string): string[] {
  if (value === null || typeof value !== "object") return []
  const field = (value as Record<string, unknown>)[key]
  if (field === undefined || field === null) return []
  if (!Array.isArray(field)) {
    throw malformedPatternList(manifestPath, key, `it is ${describeJsonType(field)}, not a list`)
  }
  for (const [index, element] of field.entries()) {
    if (typeof element !== "string") {
      throw malformedPatternList(
        manifestPath,
        key,
        `entry ${index} is ${describeJsonType(element)}, not a string`,
      )
    }
  }
  return [...field]
}

function malformedPatternList(manifestPath: string, key: string, fault: string): CoreError {
  return new CoreError(
    `"${key}" in ${manifestPath} must be a list of package patterns, but ${fault}. Every package it was meant to declare is missing from the workspace.`,
    { code: "workspace-manifest-malformed", value: manifestPath },
  )
}

function toRelativePosix(root: string, target: string): string {
  return toNfc(spelledRelativePosix(root, target))
}

function spelledRelativePosix(root: string, target: string): string {
  const rel = relative(root, target)
  if (rel.length === 0) return "."
  return sep === "/" ? rel : rel.split(sep).join(posix.sep)
}
