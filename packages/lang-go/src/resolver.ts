import { posix } from "node:path"
import { compareCodeUnit } from "@aburi/core"
import { FilePresence } from "@aburi/tree-sitter-support"
import type { ImportResolver, ImportResolverContext } from "@aburi/types"
import { detectGoWorkspaces, GO_MOD } from "./workspaces"

export function createGoResolver(ctx: ImportResolverContext): ImportResolver {
  return new GoImportResolver(ctx)
}

interface Module {
  readonly path: string
  readonly root: string
}

/**
 * Maps an import path to the directory of the package it names, through the module whose path is
 * the longest prefix of it among the workspace's modules: those its `go.work` uses, or without
 * one every `go.mod` of the tree, as workspace detection finds them. A path no workspace module
 * holds, the standard library's or a dependency's, is outside the workspace, and so is one that
 * leads to a directory another `go.mod` takes out of the module.
 */
class GoImportResolver implements ImportResolver {
  readonly #ctx: ImportResolverContext
  readonly #files: FilePresence
  #modules: Promise<readonly Module[]> | null = null

  constructor(ctx: ImportResolverContext) {
    this.#ctx = ctx
    this.#files = new FilePresence(ctx.workspaceRoot)
  }

  async resolve(specifier: string, _fromFile: string): Promise<readonly string[]> {
    // The go tool refuses `.` and `..` in an import path.
    if (specifier.split("/").some((element) => element === "." || element === "..")) return []
    for (const module of await this.#readModules()) {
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

  #readModules(): Promise<readonly Module[]> {
    this.#modules ??= this.#findModules().catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error)
      this.#ctx.log.warn(`Go imports are resolved without the workspace's modules: ${reason}`)
      return []
    })
    return this.#modules
  }

  // Longest path first, so a nested module answers for its own packages.
  async #findModules(): Promise<readonly Module[]> {
    const { workspaceRoot, respectGitignore = true, configIgnore = [], log } = this.#ctx
    const workspaces = await detectGoWorkspaces({
      workspaceRoot,
      tools: ["go"],
      respectGitignore,
      configIgnore,
      log,
    })
    const modules: Module[] = []
    for (const member of workspaces.flatMap((workspace) => workspace.members)) {
      if (member.name === undefined) {
        log.warn(
          `${member.manifest} declares no module path, so imports of its packages are resolved as outside the workspace`,
        )
      } else modules.push({ path: member.name, root: member.root })
    }
    return modules.sort((a, b) => b.path.length - a.path.length || compareCodeUnit(a.root, b.root))
  }
}
