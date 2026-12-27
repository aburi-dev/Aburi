import { statSync } from "node:fs"
import { open } from "node:fs/promises"
import { basename, dirname, extname, join, resolve } from "node:path"
import { CONFIG_FILENAMES, configsIn } from "@aburi/config"
import {
  CORE_IMPLIED_FRAMEWORKS,
  type CommandSearch,
  CoreError,
  commandSearchOf,
  detectComponents,
  detectJsPackageManagerTool,
  detectManagers,
  findCommand,
  type LanguageFileCount,
  languagesInNoComponent,
  probeLspServer,
  serverCommandSearch,
  type UnnameableRoot,
  type UnresolvedDeclaration,
} from "@aburi/core"
import {
  CONFIG_SCHEMA_URL,
  CORE_FRAMEWORK_DETECTION,
  type Config,
  type LanguagePlugin,
} from "@aburi/types"
import type { LogLevel } from "../env"
import { CliError, errorMessage } from "../errors"
import { EXIT, type ExitCode } from "../exit-codes"
import { directoriesUpTo, pathKind, samePlace } from "../fs-probe"
import { createLogger, type LogWrite } from "../logger"
import { outputIsADirectory, writeOutputFile } from "../output-file"
import {
  effectsPluginForDependency,
  FRAMEWORK_TO_EFFECTS_PLUGINS,
  FRAMEWORK_TO_PLUGIN,
  LANGUAGE_TO_PLUGIN,
  type LanguageServer,
  languageServerOf,
  PROJECT_DETECTING_PLUGINS,
} from "../plugin-catalog"
import { installedPackage, loadPlugins } from "../plugin-loader"
import { resolveWorkspaceRoot } from "../workspace-root"
import { graphViewsPassedOver } from "./graph"
import { componentSearchFailure } from "./scan-components"

const CONFIG_ARTEFACT = "the config"

export interface InitOptions {
  respectGitignore?: boolean
  cwd?: string
  /**
   * Default: the config discovery reads from the working directory up to the workspace root, or
   * `aburi.json` at that root where it reads none.
   */
  output?: string
  force?: boolean
  withSuggestions?: boolean
  /**
   * The directories past the workspace root's installed commands that a language server's command
   * is looked for in (default: this process's `PATH`).
   */
  commandSearch?: CommandSearch
  logLevel?: LogLevel
  log?: LogWrite
}

/**
 * A server the config's `lsp.servers` names, and whether `init` found its command among the
 * workspace root's installed commands or on `PATH`, where a scan looks for it too.
 */
export interface DetectedLanguageServer {
  language: string
  command: string
  found: boolean
  /**
   * Why the command found is no server to turn on, said of one an earlier release of its package
   * installs without the server; `null` for any other.
   */
  refusal: string | null
}

export interface InitReport {
  outputPath: string
  workspaceRoot: string
  detectedManagers: string[]
  detectedLanguages: string[]
  /** Those of `detectedLanguages` no file is written in: the default of a Component without one. */
  defaultedLanguages: string[]
  detectedFrameworks: string[]
  /** The effects plugins written to `effects`, for the dependencies the workspace's manifests name. */
  effectsPlugins: string[]
  componentCount: number
  /** The languages of the files no Component written holds. */
  outsideLanguages: readonly LanguageFileCount[]
  /** The packages not installed whose workspace detectors may find the projects of those files. */
  uninstalledDetectors: readonly string[]
  /**
   * Those whose detectors may find projects in the Components written, and the frameworks a
   * manifest only they read depends on.
   */
  uninstalledComponentDetectors: readonly string[]
  suggestedPlugins: readonly string[]
  /** The command that installs `suggestedPlugins` at the workspace root, or `null` when it names none. */
  installCommand: string | null
  /** The servers written under `lsp.servers`; `lsp.enabled` is written false whatever was found. */
  languageServers: readonly DetectedLanguageServer[]
  /**
   * Under `withSuggestions`, the command that installs the package of each server whose command was
   * not found or serves nothing, or `null` when there is no such server.
   */
  languageServerInstallCommand: string | null
  unmappedLanguages: readonly string[]
  unresolvedDeclarations: readonly UnresolvedDeclaration[]
  unnameableRoots: readonly UnnameableRoot[]
  /**
   * Why the installed language plugins could not be loaded, so that none of their workspace
   * detectors was asked; `null` when each was, or none is installed.
   */
  languagePluginFailure: string | null
  fellBackToSingleComponent: boolean
  unmappedFrameworks: readonly string[]
  overwrote: boolean
  /** The config beside `outputPath` discovery read until now and no longer does; `null` for none. */
  hidden: string | null
  exitCode: ExitCode
}

export async function runInit(options: InitOptions = {}): Promise<InitReport> {
  const cwd = options.cwd ?? process.cwd()
  const workspaceRoot = await resolveWorkspaceRoot(cwd)
  const { outputPath, hidden } = await configToWrite(cwd, workspaceRoot, options)

  const existing = await pathKind(outputPath)
  if (existing === "directory") {
    throw outputIsADirectory({ command: "init", artefact: CONFIG_ARTEFACT, path: outputPath })
  }
  if (existing === "file" && !options.force) {
    throw new CliError(
      `${outputPath} already exists. Use --force to overwrite or pass --output <path> to write elsewhere.`,
      "input-error",
    )
  }

  const { respectGitignore } = options
  const languagePlugins = await installedLanguagePlugins(workspaceRoot)
  const logger = createLogger({
    ...(options.logLevel === undefined ? {} : { minimum: options.logLevel }),
    ...(options.log === undefined ? {} : { write: options.log }),
  })
  const managers = await detectManagers(workspaceRoot, {
    respectGitignore,
    languages: languagePlugins.languages,
    logger,
  }).catch((error: unknown) => {
    throw detectionFailure(error)
  })
  // No framework plugin is loaded here, so Aburi's own table is all detection reads.
  const { passOver, passesOverDirectory } = graphViewsPassedOver(logger.warn)
  const { components, dependencyNames, withoutLanguage } = await detectComponents({
    workspaceRoot,
    ignore: passOver,
    passesOverDirectory,
    respectGitignore,
    managers,
    frameworkDetection: CORE_FRAMEWORK_DETECTION,
  }).catch((error: unknown) => {
    throw detectionFailure(error)
  })

  const outsideLanguages = await languagesInNoComponent(workspaceRoot, components, {
    ignore: passOver,
    passesOverDirectory,
    respectGitignore,
  }).catch((error: unknown) => {
    throw detectionFailure(error)
  })

  const heldLanguages = new Set<string>(outsideLanguages.map(({ language }) => language))
  const languageSet = new Set(heldLanguages)
  const frameworkSet = new Set<string>()
  const languageless = new Set(withoutLanguage)
  for (const component of components) {
    for (const language of component.languages) {
      languageSet.add(language)
      if (!languageless.has(component.id)) heldLanguages.add(language)
    }
    for (const framework of component.frameworks ?? []) frameworkSet.add(framework)
  }

  const frameworks = frameworkPluginRefs(frameworkSet)
  const effects = effectsPluginRefs(new Set(dependencyNames), frameworks)
  const languages = pluginRefsFor(languageSet, LANGUAGE_TO_PLUGIN)
  const uninstalledDetectors = uninstalledDetectorsOf(
    workspaceRoot,
    outsideLanguages.map(({ language }) => language),
  )
  const yarnWorkspace = managers.managers.some((manager) => manager.tool === "yarn")
  const suggestions = options.withSuggestions
    ? uninstalledPackages(workspaceRoot, suggestPluginsFor(languages, frameworks, effects))
    : []
  const command =
    suggestions.length === 0
      ? null
      : await installCommand(workspaceRoot, suggestions, yarnWorkspace)
  const servers = serversFor(languages, workspaceRoot)
  const detectedServers = await detectServers(
    servers,
    workspaceRoot,
    options.commandSearch ?? commandSearchOf(process.env),
  )
  // A package that is installed but whose command was not found is named all the same: its
  // install is what is missing the command.
  const serverPackages = options.withSuggestions
    ? [
        ...new Set(
          detectedServers.flatMap((server) =>
            server.found && server.refusal === null ? [] : [server.package],
          ),
        ),
      ]
    : []
  const serverCommand =
    serverPackages.length === 0
      ? null
      : await installCommand(workspaceRoot, serverPackages, yarnWorkspace)
  const contents = renderConfig({
    languages,
    frameworks,
    effects,
    components: components.map((component) => ({
      id: component.id,
      name: component.name,
      roots: [...component.roots].sort(),
      languages: [...component.languages].sort(),
      frameworks: [...(component.frameworks ?? [])].sort(),
    })),
    servers,
    // JSON has no comments, and a `.json` file is read by more than Aburi.
    banner: command !== null && extname(outputPath).toLowerCase() === ".jsonc" ? command : null,
  })

  await writeOutputFile({ command: "init", artefact: CONFIG_ARTEFACT, path: outputPath }, contents)

  return {
    outputPath,
    workspaceRoot,
    detectedManagers: managers.managers.map((manager) => manager.tool),
    detectedLanguages: [...languageSet].sort(),
    defaultedLanguages: [...languageSet].filter((id) => !heldLanguages.has(id)).sort(),
    detectedFrameworks: [...frameworkSet].sort(),
    effectsPlugins: effects,
    componentCount: components.length,
    outsideLanguages,
    uninstalledDetectors,
    uninstalledComponentDetectors: uninstalledDetectorsOf(
      workspaceRoot,
      components.flatMap(({ languages }) => languages),
    ).filter((detector) => !uninstalledDetectors.includes(detector)),
    suggestedPlugins: suggestions,
    installCommand: command,
    languageServers: detectedServers.map(({ language, command, found, refusal }) => ({
      language,
      command,
      found,
      refusal,
    })),
    languageServerInstallCommand: serverCommand,
    unmappedLanguages: unmappedIds(languageSet, LANGUAGE_TO_PLUGIN),
    unmappedFrameworks: unmappedFrameworksOf(components, FRAMEWORK_TO_PLUGIN),
    unresolvedDeclarations: managers.unresolved,
    unnameableRoots: managers.unnameableRoots,
    languagePluginFailure: languagePlugins.failure,
    fellBackToSingleComponent: managers.workspaces.length === 0,
    overwrote: existing === "file",
    hidden,
    exitCode: EXIT.SUCCESS,
  }
}

async function configToWrite(
  cwd: string,
  workspaceRoot: string,
  { output, force }: Pick<InitOptions, "output" | "force">,
): Promise<Pick<InitReport, "outputPath" | "hidden">> {
  if (output === undefined) {
    for (const directory of directoriesUpTo(workspaceRoot, resolve(cwd))) {
      const read = await configReadIn(directory)
      if (read !== null) return { outputPath: read, hidden: null }
    }
    return { outputPath: join(workspaceRoot, "aburi.json"), hidden: null }
  }
  const outputPath = resolve(cwd, output)
  const name = basename(outputPath)
  const place = CONFIG_FILENAMES.indexOf(name.toLowerCase())
  if (place === -1) return { outputPath, hidden: null }
  const read = await configReadIn(dirname(outputPath))
  if (read === null) return { outputPath, hidden: null }
  if (!CONFIG_FILENAMES.includes(name) && !(await ignoresCase(read))) {
    return { outputPath, hidden: null }
  }
  const readPlace = CONFIG_FILENAMES.indexOf(basename(read))
  if (readPlace < place) {
    throw new CliError(
      `Discovery reads ${read} first, so it would never read ${outputPath} beside it. Pass --output ${read} --force to overwrite the one it reads, or remove that one.`,
      "input-error",
    )
  }
  if (readPlace === place) return { outputPath, hidden: null }
  if (!force) {
    throw new CliError(
      `Discovery would read ${outputPath} first, and never ${read}, the config beside it. Use --force to write it all the same, or pass --output ${read} --force to overwrite the one it reads.`,
      "input-error",
    )
  }
  return { outputPath, hidden: read }
}

/** The config discovery reads in the directory, `null` for none. */
async function configReadIn(directory: string): Promise<string | null> {
  try {
    return (await configsIn(directory))[0] ?? null
  } catch (error) {
    throw new CliError(
      `aburi init could not tell whether a config already stands in ${directory}: ${errorMessage(error)}`,
      "runtime-error",
      { cause: error },
    )
  }
}

/** Whether the directory of `path`, a config that stands there, answers to its name in any case. */
function ignoresCase(path: string): Promise<boolean> {
  return samePlace(path, join(dirname(path), basename(path).toUpperCase()))
}

/**
 * The catalog's language plugins installed where a scan of the workspace would load them from,
 * loaded for their workspace detectors alone: a member only a plugin detects has to be among the
 * Components written, since every later scan reads those. A broken install is the scan's to
 * refuse, so here it costs the detectors and a warning.
 */
async function installedLanguagePlugins(
  workspaceRoot: string,
): Promise<{ languages: LanguagePlugin[]; failure: string | null }> {
  const installed = [...new Set(LANGUAGE_TO_PLUGIN.values())]
    .sort()
    .filter((plugin) => installedFrom(workspaceRoot, `@aburi/${plugin}`))
  if (installed.length === 0) return { languages: [], failure: null }
  try {
    const { languages } = await loadPlugins({ config: { languages: installed }, workspaceRoot })
    return { languages, failure: null }
  } catch (error) {
    if (!(error instanceof CliError)) throw error
    return { languages: [], failure: error.message }
  }
}

/** The packages of the plugins not installed whose detectors find projects of the languages. */
function uninstalledDetectorsOf(workspaceRoot: string, languages: readonly string[]): string[] {
  return uninstalledPackages(
    workspaceRoot,
    pluginRefsFor(new Set(languages), LANGUAGE_TO_PLUGIN)
      .filter((plugin) => PROJECT_DETECTING_PLUGINS.has(plugin))
      .map((plugin) => `@aburi/${plugin}`),
  )
}

function pluginRefsFor(
  detected: ReadonlySet<string>,
  table: ReadonlyMap<string, string>,
): string[] {
  const out = new Set<string>()
  for (const id of detected) {
    const ref = table.get(id)
    if (ref !== undefined) out.add(ref)
  }
  return [...out].sort()
}

function effectsPluginRefs(
  dependencies: ReadonlySet<string>,
  frameworks: readonly string[],
): string[] {
  const refs = [...dependencies].flatMap((name) => effectsPluginForDependency(name) ?? [])
  const reached = frameworks.flatMap((plugin) => FRAMEWORK_TO_EFFECTS_PLUGINS.get(plugin) ?? [])
  const rank = (plugin: string) => SHAPE_READING_EFFECTS_PLUGINS.indexOf(plugin)
  return [...new Set([...refs, ...reached])].sort().sort((a, b) => rank(a) - rank(b))
}

/**
 * Asked last, in this order, since the first effects plugin to claim a call wins: beside an import
 * of its ORM each of the first two takes a call of the ORM's shape on any receiver, and
 * `effects-sql` a statement handed to a `db`, which is the ORM's where there is one.
 */
const SHAPE_READING_EFFECTS_PLUGINS: readonly string[] = [
  "effects-drizzle",
  "effects-prisma",
  "effects-sql",
]

// Express's plugin classifies a route call on a receiver it cannot trace to `express` at medium.
const ANY_RECEIVER_FRAMEWORK_PLUGINS: ReadonlySet<string> = new Set(["framework-express"])

/**
 * In name order, but the first framework plugin to classify a Symbol wins: a plugin that reads any
 * receiver goes after those that need their framework's import, and the plugin of a framework
 * another is built on goes last, or React's would take a route module's component.
 */
function frameworkPluginRefs(detected: ReadonlySet<string>): string[] {
  const underneath = new Set(
    [...detected].flatMap((id) =>
      (CORE_IMPLIED_FRAMEWORKS.get(id) ?? []).flatMap(
        (base) => FRAMEWORK_TO_PLUGIN.get(base) ?? [],
      ),
    ),
  )
  const rank = (plugin: string) =>
    underneath.has(plugin) ? 2 : ANY_RECEIVER_FRAMEWORK_PLUGINS.has(plugin) ? 1 : 0
  return pluginRefsFor(detected, FRAMEWORK_TO_PLUGIN).sort((a, b) => rank(a) - rank(b))
}

function serversFor(languagePlugins: readonly string[], workspaceRoot: string): LanguageServer[] {
  const tsserver = shipsTsserver(workspaceRoot)
  return languagePlugins.flatMap((plugin) => {
    const server = languageServerOf(plugin, tsserver)
    return server === null ? [] : [server]
  })
}

/** Whether the TypeScript the workspace root resolves, as Node's walk up finds it, ships one. */
function shipsTsserver(workspaceRoot: string): boolean {
  const typescript = installedPackage("typescript", workspaceRoot)
  if (typescript === null) return false
  try {
    return (
      statSync(join(typescript, "lib", "tsserver.js"), { throwIfNoEntry: false })?.isFile() === true
    )
  } catch {
    return false
  }
}

function detectServers(
  servers: readonly LanguageServer[],
  workspaceRoot: string,
  search: CommandSearch,
): Promise<(LanguageServer & Pick<DetectedLanguageServer, "found" | "refusal">)[]> {
  return Promise.all(
    servers.map(async (server) => {
      const { command, args } = server
      const found = findCommand(command, serverCommandSearch(workspaceRoot, search)) !== null
      if (!found || !server.commandPredatesServer) return { ...server, found, refusal: null }
      const probe = await probeLspServer({ command, args: [...args] }, workspaceRoot, search)
      return { ...server, found, refusal: probe.answered ? null : probe.reason }
    }),
  )
}

function suggestPluginsFor(
  languages: readonly string[],
  frameworks: readonly string[],
  effects: readonly string[],
): string[] {
  return [...languages, ...frameworks, ...effects].map((name) => `@aburi/${name}`)
}

function uninstalledPackages(workspaceRoot: string, packages: readonly string[]): string[] {
  return packages.filter((name) => !installedFrom(workspaceRoot, name))
}

/**
 * Looked up where a scan looks first, imported or not: a broken install is the scan's to report,
 * with the resolver's reason. A plugin the CLI carries beside it is still suggested: the config
 * goes wherever the project goes, and the CLIs that read it there need the project to hold it.
 */
function installedFrom(directory: string, name: string): boolean {
  return installedPackage(name, directory) !== null
}

async function installCommand(
  workspaceRoot: string,
  packages: readonly string[],
  yarnWorkspace: boolean,
): Promise<string> {
  const names = packages.join(" ")
  // pnpm refuses to add to a workspace's root package unless told that is the one meant.
  if ((await pathKind(join(workspaceRoot, "pnpm-workspace.yaml"))) === "file") {
    return `pnpm add -D -w ${names}`
  }
  switch (await detectJsPackageManagerTool(workspaceRoot)) {
    case "pnpm":
      return `pnpm add -D ${names}`
    case "yarn":
      // Yarn 1 refuses to add to a workspace root without -W, which later versions do not accept.
      return yarnWorkspace && (await isYarnClassic(workspaceRoot))
        ? `yarn add -D -W ${names}`
        : `yarn add -D ${names}`
    case "bun":
      return `bun add -d ${names}`
    default:
      return `npm install -D ${names}`
  }
}

const YARN_CLASSIC_HEADER = /^# yarn lockfile v1$/m

async function isYarnClassic(workspaceRoot: string): Promise<boolean> {
  const lockfile = await open(join(workspaceRoot, "yarn.lock"))
  try {
    const { buffer, bytesRead } = await lockfile.read(Buffer.alloc(512), 0, 512, 0)
    return YARN_CLASSIC_HEADER.test(buffer.toString("utf8", 0, bytesRead))
  } finally {
    await lockfile.close()
  }
}

function unmappedIds(detected: ReadonlySet<string>, table: ReadonlyMap<string, string>): string[] {
  return [...detected].filter((id) => !table.has(id)).sort()
}

/**
 * The frameworks a component records that no plugin ships for, leaving out one the component also
 * records a framework with a plugin that builds on it: that plugin reads its files.
 */
function unmappedFrameworksOf(
  components: readonly { readonly frameworks?: readonly string[] }[],
  table: ReadonlyMap<string, string>,
): string[] {
  const unmapped = new Set<string>()
  for (const { frameworks = [] } of components) {
    const covered = new Set(
      frameworks
        .filter((id) => table.has(id))
        .flatMap((id) => CORE_IMPLIED_FRAMEWORKS.get(id) ?? []),
    )
    for (const id of frameworks) if (!table.has(id) && !covered.has(id)) unmapped.add(id)
  }
  return [...unmapped].sort()
}

interface RenderedConfigInput {
  languages: readonly string[]
  frameworks: readonly string[]
  effects: readonly string[]
  components: readonly {
    id: string
    name: string
    roots: readonly string[]
    languages: readonly string[]
    frameworks: readonly string[]
  }[]
  servers: readonly LanguageServer[]
  banner: string | null
}

function renderConfig(input: RenderedConfigInput): string {
  const config: Partial<Config> & { $schema: string } = {
    $schema: CONFIG_SCHEMA_URL,
    languages: [...input.languages],
    frameworks: [...input.frameworks],
    effects: [...input.effects],
    components: input.components.map((component) => ({
      id: component.id,
      name: component.name,
      roots: [...component.roots],
      languages: [...component.languages],
      frameworks: [...component.frameworks],
    })),
    ...(input.servers.length === 0 ? {} : { lsp: lspBlock(input.servers) }),
  }
  const json = JSON.stringify(config, null, 2)
  if (input.banner === null) return `${json}\n`
  return `${json.replace("{\n", `{\n  // Suggested install: ${input.banner}\n`)}\n`
}

// Off whatever is installed: a scan that talks to a server stops being comparable with one that
// does not, so turning it on is the project's decision.
function lspBlock(servers: readonly LanguageServer[]): NonNullable<Config["lsp"]> {
  return {
    enabled: false,
    servers: Object.fromEntries(
      servers.map(({ language, command, args }) => [language, { command, args: [...args] }]),
    ),
  }
}

function detectionFailure(error: unknown): CliError {
  return componentSearchFailure("detect", error, gitignoreEscapeHatch(error))
}

function gitignoreEscapeHatch(error: unknown): string {
  if (!(error instanceof CoreError) || error.code !== "scan-gitignore-unreadable") return ""
  return " Pass --no-respect-gitignore to detect components without reading it."
}
