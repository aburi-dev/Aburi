import { posix } from "node:path"
import { compareCodeUnit, findWorkspaceManifests } from "@aburi/core"
import { withoutMajorVersion } from "@aburi/go-support"
import { readText, settledValue } from "@aburi/tree-sitter-support"
import type {
  DetectedWorkspace,
  Logger,
  WorkspaceDetectionContext,
  WorkspaceDetector,
  WorkspaceMember,
} from "@aburi/types"
import { MalformedGoFile, parseGoMod, parseGoWork, parseLocalReplacements } from "./gomod"

export const GO_WORK = "go.work"
export const GO_MOD = "go.mod"

/** The framework ids the modules a module requires record, a major version's suffix aside. */
const FRAMEWORK_OF_MODULE: ReadonlyMap<string, string> = new Map([
  ["github.com/gin-gonic/gin", "gin"],
  ["github.com/labstack/echo", "echo"],
  ["github.com/gofiber/fiber", "fiber"],
])

export const GO_WORKSPACE_DETECTORS: readonly WorkspaceDetector[] = [
  {
    tool: "go",
    markers: [GO_WORK, GO_MOD],
    search: true,
    frameworks: [...FRAMEWORK_OF_MODULE.values()],
  },
]

/** What the go tool passes over when it lists a module's packages, and where no module of the tree is. */
const GO_SEARCH_IGNORES: readonly string[] = [
  "**/vendor/**",
  "**/testdata/**",
  "**/_*/**",
  "**/node_modules/**",
]

/**
 * A `go.work`'s `use` directories, each a module; without one, every module the tree holds,
 * whether or not the root is one: a `go.mod` below it starts a module the root's does not hold.
 */
export async function detectGoWorkspaces(
  ctx: WorkspaceDetectionContext,
): Promise<DetectedWorkspace[]> {
  if (!ctx.tools.includes("go")) return []
  const { workspaceRoot } = ctx
  const work = await readText(workspaceRoot, GO_WORK)
  if (work !== null) {
    const patterns = parseGoWork(work, GO_WORK)
    const members = await usedModules(ctx, patterns)
    return [
      {
        tool: "go",
        manifest: GO_WORK,
        patterns,
        members: (await describedModules(workspaceRoot, members)).map(settledValue),
      },
    ]
  }
  const found = await findWorkspaceManifests(workspaceRoot, GO_MOD, {
    respectGitignore: ctx.respectGitignore,
    configIgnore: ctx.configIgnore,
    ignore: GO_SEARCH_IGNORES,
  })
  const members = modulesRead(found, await describedModules(workspaceRoot, found), ctx.log)
  return members.length === 0 ? [] : [{ tool: "go", members }]
}

/**
 * The modules of a search that could be described. A file elsewhere in the tree that the go tool
 * would refuse is no module it builds, as a test's fixture may be; a fault in the root's own ends
 * the search, since that one is the repository's.
 */
function modulesRead(
  found: readonly WorkspaceMember[],
  outcomes: readonly PromiseSettledResult<WorkspaceMember>[],
  log: Logger,
): WorkspaceMember[] {
  return outcomes.flatMap((outcome, index) => {
    const passedOver =
      outcome.status === "rejected" &&
      outcome.reason instanceof MalformedGoFile &&
      found[index]?.root !== "."
    if (!passedOver) return [settledValue(outcome)]
    log.warn(`${outcome.reason.message}, and the search for Go modules passes over it.`)
    return []
  })
}

// A `use` directive names a directory, not a pattern, and the go tool refuses a workspace that
// uses none or uses one without a `go.mod`.
async function usedModules(
  ctx: WorkspaceDetectionContext,
  directories: readonly string[],
): Promise<WorkspaceMember[]> {
  if (directories.length === 0) {
    throw new Error(`${GO_WORK} uses no module, so the workspace it declares has none`)
  }
  const members = new Map<string, WorkspaceMember>()
  for (const directory of directories) {
    const root = directoryFrom(".", directory)
    if (root === null) {
      ctx.log.warn(
        `${GO_WORK} uses ${directory}, outside the workspace, which the scan does not read`,
      )
      continue
    }
    const manifest = root === "." ? GO_MOD : `${root}/${GO_MOD}`
    if ((await readText(ctx.workspaceRoot, manifest)) === null) {
      throw new Error(`${GO_WORK} uses ${directory}, which holds no ${GO_MOD}`)
    }
    members.set(root, { root, manifest })
  }
  return [...members.values()].sort((a, b) => compareCodeUnit(a.root, b.root))
}

/** The workspace directory a `go.mod` or `go.work` in `base` names; null for one outside it. */
function directoryFrom(base: string, directory: string): string | null {
  if (posix.isAbsolute(directory) || /^[A-Za-z]:/.test(directory)) return null
  const root = posix.join(base, directory).replace(/(?<=.)\/$/, "")
  return root === ".." || root.startsWith("../") ? null : root
}

/** A module path and the workspace directory its packages are read from. */
export interface ModuleRoot {
  readonly path: string
  readonly root: string
}

/**
 * The modules `file`, a `go.mod` or a `go.work`, reads from a directory of the workspace in place of
 * the ones their paths name elsewhere.
 */
export async function replacedModules(workspaceRoot: string, file: string): Promise<ModuleRoot[]> {
  const text = await readText(workspaceRoot, file)
  if (text === null) return []
  return parseLocalReplacements(text, file).flatMap(({ path, directory }) => {
    const root = directoryFrom(posix.dirname(file), directory)
    return root === null ? [] : [{ path, root }]
  })
}

async function describedModules(
  workspaceRoot: string,
  members: readonly WorkspaceMember[],
): Promise<PromiseSettledResult<WorkspaceMember>[]> {
  return await Promise.allSettled(
    members.map(async (member) => {
      const text = await readText(workspaceRoot, member.manifest)
      const mod = text === null ? null : parseGoMod(text, member.manifest)
      const frameworks = mod === null ? [] : frameworksOf(mod.requires)
      return {
        ...member,
        ...(mod?.module == null ? {} : { name: mod.module }),
        ...(frameworks.length === 0 ? {} : { frameworks }),
      }
    }),
  )
}

function frameworksOf(requires: readonly string[]): string[] {
  const frameworks = new Set<string>()
  for (const path of requires) {
    const framework = FRAMEWORK_OF_MODULE.get(withoutMajorVersion(path))
    if (framework !== undefined) frameworks.add(framework)
  }
  return [...frameworks].sort()
}
