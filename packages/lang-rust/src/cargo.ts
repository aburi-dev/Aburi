import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { parse as parseToml } from "smol-toml"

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

export function parseCargoManifest(text: string, file: string = CARGO_MANIFEST): CargoManifest {
  let config: Table
  try {
    config = parseToml(text) as Table
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message.split("\n", 1)[0] : String(cause)
    throw new Error(`${file} is not TOML that parses: ${reason}`, { cause })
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
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
  return parseCargoManifest(text, file)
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
    throw new Error(
      `${file}: \`${at}\` is not a list of strings, so the members it declares cannot be read.`,
    )
  }
  return value as string[]
}

function isTable(value: unknown): value is Table {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date)
  )
}
