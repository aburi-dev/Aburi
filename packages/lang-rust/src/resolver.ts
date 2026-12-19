import { stat } from "node:fs/promises"
import { join, posix } from "node:path"
import { compareCodeUnit, findWorkspaceManifests } from "@aburi/core"
import { isMissing } from "@aburi/tree-sitter-support"
import type { ImportResolver, ImportResolverContext, Logger } from "@aburi/types"
import {
  CARGO_MANIFEST,
  type CargoManifest,
  crateNameOf,
  INHERITED,
  readFoundCargoManifests,
} from "./cargo"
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
  /** Rust 2015 reads a `use` path and a path written `::a` from the crate's root. */
  readonly edition2015: boolean
}

/** The crate a file is compiled into, as Cargo lays its targets' files out. */
interface Target {
  /** The directory of the crate's root file, which `crate` names. */
  readonly directory: string
  /** The crate's root files, their `.rs` aside, which `crate` alone names; none where unknown. */
  readonly rootFiles: readonly string[]
  /** Whether the file is a crate's root file, whose `mod x;` is beside it. */
  readonly isRoot: boolean
}

// Where a tree without a `Cargo.toml` is read as having its library.
const DEFAULT_LIB_ROOT = "src/lib"

const SEGMENT = /^(?:r#)?[\p{L}_][\p{L}\p{N}_]*$/u

// The crates the toolchain ships, which no workspace holds.
const TOOLCHAIN_CRATES: ReadonlySet<string> = new Set([
  "std",
  "core",
  "alloc",
  "proc_macro",
  "test",
])

// The directories each of whose files is a target, as is each of their directories holding a `main.rs`.
const TARGET_DIRECTORIES: readonly (readonly string[])[] = [
  ["src", "bin"],
  ["tests"],
  ["examples"],
  ["benches"],
]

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
  readonly #isFile = new Map<string, Promise<boolean>>()

  constructor(workspaceRoot: string, respectGitignore: boolean, log: Logger) {
    this.#workspaceRoot = workspaceRoot
    this.#respectGitignore = respectGitignore
    this.#log = log
  }

  async resolve(specifier: string, fromFile: string): Promise<readonly string[]> {
    const [head, ...rest] = specifier.split(PATH_SEPARATOR)
    if (head === undefined || !rest.every((segment) => SEGMENT.test(segment))) return []
    if (TOOLCHAIN_CRATES.has(head)) return []
    const crates = await this.#readCrates()
    const own = crateOf(crates, fromFile)
    const target = await this.#targetOf(own, fromFile)
    const moduleDirectory = target.isRoot ? posix.dirname(fromFile) : moduleDirectoryOf(fromFile)
    const fromRoot = (): string[] =>
      rest.length === 0 ? [...target.rootFiles] : [posix.join(target.directory, ...rest)]
    switch (head) {
      case "":
        // `::a` names the crate `a`, or under Rust 2015 the crate's own `a`.
        return own?.edition2015 === true ? fromRoot() : fromCrateNamed(crates, rest)
      case "crate":
        return fromRoot()
      case "self":
        return [
          rest.length === 0 ? withoutExtension(fromFile) : posix.join(moduleDirectory, ...rest),
        ]
      case "super":
        return superPath(moduleDirectory, rest, target)
    }
    if (!SEGMENT.test(head)) return []
    const segments = [head, ...rest]
    const named = fromCrateNamed(crates, segments)
    if (named.length > 0) return named
    // Since Rust 2018 a bare path names what the file's module declares, or a crate; Rust 2015
    // read a `use` path from the crate's root.
    const fromModule = posix.join(moduleDirectory, ...segments)
    if (own?.edition2015 !== true) return [fromModule]
    return [...new Set([fromModule, posix.join(target.directory, ...segments)])]
  }

  /**
   * The target a package's file is compiled into: the library for its root and the modules beside
   * it, the main binary for `src/main.rs`, the build script for `build.rs`, and under `src/bin`,
   * `tests`, `examples` or `benches`, the target the file is, or the one whose directory, holding
   * a `main.rs`, it is in.
   */
  async #targetOf(own: Crate | null, file: string): Promise<Target> {
    const root = own?.root ?? "."
    const libRoot = own?.libRoot ?? DEFAULT_LIB_ROOT
    const library = posix.dirname(libRoot)
    const sources = posix.join(root, "src")
    const relative = posix.relative(root, file)
    if (withoutExtension(file) === libRoot) {
      return { directory: library, rootFiles: [libRoot], isRoot: true }
    }
    if (relative === "src/main.rs" || relative === "build.rs") {
      return { directory: posix.dirname(file), rootFiles: [withoutExtension(file)], isRoot: true }
    }
    const parts = relative.split("/")
    for (const base of TARGET_DIRECTORIES) {
      if (!base.every((segment, at) => parts[at] === segment)) continue
      const directory = posix.join(root, ...base)
      const [name, next, ...deeper] = parts.slice(base.length)
      if (name === undefined) break
      if (next === undefined) {
        return { directory, rootFiles: [withoutExtension(file)], isRoot: true }
      }
      const targetDirectory = posix.join(directory, name)
      const main = posix.join(targetDirectory, "main")
      if (next === "main.rs" && deeper.length === 0) {
        return { directory: targetDirectory, rootFiles: [main], isRoot: true }
      }
      if (await this.#holdsFile(`${main}.rs`)) {
        return { directory: targetDirectory, rootFiles: [main], isRoot: false }
      }
      // A module of one of the directory's single-file targets: which, only its `mod` says.
      return { directory, rootFiles: [], isRoot: false }
    }
    if (library !== sources && !file.startsWith(`${library}/`) && file.startsWith(`${sources}/`)) {
      return { directory: sources, rootFiles: [posix.join(sources, "main")], isRoot: false }
    }
    const rootFiles = [libRoot]
    if (library === sources) rootFiles.push(posix.join(sources, "main"))
    return { directory: library, rootFiles, isRoot: false }
  }

  #holdsFile(file: string): Promise<boolean> {
    let known = this.#isFile.get(file)
    if (known === undefined) {
      known = stat(join(this.#workspaceRoot, file)).then(
        (stats) => stats.isFile(),
        (error: unknown) => {
          if (isMissing(error)) return false
          throw error
        },
      )
      this.#isFile.set(file, known)
    }
    return known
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
    const read = found.flatMap((member, index) => {
      const manifest = manifests[index]
      return manifest == null ? [] : [{ root: member.root, manifest }]
    })
    return read
      .map(
        ({ root, manifest }): Crate => ({
          root,
          libRoot: withoutExtension(posix.join(root, manifest.libPath)),
          name: manifest.packageName === null ? null : crateNameOf(manifest.packageName),
          edition2015: editionOf(manifest, root, read) === "2015",
        }),
      )
      .sort((a, b) => depthOf(b.root) - depthOf(a.root) || compareCodeUnit(a.root, b.root))
  }
}

interface FoundManifest {
  readonly root: string
  readonly manifest: CargoManifest
}

/**
 * The edition a package is compiled under: its own, Cargo's 2015 where it writes none, or the
 * nearest workspace's above it where it inherits one.
 */
function editionOf(
  manifest: CargoManifest,
  root: string,
  read: readonly FoundManifest[],
): string | null {
  if (manifest.edition !== INHERITED) return manifest.edition ?? "2015"
  const workspaces = read.filter(
    (other) => other.manifest.workspace !== null && contains(other.root, root),
  )
  const [nearest] = workspaces.sort((a, b) => depthOf(b.root) - depthOf(a.root))
  return nearest?.manifest.workspace?.edition ?? null
}

function fromCrateNamed(crates: readonly Crate[], [name, ...rest]: readonly string[]): string[] {
  const named = crates.find((crate) => crate.name === name)
  if (named === undefined) return []
  return [rest.length === 0 ? named.libRoot : posix.join(posix.dirname(named.libRoot), ...rest)]
}

function contains(directory: string, path: string): boolean {
  return directory === "." || path === directory || path.startsWith(`${directory}/`)
}

function depthOf(directory: string): number {
  return directory === "." ? 0 : directory.split("/").length
}

function crateOf(crates: readonly Crate[], file: string): Crate | null {
  return crates.find((crate) => contains(crate.root, file)) ?? null
}

// The modules a file other than a crate's root declares with `mod x;` are beside it for `mod.rs`,
// and in the directory its own name gives otherwise: `a/b.rs`'s `x` is `a/b/x.rs`.
function moduleDirectoryOf(file: string): string {
  const directory = posix.dirname(file)
  const stem = posix.basename(file, ".rs")
  return stem === "mod" ? directory : posix.join(directory, stem)
}

function superPath(moduleDirectory: string, rest: readonly string[], target: Target): string[] {
  let directory = posix.dirname(moduleDirectory)
  let at = 0
  while (rest[at] === "super") {
    directory = posix.dirname(directory)
    at++
  }
  const tail = rest.slice(at)
  if (tail.length > 0) return [posix.join(directory, ...tail)]
  return directory === target.directory ? [...target.rootFiles] : [directory]
}

function withoutExtension(file: string): string {
  return file.endsWith(".rs") ? file.slice(0, -3) : file
}
