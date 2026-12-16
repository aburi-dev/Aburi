import { posix } from "node:path"
import { compareCodeUnit } from "@aburi/core"
import type { ImportResolver, ImportResolverContext, Logger } from "@aburi/types"
import { detectGoWorkspaces } from "./workspaces"

export function createGoResolver(ctx: ImportResolverContext): ImportResolver {
  return new GoImportResolver(ctx.workspaceRoot, ctx.respectGitignore ?? true, ctx.log)
}

interface Module {
  readonly path: string
  readonly root: string
}

/**
 * Maps an import path to the directory of the package it names, through the module whose path is
 * the longest prefix of it among the workspace's modules: those its `go.work` uses, or without
 * one every `go.mod` of the tree, as workspace detection finds them. A path no workspace module
 * holds, the standard library's or a dependency's, is outside the workspace.
 */
class GoImportResolver implements ImportResolver {
  readonly #workspaceRoot: string
  readonly #respectGitignore: boolean
  readonly #log: Logger
  #modules: Promise<readonly Module[]> | null = null

  constructor(workspaceRoot: string, respectGitignore: boolean, log: Logger) {
    this.#workspaceRoot = workspaceRoot
    this.#respectGitignore = respectGitignore
    this.#log = log
  }

  async resolve(specifier: string, _fromFile: string): Promise<readonly string[]> {
    for (const module of await this.#readModules()) {
      if (specifier === module.path) return [module.root]
      if (specifier.startsWith(`${module.path}/`)) {
        return [posix.join(module.root, specifier.slice(module.path.length + 1))]
      }
    }
    return []
  }

  #readModules(): Promise<readonly Module[]> {
    this.#modules ??= this.#findModules().catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error)
      this.#log.warn(`Go imports are resolved without the workspace's modules: ${reason}`)
      return []
    })
    return this.#modules
  }

  // Longest path first, so a nested module answers for its own packages.
  async #findModules(): Promise<readonly Module[]> {
    const workspaces = await detectGoWorkspaces({
      workspaceRoot: this.#workspaceRoot,
      tools: ["go"],
      respectGitignore: this.#respectGitignore,
      log: this.#log,
    })
    const modules: Module[] = []
    for (const member of workspaces.flatMap((workspace) => workspace.members)) {
      if (member.name === undefined) {
        this.#log.warn(
          `${member.manifest} declares no module path, so imports of its packages are resolved as outside the workspace`,
        )
      } else modules.push({ path: member.name, root: member.root })
    }
    return modules.sort((a, b) => b.path.length - a.path.length || compareCodeUnit(a.root, b.root))
  }
}
