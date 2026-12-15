import { readFile } from "node:fs/promises"
import { join } from "node:path"
import type { Logger } from "@aburi/types"
import { parse as parseToml, TomlError } from "smol-toml"

export const CARGO_MANIFEST = "Cargo.toml"

/** What a `Cargo.toml` declares that Aburi reads. */
export interface CargoManifest {
  /** `package.name`; null for a virtual manifest, which declares a workspace alone. */
  readonly packageName: string | null
  /** Where the library's root file is, from the manifest's directory: `lib.path`, or `src/lib.rs`. */
  readonly libPath: string
  /** `workspace.members` and `workspace.exclude`; null where the manifest declares no workspace. */
  readonly workspace: {
    readonly members: readonly string[]
    readonly exclude: readonly string[]
  } | null
  /** The packages the crate depends on, by the names they are published under, development's included. */
  readonly dependencies: readonly string[]
}

type Table = Readonly<Record<string, unknown>>

const DEFAULT_LIB_PATH = "src/lib.rs"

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
  const pkg = tableIn(config, "package")
  const lib = tableIn(config, "lib")
  const workspace = tableIn(config, "workspace")
  return {
    packageName: typeof pkg?.name === "string" ? pkg.name : null,
    libPath: typeof lib?.path === "string" ? lib.path : DEFAULT_LIB_PATH,
    workspace:
      workspace === null
        ? null
        : {
            members: stringList(workspace.members, "workspace.members", file),
            exclude: stringList(workspace.exclude, "workspace.exclude", file),
          },
    dependencies: dependencyNames(config),
  }
}

// A dependency is keyed by the name the crate reads it by; `package` names what it is published as.
function dependencyNames(config: Table): string[] {
  const tables = [config.dependencies, config["dev-dependencies"]]
  const names = tables.flatMap((table) =>
    isTable(table)
      ? Object.entries(table).map(([key, value]) =>
          isTable(value) && typeof value.package === "string" ? value.package : key,
        )
      : [],
  )
  return [...new Set(names)]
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
    const reason = cause instanceof Error ? cause.message : String(cause)
    throw new Error(`${file} could not be read: ${reason}`, { cause })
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
  const read = await Promise.all(
    files.map((file) =>
      readCargoManifest(workspaceRoot, file).catch((error: unknown) => {
        if (error instanceof MalformedCargoManifest) return error
        throw error
      }),
    ),
  )
  return read.map((manifest) => {
    if (!(manifest instanceof MalformedCargoManifest)) return manifest
    log.warn(`${manifest.message}, so the search for Cargo packages passes over it.`)
    return null
  })
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === "ENOENT" || code === "ENOTDIR"
}

function tableIn(table: Table, key: string): Table | null {
  const value = table[key]
  return isTable(value) ? value : null
}

function stringList(value: unknown, at: string, file: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
    throw new MalformedCargoManifest(`${file}: \`${at}\` is not a list of strings`)
  }
  return value as string[]
}

function isTable(value: unknown): value is Table {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date)
  )
}
