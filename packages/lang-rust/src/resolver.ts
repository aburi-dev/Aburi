import { posix } from "node:path"
import { compareCodeUnit, findWorkspaceManifests } from "@aburi/core"
import type { ImportResolver, ImportResolverContext, Logger } from "@aburi/types"
import { CARGO_MANIFEST, crateNameOf, readFoundCargoManifests } from "./cargo"
import { PATH_SEPARATOR } from "./imports"
import { CARGO_SEARCH_IGNORES } from "./workspaces"

export function createRustResolver(ctx: ImportResolverContext): ImportResolver {
  return new RustImportResolver(ctx.workspaceRoot, ctx.respectGitignore ?? true, ctx.log)
}

interface Crate {
  /** The package's directory, from the workspace root. */
  readonly root: string
  /** The library's root file, its `.rs` aside, from the workspace root. */
  readonly libRoot: string
  /** The name the workspace's code reads the library by. */
  readonly name: string | null
}

const SEGMENT = /^(?:r#)?[\p{L}_][\p{L}\p{N}_]*$/u

// The crates the toolchain ships, which no workspace holds.
const TOOLCHAIN_CRATES: ReadonlySet<string> = new Set([
  "std",
  "core",
  "alloc",
  "proc_macro",
  "test",
])

// The directories whose files are each the root of a crate of their own: Cargo's targets.
const TARGET_DIRECTORIES: ReadonlySet<string> = new Set(["tests", "examples", "benches"])

/**
 * Maps a `use` path to the files of the module it names: from the crate the file is in for
 * `crate`, from the file's module for `self` and a bare name, from the module above it for
 * `super`, and from a workspace package's library for its crate name. A path into a crate no
 * workspace member is, the toolchain's or a dependency's, is outside the workspace.
 */
class RustImportResolver implements ImportResolver {
  readonly #workspaceRoot: string
  readonly #respectGitignore: boolean
  readonly #log: Logger
  #crates: Promise<readonly Crate[]> | null = null

  constructor(workspaceRoot: string, respectGitignore: boolean, log: Logger) {
    this.#workspaceRoot = workspaceRoot
    this.#respectGitignore = respectGitignore
    this.#log = log
  }

  async resolve(specifier: string, fromFile: string): Promise<readonly string[]> {
    const segments = specifier.split(PATH_SEPARATOR)
    const [head, ...rest] = segments
    if (head === undefined || !segments.every((segment) => SEGMENT.test(segment))) return []
    if (TOOLCHAIN_CRATES.has(head)) return []
    const crates = await this.#readCrates()
    const own = crateOf(crates, fromFile)
    const rootDirectory = crateRootDirectory(own, fromFile)
    const moduleDirectory = moduleDirectoryOf(fromFile)
    switch (head) {
      case "crate":
        return rest.length === 0
          ? crateRootFiles(rootDirectory, own)
          : [posix.join(rootDirectory, ...rest)]
      case "self":
        return [
          rest.length === 0 ? withoutExtension(fromFile) : posix.join(moduleDirectory, ...rest),
        ]
      case "super":
        return superPath(moduleDirectory, rest, rootDirectory, own)
    }
    const named = crates.find((crate) => crate.name === head)
    if (named !== undefined) {
      return [rest.length === 0 ? named.libRoot : posix.join(posix.dirname(named.libRoot), ...rest)]
    }
    // A bare name is read as the file's module reads it first, then as the crate root does.
    return [
      ...new Set([
        posix.join(moduleDirectory, ...segments),
        posix.join(rootDirectory, ...segments),
      ]),
    ]
  }

  #readCrates(): Promise<readonly Crate[]> {
    this.#crates ??= this.#findCrates().catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error)
      this.#log.warn(`Rust paths are resolved without the workspace's packages: ${reason}`)
      return []
    })
    return this.#crates
  }

  // Deepest root first, so a nested package answers for its own files.
  async #findCrates(): Promise<readonly Crate[]> {
    const found = await findWorkspaceManifests(this.#workspaceRoot, CARGO_MANIFEST, {
      respectGitignore: this.#respectGitignore,
      ignore: CARGO_SEARCH_IGNORES,
    })
    const manifests = await readFoundCargoManifests(
      this.#workspaceRoot,
      found.map((member) => member.manifest),
      this.#log,
    )
    return found
      .flatMap((member, index): Crate[] => {
        const manifest = manifests[index]
        if (manifest == null) return []
        const { libPath, packageName } = manifest
        return [
          {
            root: member.root,
            libRoot: withoutExtension(posix.join(member.root, libPath)),
            name: packageName === null ? null : crateNameOf(packageName),
          },
        ]
      })
      .sort((a, b) => b.root.length - a.root.length || compareCodeUnit(a.root, b.root))
  }
}

function crateOf(crates: readonly Crate[], file: string): Crate | null {
  return crates.find((crate) => crate.root === "." || file.startsWith(`${crate.root}/`)) ?? null
}

/**
 * The directory the root of the file's crate is in: the library's, or for a test, an example, a
 * bench or a binary of `src/bin`, its target's directory.
 */
function crateRootDirectory(own: Crate | null, file: string): string {
  const library = own === null ? "src" : posix.dirname(own.libRoot)
  const root = own?.root ?? "."
  const [top] = posix.relative(root, file).split("/")
  if (top !== undefined && TARGET_DIRECTORIES.has(top)) return posix.join(root, top)
  const binaries = posix.join(library, "bin")
  return file.startsWith(`${binaries}/`) ? binaries : library
}

function crateRootFiles(rootDirectory: string, own: Crate | null): string[] {
  if (own !== null && posix.dirname(own.libRoot) === rootDirectory) {
    return [own.libRoot, posix.join(rootDirectory, "main")]
  }
  return [posix.join(rootDirectory, "lib"), posix.join(rootDirectory, "main")]
}

// The modules a file declares with `mod x;` are beside it for `mod.rs` and a crate's root file,
// and in the directory its own name gives otherwise: `a/b.rs`'s `x` is `a/b/x.rs`.
function moduleDirectoryOf(file: string): string {
  const directory = posix.dirname(file)
  const stem = posix.basename(file, ".rs")
  const parent = posix.basename(directory)
  if (ROOT_FILE_STEMS.has(stem) || parent === "bin" || TARGET_DIRECTORIES.has(parent))
    return directory
  return posix.join(directory, stem)
}

const ROOT_FILE_STEMS: ReadonlySet<string> = new Set(["mod", "lib", "main", "build"])

function superPath(
  moduleDirectory: string,
  rest: readonly string[],
  rootDirectory: string,
  own: Crate | null,
): string[] {
  let directory = posix.dirname(moduleDirectory)
  let at = 0
  while (rest[at] === "super") {
    directory = posix.dirname(directory)
    at++
  }
  const tail = rest.slice(at)
  if (tail.length > 0) return [posix.join(directory, ...tail)]
  return directory === rootDirectory ? crateRootFiles(rootDirectory, own) : [directory]
}

function withoutExtension(file: string): string {
  return file.endsWith(".rs") ? file.slice(0, -3) : file
}
