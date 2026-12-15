import { posix } from "node:path"
import { compareCodeUnit, findWorkspaceManifests } from "@aburi/core"
import type { ImportResolver, ImportResolverContext, Logger } from "@aburi/types"
import { parseGoMod } from "./gomod"
import { GO_MOD, GO_SEARCH_IGNORES, readText } from "./workspaces"

export function createGoResolver(ctx: ImportResolverContext): ImportResolver {
  return new GoImportResolver(ctx.workspaceRoot, ctx.respectGitignore ?? true, ctx.log)
}

interface Module {
  readonly path: string
  readonly root: string
}

/**
 * Maps an import path to the directory of the package it names, through the module whose path is
 * the longest prefix of it among the workspace's `go.mod` files. A path no workspace module holds,
 * the standard library's or a dependency's, is outside the workspace.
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
    const found = await findWorkspaceManifests(this.#workspaceRoot, GO_MOD, {
      respectGitignore: this.#respectGitignore,
      ignore: GO_SEARCH_IGNORES,
    })
    const modules = await Promise.all(
      found.map(async (member): Promise<Module | null> => {
        const text = await readText(this.#workspaceRoot, member.manifest)
        const path = text === null ? null : parseGoMod(text).module
        return path === null ? null : { path, root: member.root }
      }),
    )
    return modules
      .filter((module): module is Module => module !== null)
      .sort((a, b) => b.path.length - a.path.length || compareCodeUnit(a.root, b.root))
  }
}
