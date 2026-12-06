import { open } from "node:fs/promises"
import { extname, join, resolve } from "node:path"
import {
  CoreError,
  detectComponents,
  detectJsPackageManagerTool,
  detectManagers,
  type UnnameableRoot,
  type UnresolvedDeclaration,
} from "@aburi/core"
import { CONFIG_SCHEMA_URL, type Config } from "@aburi/types"
import { type CommandSearch, commandSearchOf, findCommand } from "../command-search"
import { CliError } from "../errors"
import { EXIT, type ExitCode } from "../exit-codes"
import { pathKind } from "../fs-probe"
import { outputIsADirectory, writeOutputFile } from "../output-file"
import {
  DEPENDENCY_TO_EFFECTS_PLUGIN,
  FRAMEWORK_TO_PLUGIN,
  LANGUAGE_TO_PLUGIN,
  type LanguageServer,
  PLUGIN_TO_LANGUAGE_SERVER,
} from "../plugin-catalog"
import { installedPackage } from "../plugin-loader"
import { resolveWorkspaceRoot } from "../workspace-root"
import { componentSearchFailure } from "./scan-components"

const CONFIG_ARTEFACT = "the config"

export interface InitOptions {
  respectGitignore?: boolean
  cwd?: string
  output?: string
  force?: boolean
  withSuggestions?: boolean
  /** Where a language server's command is looked for (default: this process's `PATH`). */
  commandSearch?: CommandSearch
}

/** A server the config's `lsp.servers` names, and whether a scan run here would find it. */
export interface DetectedLanguageServer {
  language: string
  command: string
  found: boolean
}

export interface InitReport {
  outputPath: string
  workspaceRoot: string
  detectedManagers: string[]
  detectedLanguages: string[]
  detectedFrameworks: string[]
  /** The effects plugins written to `effects`, for the dependencies the workspace's manifests name. */
  effectsPlugins: string[]
  componentCount: number
  suggestedPlugins: readonly string[]
  /** The command that installs `suggestedPlugins` at the workspace root, or `null` when it names none. */
  installCommand: string | null
  /** The servers written under `lsp.servers`, which stays off whatever was found. */
  languageServers: readonly DetectedLanguageServer[]
  /**
   * Under `withSuggestions`, the command that installs the servers that were not found, or `null`
   * when every one was.
   */
  languageServerInstallCommand: string | null
  unmappedLanguages: readonly string[]
  unresolvedDeclarations: readonly UnresolvedDeclaration[]
  unnameableRoots: readonly UnnameableRoot[]
  fellBackToSingleComponent: boolean
  unmappedFrameworks: readonly string[]
  overwrote: boolean
  exitCode: ExitCode
}

export async function runInit(options: InitOptions = {}): Promise<InitReport> {
  const cwd = options.cwd ?? process.cwd()
  const workspaceRoot = await resolveWorkspaceRoot(cwd)
  const outputPath = resolve(cwd, options.output ?? "aburi.json")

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
  const managers = await detectManagers(workspaceRoot, { respectGitignore }).catch(
    (error: unknown) => {
      throw detectionFailure(error)
    },
  )
  const { components, dependencyNames } = await detectComponents({
    workspaceRoot,
    respectGitignore,
  }).catch((error: unknown) => {
    throw detectionFailure(error)
  })

  const languageSet = new Set<string>()
  const frameworkSet = new Set<string>()
  for (const component of components) {
    for (const language of component.languages) languageSet.add(language)
    for (const framework of component.frameworks ?? []) frameworkSet.add(framework)
  }

  const effects = pluginRefsFor(new Set(dependencyNames), DEPENDENCY_TO_EFFECTS_PLUGIN)
  const languages = pluginRefsFor(languageSet, LANGUAGE_TO_PLUGIN)
  const yarnWorkspace = managers.managers.some((manager) => manager.tool === "yarn")
  const suggestions = options.withSuggestions
    ? uninstalledPackages(workspaceRoot, suggestPluginsFor(languageSet, frameworkSet, effects))
    : []
  const command =
    suggestions.length === 0
      ? null
      : await installCommand(workspaceRoot, suggestions, yarnWorkspace)
  const servers = serversFor(languages)
  const detectedServers = await detectServers(
    servers,
    workspaceRoot,
    options.commandSearch ?? commandSearchOf(process.env),
  )
  const serverPackages = options.withSuggestions
    ? uninstalledPackages(
        workspaceRoot,
        servers.flatMap((server, index) =>
          detectedServers[index]?.found === true ? [] : server.packages,
        ),
      )
    : []
  const contents = renderConfig({
    languages,
    frameworks: pluginRefsFor(frameworkSet, FRAMEWORK_TO_PLUGIN),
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
    detectedFrameworks: [...frameworkSet].sort(),
    effectsPlugins: effects,
    componentCount: components.length,
    suggestedPlugins: suggestions,
    installCommand: command,
    languageServers: detectedServers,
    languageServerInstallCommand:
      serverPackages.length === 0
        ? null
        : await installCommand(workspaceRoot, serverPackages, yarnWorkspace),
    unmappedLanguages: unmappedIds(languageSet, LANGUAGE_TO_PLUGIN),
    unmappedFrameworks: unmappedIds(frameworkSet, FRAMEWORK_TO_PLUGIN),
    unresolvedDeclarations: managers.unresolved,
    unnameableRoots: managers.unnameableRoots,
    fellBackToSingleComponent: managers.workspaces.length === 0,
    overwrote: existing === "file",
    exitCode: EXIT.SUCCESS,
  }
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

function serversFor(languagePlugins: readonly string[]): LanguageServer[] {
  return languagePlugins.flatMap((plugin) => {
    const server = PLUGIN_TO_LANGUAGE_SERVER.get(plugin)
    return server === undefined ? [] : [server]
  })
}

/**
 * A scan run through the package manager, as a dev dependency's bin is, also finds the commands
 * the workspace root installs.
 */
async function detectServers(
  servers: readonly LanguageServer[],
  workspaceRoot: string,
  search: CommandSearch,
): Promise<DetectedLanguageServer[]> {
  const installed = join(workspaceRoot, "node_modules", ".bin")
  return Promise.all(
    servers.map(async ({ language, command }) => ({
      language,
      command,
      found: (await findCommand(command, search, [installed])) !== null,
    })),
  )
}

function suggestPluginsFor(
  languages: ReadonlySet<string>,
  frameworks: ReadonlySet<string>,
  effects: readonly string[],
): string[] {
  return [
    ...pluginRefsFor(languages, LANGUAGE_TO_PLUGIN),
    ...pluginRefsFor(frameworks, FRAMEWORK_TO_PLUGIN),
    ...effects,
  ].map((name) => `@aburi/${name}`)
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
