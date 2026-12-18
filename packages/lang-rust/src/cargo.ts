import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { describeError, isMissing, settledValue } from "@aburi/tree-sitter-support"
import type { Logger } from "@aburi/types"
import { parse as parseToml, TomlError } from "smol-toml"

export const CARGO_MANIFEST = "Cargo.toml"

/** What a `Cargo.toml` declares that Aburi reads. */
export interface CargoManifest {
  /** `package.name`; null for a virtual manifest, which declares a workspace alone. */
  readonly packageName: string | null
  /** Where the library's root file is, from the manifest's directory: `lib.path`, or `src/lib.rs`. */
  readonly libPath: string
  /**
   * `package.edition`: the edition the package writes, `inherited` where it takes the workspace's
   * (`edition.workspace = true`), null where it writes none, which Cargo reads as 2015.
   */
  readonly edition: string | typeof INHERITED | null
  /**
   * `workspace.members`, `workspace.exclude` and the edition `workspace.package` gives the members
   * that inherit it; null where the manifest declares no workspace.
   */
  readonly workspace: {
    readonly members: readonly string[]
    readonly exclude: readonly string[]
    readonly edition: string | null
  } | null
  /** The packages the crate depends on, by the names they are published under, development's included. */
  readonly dependencies: readonly string[]
}

type Table = Readonly<Record<string, unknown>>

const DEFAULT_LIB_PATH = "src/lib.rs"

export const INHERITED = "inherited"

/** A `Cargo.toml` Cargo would refuse: TOML that does not parse, or a key of another shape. */
export class MalformedCargoManifest extends Error {}

export function parseCargoManifest(text: string, file: string = CARGO_MANIFEST): CargoManifest {
  let config: Table
  try {
    config = parseToml(text) as Table
  } catch (cause) {
    if (!(cause instanceof TomlError)) throw cause
    // The message goes on with the lines around the fault, which the line and column point to.
    const reason = cause.message.split("\n", 1)[0]?.replace(/^Invalid TOML document: /, "")
    throw new MalformedCargoManifest(
      `${file} is not TOML that parses, at line ${cause.line}, column ${cause.column}: ${reason}`,
      { cause },
    )
  }
  const at = new ManifestKeys(file)
  const pkg = at.table(config, "package")
  const lib = at.table(config, "lib")
  const workspace = at.table(config, "workspace")
  const shared = workspace === null ? null : at.table(workspace, "package", "workspace.package")
  return {
    packageName: pkg === null ? null : at.string(pkg, "name", "package.name"),
    libPath: (lib === null ? null : at.string(lib, "path", "lib.path")) ?? DEFAULT_LIB_PATH,
    edition: pkg === null ? null : at.edition(pkg),
    workspace:
      workspace === null
        ? null
        : {
            members: at.strings(workspace, "members", "workspace.members"),
            exclude: at.strings(workspace, "exclude", "workspace.exclude"),
            edition:
              shared === null ? null : at.string(shared, "edition", "workspace.package.edition"),
          },
    dependencies: dependencyNames(config, at),
  }
}

// A dependency is keyed by the name the crate reads it by; `package` names what it is published as.
function dependencyNames(config: Table, at: ManifestKeys): string[] {
  const tables = ["dependencies", "dev-dependencies"].map((key) => at.table(config, key))
  const names = tables.flatMap((table) =>
    table === null
      ? []
      : Object.entries(table).map(([key, value]) =>
          isTable(value) && typeof value.package === "string" ? value.package : key,
        ),
  )
  return [...new Set(names)]
}

/** Reads a manifest's keys, refusing one of another shape than Cargo reads, as Cargo does. */
class ManifestKeys {
  readonly #file: string

  constructor(file: string) {
    this.#file = file
  }

  /** The table `key` holds; null where the key is absent. */
  table(table: Table, key: string, at: string = key): Table | null {
    const value = table[key]
    if (value === undefined) return null
    if (!isTable(value)) throw this.#malformed(at, "is not a table")
    return value
  }

  /** The string `key` holds; null where the key is absent. */
  string(table: Table, key: string, at: string): string | null {
    const value = table[key]
    if (value === undefined) return null
    if (typeof value !== "string") throw this.#malformed(at, "is not a string")
    return value
  }

  /** The strings `key` lists; none where the key is absent. */
  strings(table: Table, key: string, at: string): string[] {
    const value = table[key]
    if (value === undefined) return []
    if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
      throw this.#malformed(at, "is not a list of strings")
    }
    return value as string[]
  }

  edition(pkg: Table): string | typeof INHERITED | null {
    const value = pkg.edition
    if (isTable(value) && value.workspace === true) return INHERITED
    if (isTable(value))
      throw this.#malformed("package.edition", "is not a string or `{ workspace = true }`")
    return this.string(pkg, "edition", "package.edition")
  }

  #malformed(at: string, fault: string): MalformedCargoManifest {
    return new MalformedCargoManifest(`${this.#file}: \`${at}\` ${fault}`)
  }
}

/** The name a crate's code reads a package by: its name with each `-` written `_`. */
export function crateNameOf(packageName: string): string {
  return packageName.replaceAll("-", "_")
}

export async function readCargoManifest(
  workspaceRoot: string,
  file: string,
): Promise<CargoManifest | null> {
  let text: string
  try {
    text = await readFile(join(workspaceRoot, file), "utf8")
  } catch (cause) {
    if (isMissing(cause)) return null
    throw new Error(`${file} could not be read: ${describeError(cause)}`, { cause })
  }
  return parseCargoManifest(text, file)
}

/**
 * The manifests a search of the tree found, in its order, each null where Cargo would refuse it:
 * such a file is no package Cargo builds, as a test's fixture may be, so the search passes over it
 * and says so.
 */
export async function readFoundCargoManifests(
  workspaceRoot: string,
  files: readonly string[],
  log: Logger,
): Promise<(CargoManifest | null)[]> {
  const read = await Promise.allSettled(
    files.map((file) =>
      readCargoManifest(workspaceRoot, file).catch((error: unknown) => {
        if (error instanceof MalformedCargoManifest) return error
        throw error
      }),
    ),
  )
  return read.map(settledValue).map((manifest) => {
    if (!(manifest instanceof MalformedCargoManifest)) return manifest
    log.warn(`${manifest.message}, so the search for Cargo packages passes over it.`)
    return null
  })
}

function isTable(value: unknown): value is Table {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date)
  )
}
