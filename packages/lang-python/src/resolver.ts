import { readdir } from "node:fs/promises"
import { join, posix } from "node:path"
import { describeError, FilePresence, isMissing, settledValue } from "@aburi/tree-sitter-support"
import type { ImportResolver, ImportResolverContext } from "@aburi/types"
import { pythonMemberRoots } from "./workspaces"

const PACKAGE_MARKER = "__init__.py"
const PROJECT_MARKERS: readonly string[] = ["pyproject.toml", "setup.py", "setup.cfg"]
// What marks the directory an unpackaged program is run from: pip's list of what it needs, Pipenv's,
// or Django's command.
const RUN_MARKER = /^(?:requirements.*\.(?:txt|in)|Pipfile|manage\.py)$/
const SOURCE_LAYOUT_DIRECTORY = "src"
const MODULE_NAME = /^[\p{L}\p{Nl}_][\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}]*$/u

export function createPythonResolver(ctx: ImportResolverContext): ImportResolver {
  return new PythonImportResolver(ctx)
}

/**
 * Maps an absolute module name to the places it may live, as the interpreter's search path would
 * have them: the root of the package the importing file is in, the project around it and the
 * directory it is run from, the workspace's members and the workspace root, each but the first also
 * through its `src` layout.
 */
class PythonImportResolver implements ImportResolver {
  readonly #ctx: ImportResolverContext
  readonly #files: FilePresence
  readonly #roots = new Map<string, Promise<readonly string[]>>()
  readonly #runRoots = new Map<string, Promise<string | null>>()
  #memberRoots: Promise<readonly string[]> | null = null

  constructor(ctx: ImportResolverContext) {
    this.#ctx = ctx
    this.#files = new FilePresence(ctx.workspaceRoot)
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
    const outermost = this.#packageRootOf(directory)
    const [packageWalk, projectWalk, runWalk, membersRead] = await Promise.allSettled([
      outermost,
      this.#projectRootOf(directory),
      // A package a program imports puts none of its own directories on the path.
      outermost.then((root) => this.#runRootOf(root)),
      this.#members(),
    ])
    const packageRoot = settledValue(packageWalk)
    const around = [settledValue(projectWalk), settledValue(runWalk)].filter(
      (root) => root !== null,
    )
    const roots = [
      packageRoot,
      ...around.sort((a, b) => depthOf(b) - depthOf(a)).flatMap(withSourceLayout),
      ...settledValue(membersRead).flatMap(withSourceLayout),
      ...withSourceLayout("."),
    ]
    return [...new Set(roots)]
  }

  /** The directory above the outermost package holding `directory`; `directory` itself in none. */
  async #packageRootOf(directory: string): Promise<string> {
    let root = directory
    while (root !== "." && (await this.#files.holds(posix.join(root, PACKAGE_MARKER))))
      root = posix.dirname(root)
    return root
  }

  async #projectRootOf(directory: string): Promise<string | null> {
    for (let at = directory; ; at = posix.dirname(at)) {
      const probes = await Promise.allSettled(
        PROJECT_MARKERS.map((marker) => this.#files.holds(posix.join(at, marker))),
      )
      const marked = probes.map(settledValue)
      if (marked.includes(true)) return at
      if (at === ".") return null
    }
  }

  #runRootOf(directory: string): Promise<string | null> {
    let root = this.#runRoots.get(directory)
    if (root === undefined) {
      root = this.#searchRunRoot(directory)
      this.#runRoots.set(directory, root)
    }
    return root
  }

  async #searchRunRoot(directory: string): Promise<string | null> {
    const names = await this.#namesIn(directory)
    if (names.some((name) => RUN_MARKER.test(name))) return directory
    return directory === "." ? null : this.#runRootOf(posix.dirname(directory))
  }

  async #namesIn(directory: string): Promise<readonly string[]> {
    try {
      return await readdir(join(this.#ctx.workspaceRoot, directory))
    } catch (error) {
      if (isMissing(error)) return []
      throw new Error(`What ${directory} holds could not be read: ${describeError(error)}`, {
        cause: error,
      })
    }
  }

  #members(): Promise<readonly string[]> {
    this.#memberRoots ??= pythonMemberRoots(this.#ctx).catch((error: unknown) => {
      this.#ctx.log.warn(
        `Python imports are resolved without the workspace's members, which could not be read: ${describeError(error)}`,
      )
      return []
    })
    return this.#memberRoots
  }
}

function depthOf(directory: string): number {
  return directory === "." ? 0 : directory.split("/").length
}

function withSourceLayout(root: string): string[] {
  return [root, posix.join(root, SOURCE_LAYOUT_DIRECTORY)]
}
