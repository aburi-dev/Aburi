import { type Stats, statSync } from "node:fs"
import { dirname, isAbsolute, join, resolve, win32 } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { RegistryError, VocabRegistry } from "@aburi/plugin-registry"
import type {
  Config,
  EffectPlugin,
  FrameworkPlugin,
  LanguagePlugin,
  PluginManifest,
} from "@aburi/types"
import { moduleResolve } from "import-meta-resolve"
import { assertNever, CliError, errorMessage } from "./errors"
import { pluginForDetectorId } from "./plugin-catalog"

export type PluginField = keyof LoadedPlugins & keyof Config

const PLUGIN_FIELDS: Readonly<Record<PluginField, PluginManifest["type"]>> = {
  languages: "lang",
  frameworks: "framework",
  effects: "effects",
}

export interface LoadedPlugins {
  languages: LanguagePlugin[]
  frameworks: FrameworkPlugin[]
  effects: EffectPlugin[]
  registry: VocabRegistry
  /** By manifest name. A plugin listed twice keeps its first entry, as the registry keeps it once. */
  listedIn: ReadonlyMap<string, PluginListing>
  /**
   * The file each plugin's module was loaded from, by manifest name; null where it was not loaded
   * from a file, or the caller imported the modules itself. A `frameworkHints` entry, whose rules
   * are in the config, is not listed.
   */
  modules: ReadonlyMap<string, string | null>
}

/** The config entry a plugin was loaded from: a plugin ref, or a `frameworkHints` entry's name. */
export interface PluginListing {
  readonly field: PluginField | "frameworkHints"
  readonly ref: string
}

export interface LoadPluginsOptions {
  config: Config
  workspaceRoot: string
  pluginRefRoot?: string
  importModule?: (specifier: string) => Promise<unknown>
  syntheticPlugins?: readonly FrameworkPlugin[]
}

export async function loadPlugins(options: LoadPluginsOptions): Promise<LoadedPlugins> {
  const loader = pluginLoader(options)
  // Every ref is resolved before any is imported, so a ref that names no plugin is refused as the
  // config error it is, whatever a ref before it would fail with.
  const entries = configuredPlugins(options.config).map((listing) => ({
    listing,
    specifier: loader.specifierOf(listing),
  }))
  for (const { listing, specifier } of entries) await loader.load(listing, specifier)
  for (const plugin of options.syntheticPlugins ?? []) loader.loadHint(plugin)
  return loader.loaded
}

/** A plugin ref of `languages`, `frameworks` or `effects`. */
export interface PluginRefListing extends PluginListing {
  readonly field: PluginField
}

/** The plugin refs of `config`, in the order a scan loads them. */
export function configuredPlugins(config: Config): PluginRefListing[] {
  return (Object.keys(PLUGIN_FIELDS) as PluginField[]).flatMap((field) =>
    (config[field] ?? []).map((ref) => ({ field, ref })),
  )
}

/** What loading one config entry added. */
export interface LoadedEntry {
  readonly manifest: PluginManifest
  /** The entry that loaded the same plugin before this one, which this one adds nothing to. */
  readonly repeats: PluginListing | null
}

/** Loads plugins into one registry an entry at a time, each step failing as `loadPlugins` fails. */
export interface PluginLoader {
  readonly loaded: LoadedPlugins
  /** The module `listing` imports; throws for a ref that names no plugin. */
  specifierOf(listing: PluginRefListing): string
  load(listing: PluginRefListing, specifier: string): Promise<LoadedEntry>
  loadHint(plugin: FrameworkPlugin): void
}

export function pluginLoader(
  options: Omit<LoadPluginsOptions, "config" | "syntheticPlugins">,
): PluginLoader {
  const registry = new VocabRegistry()
  const listedIn = new Map<string, PluginListing>()
  const modules = new Map<string, string | null>()
  const loaded: LoadedPlugins = {
    languages: [],
    frameworks: [],
    effects: [],
    registry,
    listedIn,
    modules,
  }
  const list = (name: string, listing: PluginListing) => {
    if (!listedIn.has(name)) listedIn.set(name, listing)
  }
  const loadedFrom = new Map<string, { plugin: AnyPlugin; listing: PluginListing }>()
  const pluginRefRoot = options.pluginRefRoot ?? options.workspaceRoot
  const importedFrom = new Map<string, string>()
  const importFn =
    options.importModule ??
    ((specifier: string) => defaultImport(specifier, pluginRefRoot, importedFrom))
  return {
    loaded,
    specifierOf: ({ field, ref }) => resolveSpecifier(ref, field, pluginRefRoot),
    async load(listing, specifier) {
      const { field, ref } = listing
      const module = await tryImport(importFn, specifier, ref)
      const plugin = pickPlugin(module, ref)
      assertListedUnderItsType(plugin, field, ref)
      registerManifest(registry, plugin.manifest, ref)
      const first = loadedFrom.get(plugin.manifest.name)
      if (first !== undefined) {
        if (first.plugin !== plugin) {
          throw twoModulesUnderOneManifest(plugin.manifest, first.listing.ref, ref)
        }
        // The same plugin again: routed twice, it would run twice and repeat in
        // `generator.plugins` and in the calls it declines.
        return { manifest: plugin.manifest, repeats: first.listing }
      }
      loadedFrom.set(plugin.manifest.name, { plugin, listing })
      const url = importedFrom.get(specifier)
      modules.set(
        plugin.manifest.name,
        url?.startsWith("file:") === true ? fileURLToPath(url) : null,
      )
      routePlugin(plugin, field, loaded)
      list(plugin.manifest.name, listing)
      return { manifest: plugin.manifest, repeats: null }
    },
    loadHint(plugin) {
      registerHint(registry, plugin.manifest)
      loaded.frameworks.push(plugin)
      list(plugin.manifest.name, hintListing(plugin.manifest))
    },
  }
}

function resolveSpecifier(ref: string, field: PluginField, pluginRefRoot: string): string {
  const refusal =
    windowsDriveRefusal(ref, process.platform, pluginRefRoot) ?? detectorIdRefusal(ref, field)
  if (refusal !== null) throw new CliError(refusal, "config-error")
  if (isAbsolute(ref) || ref.startsWith("./") || ref.startsWith("../")) {
    return pathToFileURL(resolve(pluginRefRoot, ref)).href
  }
  if (ref.startsWith("@") || ref.includes("/")) return ref
  return `@aburi/${ref}`
}

const NAME_PREFIX = {
  languages: "lang-",
  frameworks: "framework-",
  effects: "effects-",
} as const satisfies Record<PluginField, string>

export function detectorIdRefusal(ref: string, field: PluginField): string | null {
  if (!/^[a-z][a-z0-9]*$/.test(ref)) return null
  const prefix = NAME_PREFIX[field]
  const plugin = field === "effects" ? `${prefix}${ref}` : pluginForDetectorId(field, ref)
  const fix =
    plugin === undefined
      ? "Write the plugin's manifest name, its package id or a path to it."
      : `Write "${plugin}".`
  return `Plugin "${ref}" in "${field}" is not a plugin name: a bare name resolves to "@aburi/${ref}", and the plugins there are named "${prefix}<name>". ${fix}`
}

export function windowsDriveRefusal(
  ref: string,
  platform: NodeJS.Platform,
  pluginRefRoot: string,
): string | null {
  const { root } = win32.parse(ref)
  const drive = /^[A-Za-z]:/.exec(root)?.[0]
  const rest = ref.slice(root.length).replaceAll("\\", "/").replace(/^\/+/, "")
  if (platform !== "win32") {
    if (drive === undefined) return null
    return `Plugin "${ref}" names the Windows drive ${drive}, which this platform does not have. Write a path that exists here, or one relative to the workspace root starting with "./".`
  }
  if (root === "/" || root === "\\") {
    const base = win32.parse(win32.resolve(pluginRefRoot)).root.replaceAll("\\", "/")
    return `Plugin "${ref}" names no drive, so it would take the drive of the workspace root. Write the drive in: "${base}${rest}".`
  }
  if (drive !== undefined && root === drive) {
    return `Plugin "${ref}" names drive ${drive} but does not start at its root, so it would resolve against whatever directory is current on that drive. Start it at the root: "${drive}/${rest}".`
  }
  return null
}

/** A hint's synthesised manifest names the framework the `frameworkHints` entry is named after. */
function hintName(manifest: PluginManifest): string {
  return manifest.provides.frameworks[0] ?? manifest.name
}

export function hintListing(manifest: PluginManifest): PluginListing {
  return { field: "frameworkHints", ref: hintName(manifest) }
}

function registerHint(registry: VocabRegistry, manifest: PluginManifest): void {
  try {
    registry.registerHint(manifest)
  } catch (error) {
    if (!(error instanceof RegistryError)) throw error
    throw new CliError(
      `frameworkHints entry "${hintName(manifest)}" cannot be registered: ${error.message}`,
      "config-error",
      { cause: error },
    )
  }
}

function registerManifest(registry: VocabRegistry, manifest: PluginManifest, ref: string): void {
  try {
    registry.register(manifest)
  } catch (error) {
    if (!(error instanceof RegistryError)) throw error
    throw new CliError(`Plugin "${ref}" cannot be registered: ${error.message}`, "plugin-error", {
      cause: error,
    })
  }
}

// The registry knows a plugin by its manifest alone, so running either module would drop the
// other's code without a word.
function twoModulesUnderOneManifest(
  manifest: PluginManifest,
  first: string,
  ref: string,
): CliError {
  return new CliError(
    `Plugin "${ref}" cannot be registered: it loads other code than "${first}" under the same manifest, "${manifest.name}" ${manifest.version}. List the one to run.`,
    "plugin-error",
  )
}

async function tryImport(
  importFn: (specifier: string) => Promise<unknown>,
  specifier: string,
  originalRef: string,
): Promise<Record<string, unknown>> {
  try {
    const value = await importFn(specifier)
    if (value === null || typeof value !== "object") {
      throw new CliError(
        `Plugin "${originalRef}" resolved to a ${typeof value}, not a module.`,
        "plugin-error",
      )
    }
    return value as Record<string, unknown>
  } catch (error) {
    if (error instanceof CliError) throw error
    throw new CliError(
      `Failed to import plugin "${originalRef}" (resolved to "${specifier}"): ${errorMessage(error)}`,
      "plugin-error",
      { cause: error },
    )
  }
}

interface AnyPlugin {
  manifest: PluginManifest
  [key: string]: unknown
}

function pickPlugin(module: Record<string, unknown>, ref: string): AnyPlugin {
  const candidates: unknown[] = []
  if ("default" in module) candidates.push(module.default)
  if ("plugin" in module) candidates.push(module.plugin)
  for (const value of Object.values(module)) candidates.push(value)
  const plugins = candidates.filter(isPluginLike)
  // An export may hold part of a manifest for the plugin beside it to spread.
  const picked = plugins.find(declaresNameAndType) ?? plugins[0]
  if (picked !== undefined) return picked
  throw new CliError(
    `Plugin "${ref}" module has no export carrying a \`manifest\` field. Export the plugin object as default, as \`plugin\`, or under any name.`,
    "plugin-error",
  )
}

// The manifest's fields are unread here: the registry names the one it refuses.
function isPluginLike(value: unknown): value is AnyPlugin {
  if (typeof value !== "object" || value === null) return false
  const manifest = (value as { manifest?: unknown }).manifest
  return typeof manifest === "object" && manifest !== null
}

function declaresNameAndType({ manifest }: AnyPlugin): boolean {
  const { name, type }: { name: unknown; type: unknown } = manifest
  return typeof name === "string" && typeof type === "string"
}

function assertListedUnderItsType(plugin: AnyPlugin, field: PluginField, ref: string): void {
  const type: unknown = plugin.manifest.type
  if (type === PLUGIN_FIELDS[field]) return
  const declares =
    type === undefined
      ? `no type. Declare "type": "${PLUGIN_FIELDS[field]}"`
      : `type ${JSON.stringify(type)}`
  throw new CliError(
    `Plugin "${ref}" is listed under ${field} but its manifest declares ${declares}.`,
    "plugin-error",
  )
}

function routePlugin(plugin: AnyPlugin, field: PluginField, into: LoadedPlugins): void {
  switch (field) {
    case "languages":
      into.languages.push(plugin as unknown as LanguagePlugin)
      break
    case "frameworks":
      into.frameworks.push(plugin as unknown as FrameworkPlugin)
      break
    case "effects":
      into.effects.push(plugin as unknown as EffectPlugin)
      break
    default:
      assertNever(field, "plugin field")
  }
}

// Resolved before it is imported, so the module the scan's code identity reads is the one loaded.
async function defaultImport(
  specifier: string,
  pluginRefRoot: string,
  importedFrom: Map<string, string>,
): Promise<unknown> {
  const url = pluginUrl(specifier, pluginRefRoot)
  importedFrom.set(specifier, url)
  return import(url)
}

function pluginUrl(specifier: string, pluginRefRoot: string): string {
  if (URL.canParse(specifier)) return specifier
  // The project's own install comes first, so a CLI run from elsewhere, as `pnpm dlx` or a global
  // install runs it, loads the plugin the project pinned.
  const installed = workspacePackageUrl(specifier, pluginRefRoot)
  if (installed !== null) return installed
  const cli = fileURLToPath(new URL(".", import.meta.url))
  try {
    return moduleResolve(specifier, new URL(import.meta.url), importConditions()).href
  } catch (error) {
    // Of a package the CLI holds, Node's report says what is missing; of one it does not, Node
    // names only the CLI's side of the search.
    if (!isMissingModule(error) || installedPackage(specifier, cli) !== null) throw error
    throw new Error(
      `Cannot find package '${specifier}' in ${pluginRefRoot} or a directory above it, nor where the CLI runs from (${cli})`,
      { cause: error },
    )
  }
}

/**
 * The URL the workspace's own modules would import `specifier` from, or `null` when the workspace
 * holds no such package. One it holds but that does not resolve throws: that install is the one to fix.
 */
function workspacePackageUrl(specifier: string, workspaceRoot: string): string | null {
  const directory = installedPackage(specifier, workspaceRoot)
  if (directory === null) return null
  // Resolved from inside the package, so its own manifest is the one read: the workspace's is a
  // scan's to report on, and Node's own reading of one tolerates what this resolver's does not.
  const parent = pathToFileURL(join(directory, "package.json"))
  return moduleResolve(specifier, parent, importConditions()).href
}

/**
 * The directory Node's walk up from `from` stops at for the package `specifier` names, when it
 * holds a manifest: one without is what an interrupted or pruned install leaves, not a package.
 */
export function installedPackage(specifier: string, from: string): string | null {
  const name = packageNameOf(specifier)
  if (name === null) return null
  for (let directory = resolve(from); ; directory = dirname(directory)) {
    const candidate = join(directory, "node_modules", name)
    if (statOf(candidate)?.isDirectory() === true) {
      return statOf(join(candidate, "package.json"))?.isFile() === true ? candidate : null
    }
    if (dirname(directory) === directory) return null
  }
}

// Node's walk passes over what it cannot stat, as it does over what is not there.
function statOf(path: string): Stats | null {
  try {
    return statSync(path, { throwIfNoEntry: false }) ?? null
  } catch {
    return null
  }
}

function packageNameOf(specifier: string): string | null {
  const [first = "", second = ""] = specifier.split("/")
  if (!first.startsWith("@")) return first === "" ? null : first
  return second === "" ? null : `${first}/${second}`
}

/** The conditions this process's own `import` matches an `exports` map against. */
export function importConditions(): Set<string> {
  // Node turns `module-sync` off with `require(esm)`.
  const conditions = new Set(
    process.features.require_module ? ["node", "import", "module-sync"] : ["node", "import"],
  )
  const args = [...nodeOptionsArgs(process.env.NODE_OPTIONS ?? ""), ...process.execArgv]
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? ""
    if (arg.startsWith(CONDITIONS_FLAG)) {
      conditions.add(arg.slice(CONDITIONS_FLAG.length))
    } else if (arg === "--conditions" || arg === "-C") {
      index += 1
      const value = args[index]
      if (value !== undefined) conditions.add(value)
    }
  }
  return conditions
}

const CONDITIONS_FLAG = "--conditions="

/** `NODE_OPTIONS` split as Node splits it: at spaces outside double quotes, `\` escaping inside them. */
function nodeOptionsArgs(text: string): string[] {
  const args: string[] = []
  let arg: string | null = null
  let quoted = false
  for (let index = 0; index < text.length; index += 1) {
    let char = text.charAt(index)
    if (char === "\\" && quoted) {
      index += 1
      char = text.charAt(index)
    } else if (char === " " && !quoted) {
      if (arg !== null) args.push(arg)
      arg = null
      continue
    } else if (char === '"') {
      quoted = !quoted
      continue
    }
    arg = (arg ?? "") + char
  }
  if (arg !== null) args.push(arg)
  return args
}

function isMissingModule(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ERR_MODULE_NOT_FOUND"
}
