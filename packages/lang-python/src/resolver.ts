import { access } from "node:fs/promises"
import { join, posix } from "node:path"
import { describeError, isMissing, settledValue } from "@aburi/tree-sitter-support"
import type { ImportResolver, ImportResolverContext, Logger } from "@aburi/types"
import { pythonMemberRoots } from "./workspaces"

const PACKAGE_MARKER = "__init__.py"
const PROJECT_MARKERS: readonly string[] = ["pyproject.toml", "setup.py", "setup.cfg"]
const SOURCE_LAYOUT_DIRECTORY = "src"
const MODULE_NAME = /^[\p{L}\p{Nl}_][\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}]*$/u

export function createPythonResolver(ctx: ImportResolverContext): ImportResolver {
  return new PythonImportResolver(ctx.workspaceRoot, ctx.respectGitignore ?? true, ctx.log)
}

/**
 * Maps an absolute module name to the places it may live, as the interpreter's search path would
 * have them: the root of the package the importing file is in, the project around it, the
 * workspace's members and the workspace root, each also through its `src` layout.
 */
class PythonImportResolver implements ImportResolver {
  readonly #workspaceRoot: string
  readonly #respectGitignore: boolean
  readonly #log: Logger
  readonly #exists = new Map<string, Promise<boolean>>()
  readonly #roots = new Map<string, Promise<readonly string[]>>()
  #memberRoots: Promise<readonly string[]> | null = null

  constructor(workspaceRoot: string, respectGitignore: boolean, log: Logger) {
    this.#workspaceRoot = workspaceRoot
    this.#respectGitignore = respectGitignore
    this.#log = log
  }

  async resolve(specifier: string, fromFile: string): Promise<readonly string[]> {
    const segments = specifier.split(".")
    if (!segments.every((segment) => MODULE_NAME.test(segment))) return []
    const roots = await this.#rootsFor(posix.dirname(fromFile))
    return [...new Set(roots.map((root) => posix.join(root, ...segments)))]
  }

  #rootsFor(directory: string): Promise<readonly string[]> {
    let roots = this.#roots.get(directory)
    if (roots === undefined) {
      roots = this.#searchRoots(directory)
      this.#roots.set(directory, roots)
    }
    return roots
  }

  async #searchRoots(directory: string): Promise<readonly string[]> {
    const [packageWalk, projectWalk, membersRead] = await Promise.allSettled([
      this.#packageRootOf(directory),
      this.#projectRootOf(directory),
      this.#members(),
    ])
    const packageRoot = settledValue(packageWalk)
    const projectRoot = settledValue(projectWalk)
    const roots = [
      packageRoot,
      ...(projectRoot === null ? [] : withSourceLayout(projectRoot)),
      ...settledValue(membersRead).flatMap(withSourceLayout),
      ...withSourceLayout("."),
    ]
    return [...new Set(roots)]
  }

  /** The directory above the outermost package holding `directory`; `directory` itself in none. */
  async #packageRootOf(directory: string): Promise<string> {
    let root = directory
    while (root !== "." && (await this.#holds(root, PACKAGE_MARKER))) root = posix.dirname(root)
    return root
  }

  async #projectRootOf(directory: string): Promise<string | null> {
    for (let at = directory; ; at = posix.dirname(at)) {
      const probes = await Promise.allSettled(
        PROJECT_MARKERS.map((marker) => this.#holds(at, marker)),
      )
      const marked = probes.map(settledValue)
      if (marked.includes(true)) return at
      if (at === ".") return null
    }
  }

  #members(): Promise<readonly string[]> {
    this.#memberRoots ??= pythonMemberRoots(
      this.#workspaceRoot,
      this.#respectGitignore,
      this.#log,
    ).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error)
      this.#log.warn(
        `Python imports are resolved without the workspace's members, which could not be read: ${reason}`,
      )
      return []
    })
    return this.#memberRoots
  }

  // A file that cannot be told present or missing, behind a directory the scan may not search,
  // fails the resolution rather than read as missing.
  #holds(directory: string, file: string): Promise<boolean> {
    const path = posix.join(directory, file)
    let exists = this.#exists.get(path)
    if (exists === undefined) {
      exists = access(join(this.#workspaceRoot, path)).then(
        () => true,
        (error: unknown) => {
          if (isMissing(error)) return false
          throw new Error(`Whether ${path} exists could not be told: ${describeError(error)}`, {
            cause: error,
          })
        },
      )
      this.#exists.set(path, exists)
    }
    return exists
  }
}

function withSourceLayout(root: string): string[] {
  return [root, posix.join(root, SOURCE_LAYOUT_DIRECTORY)]
}
