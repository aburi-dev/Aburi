import { posix } from "node:path"
import { compareCodeUnit } from "@aburi/core"
import { FilePresence } from "@aburi/tree-sitter-support"
import type { ImportResolver, ImportResolverContext } from "@aburi/types"
import { detectGoWorkspaces, GO_MOD, GO_WORK, type ModuleRoot, replacedModules } from "./workspaces"

export function createGoResolver(ctx: ImportResolverContext): ImportResolver {
  return new GoImportResolver(ctx)
}

/** The modules an import path is looked for in, the longest path first. */
type ModuleList = readonly ModuleRoot[]

interface WorkspaceModules {
  /** What a file reads in no module of the workspace, and everywhere under a `go.work`. */
  readonly shared: ModuleList
  /** By module root, what the module's own files read: its `replace` directives come first. */
  readonly byRoot: ReadonlyMap<string, ModuleList>
}

/**
 * Maps an import path to the directory of the package it names, through the module whose path is
 * the longest prefix of it among the workspace's modules: those its `go.work` uses, or without
 * one every `go.mod` of the tree, as workspace detection finds them, and those a `replace` reads
 * from a directory. A path no such module holds, the standard library's or a dependency's, is
 * outside the workspace, and so is one that leads to a directory another `go.mod` takes out of the
 * module.
 */
class GoImportResolver implements ImportResolver {
  readonly #ctx: ImportResolverContext
  readonly #files: FilePresence
  #modules: Promise<WorkspaceModules> | null = null

  constructor(ctx: ImportResolverContext) {
    this.#ctx = ctx
    this.#files = new FilePresence(ctx.workspaceRoot)
  }

  async resolve(specifier: string, fromFile: string): Promise<readonly string[]> {
    // The go tool refuses `.` and `..` in an import path.
    if (specifier.split("/").some((element) => element === "." || element === "..")) return []
    for (const module of modulesReadFrom(fromFile, await this.#readModules())) {
      if (specifier === module.path) return [module.root]
      if (specifier.startsWith(`${module.path}/`)) {
        const directory = posix.join(module.root, specifier.slice(module.path.length + 1))
        return (await this.#isApart(directory, module.root)) ? [] : [directory]
      }
    }
    return []
  }

  /** Whether `directory`, or one between it and the module's root, starts a module of its own. */
  async #isApart(directory: string, moduleRoot: string): Promise<boolean> {
    for (let at = directory; at !== moduleRoot; at = posix.dirname(at)) {
      if (await this.#files.holds(posix.join(at, GO_MOD))) return true
    }
    return false
  }

  #readModules(): Promise<WorkspaceModules> {
    this.#modules ??= this.#findModules().catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error)
      this.#ctx.log.warn(`Go imports are resolved without the workspace's modules: ${reason}`)
      return { shared: [], byRoot: new Map() }
    })
    return this.#modules
  }

  async #findModules(): Promise<WorkspaceModules> {
    const { workspaceRoot, respectGitignore = true, configIgnore = [], log } = this.#ctx
    const workspaces = await detectGoWorkspaces({
      workspaceRoot,
      tools: ["go"],
      respectGitignore,
      configIgnore,
      log,
    })
    const members = workspaces.flatMap((workspace) => workspace.members)
    const modules: ModuleRoot[] = []
    for (const member of members) {
      if (member.name === undefined) {
        log.warn(
          `${member.manifest} declares no module path, so imports of its packages are resolved as outside the workspace`,
        )
      } else modules.push({ path: member.name, root: member.root })
    }
    modules.sort((a, b) => compareCodeUnit(a.root, b.root))
    const replaced = await Promise.all(
      members.map(({ manifest }) => replacedModules(workspaceRoot, manifest)),
    )
    // Under a `go.work` the modules build as one, so each reads what any of them replaces.
    if (workspaces.some(({ manifest }) => manifest === GO_WORK)) {
      const byWork = await replacedModules(workspaceRoot, GO_WORK)
      return {
        shared: longestFirst([...modules, ...byWork, ...replaced.flat()]),
        byRoot: new Map(),
      }
    }
    const shared = longestFirst(modules)
    const byRoot = members.map(({ root }, index): [string, ModuleList] => {
      const own = replaced[index] ?? []
      return [root, own.length === 0 ? shared : longestFirst([...own, ...shared])]
    })
    return { shared, byRoot: new Map(byRoot) }
  }
}

// A nested module answers for its own packages, and of two modules of one path the first listed does.
function longestFirst(modules: ModuleList): ModuleList {
  return modules.toSorted((a, b) => b.path.length - a.path.length)
}

function modulesReadFrom(file: string, { shared, byRoot }: WorkspaceModules): ModuleList {
  for (let at = posix.dirname(file); ; at = posix.dirname(at)) {
    const own = byRoot.get(at)
    if (own !== undefined) return own
    if (at === ".") return shared
  }
}
