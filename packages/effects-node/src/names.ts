import {
  exportedNamesOf,
  type PackagePath,
  type PluginInputOrigin,
  packagePathOf,
  packagePathOfReference,
  spelledArgument,
} from "@aburi/plugin-registry/plugin-input"
import type { CallSiteRef, FileSummary, PackageReference } from "@aburi/types"

/**
 * The packages that hand on the platform's own functions, or stand in for them, by the module each
 * is read as.
 */
const PLATFORM_PACKAGES: ReadonlyMap<string, string> = new Map([
  ["fs-extra", "fs"],
  ["fs-extra/esm", "fs"],
  ["graceful-fs", "fs"],
  ["execa", "execa"],
  ["zx", "zx"],
  ["cross-spawn", "cross-spawn"],
  ["dotenv", "dotenv"],
  ["ws", "ws"],
  ["isomorphic-ws", "ws"],
])

/** The npm packages the plugin reads beside the runtime's own modules. */
export const PLATFORM_PACKAGES_LIST: readonly string[] = [...PLATFORM_PACKAGES.keys()].filter(
  (name) => !name.includes("/"),
)

/** The runtime's modules, each by the name its exports are read under, `""` for a global's own. */
const RUNTIME_MODULES: ReadonlyMap<string, string> = new Map([
  ["fs", "fs"],
  ["fs/promises", "fs"],
  ["child_process", "child_process"],
  ["cluster", "cluster"],
  ["process", "process"],
  ["http", "http"],
  ["https", "https"],
  ["crypto", "crypto"],
  ["util", "util"],
  ["timers/promises", "timers/promises"],
  ["timers", ""],
  ["perf_hooks", ""],
])

/** The names nothing need import, as the leading name of what is read off them. */
const GLOBALS: ReadonlySet<string> = new Set([
  "Date",
  "Math",
  "Temporal",
  "WebSocket",
  "crypto",
  "performance",
  "process",
  "setImmediate",
  "setInterval",
  "setTimeout",
])

const GLOBAL_OBJECTS: ReadonlySet<string> = new Set(["global", "globalThis", "self", "window"])

const NODE_SCHEME = "node:"

/**
 * What a name the file writes is on the platform, spelled one way however the file reaches it:
 * `fs.readFile` for `readFile` of `node:fs/promises` and for `fs.promises.readFile`. `null` for a
 * name of anything else.
 */
export function platformNameOf(
  file: Pick<FileSummary, "imports">,
  written: string,
  binding: "global" | "import",
  origin: PluginInputOrigin,
): string | null {
  if (binding === "global") return globalNameOf(written.split("."))
  const path = packagePathOf(file.imports, written, origin)
  return path === null ? null : exportNameOf(path)
}

/** The same for a type, or a name an argument is, which nothing says the binding of. */
export function platformNameWritten(
  file: Pick<FileSummary, "imports" | "declared">,
  written: string,
  origin: PluginInputOrigin,
): string | null {
  const path = packagePathOf(file.imports, written, origin)
  if (path !== null) return exportNameOf(path)
  const segments = written.split(".")
  return file.declared?.has(segments[0] ?? "") === true ? null : globalNameOf(segments)
}

/** The same for a name another module writes. */
export function platformReferenceOf(reference: PackageReference): string | null {
  return exportNameOf(packagePathOfReference(reference))
}

/** The same for the function `path` leads to in the module a call of `require` gives in place. */
export function platformNameRequired(
  required: CallSiteRef | undefined,
  path: readonly string[],
): string | null {
  if (required?.target !== "require" || required.args === undefined) return null
  const source = spelledArgument(required.args, 0, { whole: true })
  return source === null ? null : exportNameOf({ source, path })
}

function globalNameOf(segments: readonly string[]): string | null {
  const names = GLOBAL_OBJECTS.has(segments[0] ?? "") ? segments.slice(1) : segments
  return GLOBALS.has(names[0] ?? "") ? names.join(".") : null
}

function exportNameOf({ source, path }: PackagePath): string | null {
  const module = moduleNameOf(source)
  if (module === null) return null
  const exported = exportedNamesOf(path)
  const names = HANDED_ON.has(`${module}.${exported[0]}`) ? exported.slice(1) : exported
  return [...(module === "" ? [] : [module]), ...names].join(".")
}

/** The exports that hold their module's functions over again. */
const HANDED_ON: ReadonlySet<string> = new Set(["fs.promises", "crypto.webcrypto"])

function moduleNameOf(source: string): string | null {
  const runtime = source.startsWith(NODE_SCHEME) ? source.slice(NODE_SCHEME.length) : source
  return RUNTIME_MODULES.get(runtime) ?? PLATFORM_PACKAGES.get(source) ?? null
}
