import { readFile, realpath } from "node:fs/promises"
import { dirname, isAbsolute, join, resolve, sep } from "node:path"
import { parse as parseToml, TomlError } from "smol-toml"
import { stripUtf8Bom } from "./codepoints"
import { CoreError } from "./errors"
import { readDotGit } from "./git-directory"
import { isVanishedFile } from "./scan/faults"
import { pathExists, readJson } from "./workspace-fs"

export const REPOSITORY_MARKER = ".git"

const ROOT_MARKERS = [
  "pnpm-workspace.yaml",
  "turbo.json",
  "nx.json",
  "lerna.json",
  "go.work",
  ".aburi-workspace",
] as const

const CONDITIONAL_ROOT_MARKERS = [
  "package.json",
  "Cargo.toml",
  "pyproject.toml",
  "hatch.toml",
] as const

type RootMarker =
  | typeof REPOSITORY_MARKER
  | (typeof ROOT_MARKERS)[number]
  | (typeof CONDITIONAL_ROOT_MARKERS)[number]

export interface DetectWorkspaceRootOptions {
  cwd?: string
  /**
   * The working tree git sees from the start when its repository is kept outside it, so that no
   * `.git` marks the top. The caller asks git; nothing is spawned here.
   */
  workTree?: GitWorkTree
}

/**
 * `{ top }` is the top `GIT_WORK_TREE` or `core.worktree` names, as `git rev-parse --show-toplevel`
 * prints it (a relative one is resolved against the start). `"start"` is git taking the directory it
 * runs in as the top, for want of either.
 */
export type GitWorkTree = { readonly top: string } | "start"

export async function detectWorkspaceRoot(
  options: DetectWorkspaceRootOptions = {},
): Promise<string> {
  const startRaw = options.cwd ?? process.cwd()
  const start = isAbsolute(startRaw) ? startRaw : resolve(process.cwd(), startRaw)
  const { workTree } = options
  const top =
    workTree === undefined || workTree === "start"
      ? null
      : await realDirectory(resolve(start, workTree.top))

  let dir = start
  let outermost: string | null = null
  let failure: MarkerFailure | null = null
  let stoppedAtRepository = false
  while (true) {
    const probe = await probeDirectoryMarkers(dir)
    // Told where the repository is, git reads no `.git` on the way up.
    if (probe.refusal !== null && workTree === undefined) throw probe.refusal
    if (probe.marker !== null) outermost = dir
    if (failure === null && probe.failure !== null) failure = { dir, cause: probe.failure }
    if (probe.marker === REPOSITORY_MARKER) {
      stoppedAtRepository = true
      break
    }
    if (top !== null && (await realDirectory(dir)) === top) {
      outermost = dir
      break
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  // git took the start for want of a name, and a hook run from a package directory below its `.git`
  // exports `GIT_DIR` too, so the start is the root only where no `.git` lies above it.
  if (workTree === "start" && !stoppedAtRepository) outermost = start
  if (outermost === null) {
    throw new CoreError(
      `No workspace marker (.git, pnpm-workspace.yaml, turbo.json, nx.json, lerna.json, go.work, .aburi-workspace, or workspace-aware package.json/Cargo.toml/pyproject.toml/hatch.toml) found at ${start} or any ancestor`,
      { code: "workspace-root-not-found", value: start },
    )
  }
  if (failure !== null && isAtOrBelow(failure.dir, outermost)) throw failure.cause
  return outermost
}

async function realDirectory(path: string): Promise<string | null> {
  try {
    return await realpath(path)
  } catch (cause) {
    if (isVanishedFile(cause)) return null
    throw cause
  }
}

interface MarkerFailure {
  dir: string
  cause: unknown
}

interface MarkerProbe {
  marker: RootMarker | null
  /** `null` when every probe answered. */
  failure: unknown
  /** The `.git` file git stops at with an error, `null` when the directory holds none. */
  refusal: CoreError | null
}

async function probeDirectoryMarkers(dir: string): Promise<MarkerProbe> {
  let failure: unknown = null
  let refusal: CoreError | null = null
  const remember = (cause: unknown): void => {
    if (failure === null) failure = cause
  }
  const store = join(dir, REPOSITORY_MARKER)
  try {
    const dotGit = readDotGit(store)
    if (dotGit.kind === "repository") return { marker: REPOSITORY_MARKER, failure, refusal }
    if (dotGit.kind === "refused") {
      refusal = new CoreError(
        `The .git file ${store} is ${dotGit.detail}, so git stops there rather than looking further up for a repository. Point it at the repository's git directory, or remove it`,
        { code: "workspace-git-file-refused", value: store },
      )
    }
  } catch (cause) {
    remember(cause)
  }
  for (const name of ROOT_MARKERS) {
    try {
      if (await pathExists(join(dir, name))) return { marker: name, failure, refusal }
    } catch (cause) {
      remember(cause)
    }
  }
  for (const name of CONDITIONAL_ROOT_MARKERS) {
    const path = join(dir, name)
    try {
      if (!(await pathExists(path))) continue
      if (await fileSatisfiesWorkspacePredicate(name, path)) {
        return { marker: name, failure, refusal }
      }
    } catch (cause) {
      remember(cause)
    }
  }
  return { marker: null, failure, refusal }
}

function isAtOrBelow(dir: string, root: string): boolean {
  if (dir === root) return true
  return dir.startsWith(root.endsWith(sep) ? root : root + sep)
}

async function fileSatisfiesWorkspacePredicate(
  marker: (typeof CONDITIONAL_ROOT_MARKERS)[number],
  path: string,
): Promise<boolean> {
  switch (marker) {
    case "package.json":
      return packageJsonDeclaresWorkspaces(path)
    case "Cargo.toml":
      return tomlContainsWorkspaceSection(path)
    case "pyproject.toml":
      return pyprojectDeclaresWorkspace(path)
    case "hatch.toml":
      return hatchConfigDeclaresWorkspace(path)
  }
}

async function packageJsonDeclaresWorkspaces(path: string): Promise<boolean> {
  const parsed = await readJson(path)
  if (parsed === null || typeof parsed !== "object") return false
  return "workspaces" in (parsed as Record<string, unknown>)
}

async function tomlContainsWorkspaceSection(path: string): Promise<boolean> {
  const text = stripUtf8Bom(await readFile(path, "utf8"))
  return /^\s*\[workspace\]/m.test(text) || /^\s*\[workspace\.members\]/m.test(text)
}

async function pyprojectDeclaresWorkspace(path: string): Promise<boolean> {
  const config = await readTomlTable(path)
  if (config === null) return false
  const tool = tableIn(config, "tool")
  return (
    tableIn(tableIn(tool, "uv"), "workspace") !== null ||
    tableIn(tool, "poetry") !== null ||
    hatchDeclaresWorkspace(tableIn(tableIn(tool, "hatch"), "envs"))
  )
}

async function hatchConfigDeclaresWorkspace(path: string): Promise<boolean> {
  return hatchDeclaresWorkspace(tableIn(await readTomlTable(path), "envs"))
}

// Hatch declares a workspace on an environment, as `[tool.hatch.envs.<env>.workspace]` in
// `pyproject.toml` or `[envs.<env>.workspace]` in `hatch.toml`, however the keys are spelled.
function hatchDeclaresWorkspace(environments: TomlTable | null): boolean {
  if (environments === null) return false
  return Object.values(environments).some(
    (environment) => isTomlTable(environment) && isTomlTable(environment.workspace),
  )
}

type TomlTable = Readonly<Record<string, unknown>>

// A file that is not TOML that parses declares nothing a tool would read: the language plugin's
// detector names the fault, where the file is at the root it detects in.
async function readTomlTable(path: string): Promise<TomlTable | null> {
  const text = stripUtf8Bom(await readFile(path, "utf8"))
  try {
    return parseToml(text)
  } catch (error) {
    if (error instanceof TomlError) return null
    throw error
  }
}

function tableIn(table: TomlTable | null, key: string): TomlTable | null {
  const value = table?.[key]
  return isTomlTable(value) ? value : null
}

function isTomlTable(value: unknown): value is TomlTable {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date)
  )
}
