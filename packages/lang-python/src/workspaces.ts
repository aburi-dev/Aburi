import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { findWorkspaceManifests, resolveMemberPatterns } from "@aburi/core"
import { describeError, isMissing, settledValue } from "@aburi/tree-sitter-support"
import type {
  DetectedWorkspace,
  ImportResolverContext,
  WorkspaceDetectionContext,
  WorkspaceDetector,
  WorkspaceMember,
} from "@aburi/types"
import { parse as parseToml, TomlError } from "smol-toml"

const PYPROJECT = "pyproject.toml"
const HATCH_CONFIG = "hatch.toml"
const POETRY_LOCK = "poetry.lock"

/** The tool the projects no workspace holds are recorded under. */
const PROJECTS_APART = "python"

/** The framework ids the distributions a project depends on record, by their normalized names. */
const FRAMEWORK_OF_DISTRIBUTION: ReadonlyMap<string, string> = new Map([
  ["django", "django"],
  ["fastapi", "fastapi"],
  ["flask", "flask"],
])

const frameworks = [...FRAMEWORK_OF_DISTRIBUTION.values()]

export const PYTHON_WORKSPACE_DETECTORS: readonly WorkspaceDetector[] = [
  { tool: "uv", markers: [PYPROJECT], frameworks },
  { tool: "hatch", markers: [PYPROJECT, HATCH_CONFIG], frameworks },
  { tool: "poetry", markers: [PYPROJECT, POETRY_LOCK], search: true, frameworks },
  { tool: PROJECTS_APART, markers: [PYPROJECT], search: true, frameworks },
]

type Table = Readonly<Record<string, unknown>>

export async function detectPythonWorkspaces(
  ctx: WorkspaceDetectionContext,
): Promise<DetectedWorkspace[]> {
  const { tools, workspaceRoot } = ctx
  const declared = [
    ...(tools.includes("uv") ? await detectUv(workspaceRoot) : []),
    ...(tools.includes("hatch") ? await detectHatch(workspaceRoot) : []),
  ]
  if (!tools.includes("poetry") && !tools.includes(PROJECTS_APART)) return declared
  const projects = await findProjects(ctx)
  const poetry = tools.includes("poetry") ? poetryProjects(projects) : []
  const others =
    tools.includes(PROJECTS_APART) && declared.length === 0 ? projectsApart(projects, poetry) : []
  return [...declared, ...searched("poetry", poetry), ...searched(PROJECTS_APART, others)]
}

function searched(tool: string, projects: readonly PythonProject[]): DetectedWorkspace[] {
  return projects.length === 0 ? [] : [{ tool, members: projects.map(({ member }) => member) }]
}

// uv's root is a member of its own workspace when it declares a project, and a virtual root when not.
async function detectUv(workspaceRoot: string): Promise<DetectedWorkspace[]> {
  const root = await readToml(workspaceRoot, PYPROJECT)
  const workspace = tableAt(root, ["tool", "uv", "workspace"], PYPROJECT)
  if (root === null || workspace === null) return []
  const patterns = stringList(workspace.members, "tool.uv.workspace.members", PYPROJECT)
  const exclude = stringList(workspace.exclude, "tool.uv.workspace.exclude", PYPROJECT)
  const members = await described(
    workspaceRoot,
    await resolveMemberPatterns(workspaceRoot, patterns, { manifest: PYPROJECT, exclude }),
  )
  const rootMember: WorkspaceMember[] =
    tableAt(root, ["project"], PYPROJECT) === null
      ? []
      : [describedBy(root, { root: ".", manifest: PYPROJECT })]
  return [{ tool: "uv", manifest: PYPROJECT, patterns, members: [...rootMember, ...members] }]
}

// Hatch declares a workspace per environment, in `pyproject.toml` or in `hatch.toml`.
async function detectHatch(workspaceRoot: string): Promise<DetectedWorkspace[]> {
  const found: DetectedWorkspace[] = []
  for (const [file, path] of [
    [PYPROJECT, ["tool", "hatch", "envs"]],
    [HATCH_CONFIG, ["envs"]],
  ] as const) {
    const config = await readToml(workspaceRoot, file)
    const environments = tableAt(config, path, file)
    if (environments === null) continue
    const patterns: string[] = []
    const members = new Map<string, WorkspaceMember>()
    for (const [env, settings] of Object.entries(environments)) {
      const workspace = isTable(settings)
        ? tableAt(settings, ["workspace"], file, [...path, env])
        : null
      if (workspace === null) continue
      const at = [...path, env, "workspace"].map(tomlKey).join(".")
      const declared = hatchMembers(workspace.members, `${at}.members`, file)
      const exclude = stringList(workspace.exclude, `${at}.exclude`, file)
      patterns.push(...declared)
      const resolved = await resolveMemberPatterns(workspaceRoot, declared, {
        manifest: PYPROJECT,
        exclude,
      })
      for (const member of resolved) members.set(member.root, member)
    }
    if (patterns.length === 0) continue
    found.push({
      tool: "hatch",
      manifest: file,
      patterns: [...new Set(patterns)],
      members: await described(workspaceRoot, [...members.values()]),
    })
  }
  return found
}

function hatchMembers(value: unknown, at: string, file: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw malformed(file, at, "is not a list")
  return value.map((entry, index) => {
    if (typeof entry === "string") return entry
    if (isTable(entry) && typeof entry.path === "string") return entry.path
    throw malformed(file, `${at}[${index}]`, "is neither a path nor a table with one")
  })
}

const PROJECT_SEARCH_IGNORES: readonly string[] = [
  "**/.venv/**",
  "**/venv/**",
  "**/.tox/**",
  "**/.nox/**",
  "**/site-packages/**",
]

interface PythonProject {
  readonly member: WorkspaceMember
  readonly poetry: boolean
}

/** Every directory whose `pyproject.toml` declares a project, rather than a tool's settings alone. */
async function findProjects(ctx: WorkspaceDetectionContext): Promise<PythonProject[]> {
  const { workspaceRoot } = ctx
  const found = await findWorkspaceManifests(workspaceRoot, PYPROJECT, {
    respectGitignore: ctx.respectGitignore,
    configIgnore: ctx.configIgnore,
    ignore: PROJECT_SEARCH_IGNORES,
  })
  const projects: PythonProject[] = []
  for (const member of found) {
    let config: Table | null
    try {
      config = await readToml(workspaceRoot, member.manifest)
    } catch (error) {
      // A file elsewhere in the tree that does not parse is no project a tool would build, as a
      // fixture of a test may be.
      if (!(error instanceof UnparsedToml)) throw error
      ctx.log.warn(`${error.message}, so the search for Python projects passes over it.`)
      continue
    }
    const poetry = tableIn(tableIn(config, "tool"), "poetry") !== null
    if (!poetry && tableIn(config, "project") === null) continue
    projects.push({ member: describedBy(config, member), poetry })
  }
  return projects
}

/**
 * Poetry has no workspace of its own: a repository holding several Poetry projects is one, each
 * project a member. One project is none.
 */
function poetryProjects(projects: readonly PythonProject[]): readonly PythonProject[] {
  const poetry = projects.filter((project) => project.poetry)
  return poetry.length < 2 ? [] : poetry
}

/**
 * The projects no tool's workspace claims. A root that is a project itself holds the rest, as a
 * library holds its examples, and is the one there is.
 */
function projectsApart(
  projects: readonly PythonProject[],
  claimed: readonly PythonProject[],
): readonly PythonProject[] {
  const root = projects.find(({ member }) => member.root === ".")
  const apart = root === undefined ? projects : [root]
  return apart.filter((project) => !claimed.includes(project))
}

async function described(
  workspaceRoot: string,
  members: readonly WorkspaceMember[],
): Promise<WorkspaceMember[]> {
  const outcomes = await Promise.allSettled(
    members.map(async (member) =>
      describedBy(await readToml(workspaceRoot, member.manifest), member),
    ),
  )
  return outcomes.map(settledValue)
}

function describedBy(config: Table | null, member: WorkspaceMember): WorkspaceMember {
  const name = projectName(config)
  const frameworks = frameworksOf(config)
  return {
    ...member,
    ...(name === null ? {} : { name }),
    ...(frameworks.length === 0 ? {} : { frameworks }),
  }
}

function frameworksOf(config: Table | null): string[] {
  const frameworks = new Set<string>()
  for (const name of dependencyNames(config)) {
    const framework = FRAMEWORK_OF_DISTRIBUTION.get(name)
    if (framework !== undefined) frameworks.add(framework)
  }
  return [...frameworks].sort()
}

// Every list a project's dependencies are declared in, runtime, optional and development alike, as
// npm's dependencies, devDependencies and peerDependencies all count. A list of another shape
// declares nothing read here: it says nothing of which members the workspace has.
function dependencyNames(config: Table | null): string[] {
  const project = tableIn(config, "project")
  const tool = tableIn(config, "tool")
  const poetry = tableIn(tool, "poetry")
  const requirements = [
    project?.dependencies,
    ...tableValues(project?.["optional-dependencies"]),
    ...tableValues(config?.["dependency-groups"]),
    tableIn(tool, "uv")?.["dev-dependencies"],
  ].flatMap((list) => (Array.isArray(list) ? list : []))
  const poetryTables = [
    poetry?.dependencies,
    poetry?.["dev-dependencies"],
    ...tableValues(poetry?.group).map((group) => (isTable(group) ? group.dependencies : undefined)),
  ]
  return [
    ...requirements.flatMap((requirement) =>
      typeof requirement === "string" ? (distributionName(requirement) ?? []) : [],
    ),
    ...poetryTables.flatMap((table) => (isTable(table) ? Object.keys(table) : [])).map(normalized),
  ]
}

function tableIn(table: Table | null, key: string): Table | null {
  const value = table?.[key]
  return isTable(value) ? value : null
}

function tableValues(value: unknown): unknown[] {
  return isTable(value) ? Object.values(value) : []
}

// A PEP 508 requirement opens with the distribution's name, before any extras, version or marker.
const REQUIREMENT_NAME = /^\s*([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)/

function distributionName(requirement: string): string | null {
  const name = REQUIREMENT_NAME.exec(requirement)?.[1]
  return name === undefined ? null : normalized(name)
}

// PEP 503: names compare case-insensitively, with each run of `-`, `_` and `.` read as one `-`.
function normalized(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, "-")
}

/** PEP 621's `project.name`, or the `tool.poetry.name` Poetry read before it. */
function projectName(config: Table | null): string | null {
  const project = config?.project
  if (isTable(project) && typeof project.name === "string") return project.name
  const tool = config?.tool
  const poetry = isTable(tool) ? tool.poetry : undefined
  return isTable(poetry) && typeof poetry.name === "string" ? poetry.name : null
}

class UnparsedToml extends Error {}

async function readToml(workspaceRoot: string, file: string): Promise<Table | null> {
  let text: string
  try {
    text = await readFile(join(workspaceRoot, file), "utf8")
  } catch (cause) {
    if (isMissing(cause)) return null
    throw new Error(`${file} could not be read: ${describeError(cause)}`, { cause })
  }
  try {
    return parseToml(text) as Table
  } catch (cause) {
    if (!(cause instanceof TomlError)) throw cause
    // The message goes on with the lines around the fault, which the line and column point to.
    const reason = cause.message.split("\n", 1)[0]?.replace(/^Invalid TOML document: /, "")
    throw new UnparsedToml(
      `${file} is not TOML that parses, at line ${cause.line}, column ${cause.column}: ${reason}`,
      { cause },
    )
  }
}

// `within` spells the key of `config` itself, where it is a table inside the file.
function tableAt(
  config: Table | null,
  path: readonly string[],
  file: string,
  within: readonly string[] = [],
): Table | null {
  let current: unknown = config
  for (const [index, key] of path.entries()) {
    if (!isTable(current)) return null
    current = current[key]
    if (current !== undefined && !isTable(current)) {
      const at = [...within, ...path.slice(0, index + 1)].map(tomlKey).join(".")
      throw malformed(file, at, "is not a table")
    }
  }
  return isTable(current) ? current : null
}

// A key as TOML writes it: bare where it can be, quoted where not.
function tomlKey(key: string): string {
  return /^[A-Za-z0-9_-]+$/.test(key) ? key : JSON.stringify(key)
}

function stringList(value: unknown, at: string, file: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
    throw malformed(file, at, "is not a list of strings")
  }
  return value as string[]
}

function isTable(value: unknown): value is Table {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date)
  )
}

function malformed(file: string, at: string, fault: string): Error {
  return new Error(`${file}: \`${at}\` ${fault}, so the members it declares cannot be read.`)
}

/**
 * The directories a workspace's members are, from the workspace root: what imports are resolved
 * from. The projects apart from every workspace are left out: nothing installs one for another.
 */
export async function pythonMemberRoots({
  workspaceRoot,
  respectGitignore = true,
  configIgnore = [],
  log,
}: ImportResolverContext): Promise<string[]> {
  const detected = await detectPythonWorkspaces({
    workspaceRoot,
    tools: PYTHON_WORKSPACE_DETECTORS.map(({ tool }) => tool).filter(
      (tool) => tool !== PROJECTS_APART,
    ),
    respectGitignore,
    configIgnore,
    log,
  })
  return [...new Set(detected.flatMap((workspace) => workspace.members.map((m) => m.root)))]
}
