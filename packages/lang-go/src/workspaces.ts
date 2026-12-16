import { readFile } from "node:fs/promises"
import { join, posix } from "node:path"
import { compareCodeUnit, findWorkspaceManifests } from "@aburi/core"
import type {
  DetectedWorkspace,
  WorkspaceDetectionContext,
  WorkspaceDetector,
  WorkspaceMember,
} from "@aburi/types"
import { parseGoMod, parseGoWork, withoutMajorVersion } from "./gomod"

const GO_WORK = "go.work"
const GO_MOD = "go.mod"

export const GO_WORKSPACE_DETECTORS: readonly WorkspaceDetector[] = [
  { tool: "go", markers: [GO_WORK, GO_MOD] },
]

/** What the go tool passes over when it lists a module's packages, and where no module of the tree is. */
const GO_SEARCH_IGNORES: readonly string[] = [
  "**/vendor/**",
  "**/testdata/**",
  "**/_*/**",
  "**/node_modules/**",
]

/**
 * A `go.work`'s `use` directories, each a module; without one, every module the tree holds, the
 * root's among them: a `go.mod` below the root starts a module the root's does not hold.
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
        members: await described(workspaceRoot, members),
      },
    ]
  }
  const found = await findWorkspaceManifests(workspaceRoot, GO_MOD, {
    respectGitignore: ctx.respectGitignore,
    ignore: GO_SEARCH_IGNORES,
  })
  if (found.length === 0) return []
  return [{ tool: "go", manifest: GO_MOD, members: await described(workspaceRoot, found) }]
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
    const root = posix.normalize(directory).replace(/(?<=.)\/$/, "")
    if (isOutside(root)) {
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

function isOutside(root: string): boolean {
  return (
    root === ".." || root.startsWith("../") || posix.isAbsolute(root) || /^[A-Za-z]:\//.test(root)
  )
}

async function described(
  workspaceRoot: string,
  members: readonly WorkspaceMember[],
): Promise<WorkspaceMember[]> {
  return Promise.all(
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

/** The framework ids the modules a module requires record, a major version's suffix aside. */
const FRAMEWORK_OF_MODULE: ReadonlyMap<string, string> = new Map([
  ["github.com/gin-gonic/gin", "gin"],
  ["github.com/labstack/echo", "echo"],
  ["github.com/gofiber/fiber", "fiber"],
])

function frameworksOf(requires: readonly string[]): string[] {
  const frameworks = new Set<string>()
  for (const path of requires) {
    const framework = FRAMEWORK_OF_MODULE.get(withoutMajorVersion(path))
    if (framework !== undefined) frameworks.add(framework)
  }
  return [...frameworks].sort()
}

async function readText(workspaceRoot: string, file: string): Promise<string | null> {
  try {
    return await readFile(join(workspaceRoot, file), "utf8")
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === "ENOENT" || code === "ENOTDIR"
}
