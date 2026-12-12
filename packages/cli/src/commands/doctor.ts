import { resolve } from "node:path"
import type { LoadedConfig } from "@aburi/config"
import {
  type CommandSearch,
  CoreError,
  commandSearchOf,
  compareCodeUnit,
  DETECTED_FRAMEWORKS,
  detectDependencyNames,
  frameworksSignalledBy,
  initializePlugins,
  languageOfExtension,
  type PluginCleanup,
  probeLspServer,
} from "@aburi/core"
import type {
  Component,
  Config,
  LanguageId,
  LanguagePlugin,
  Logger,
  PluginManifest,
} from "@aburi/types"
import { satisfies, validRange } from "semver"
import { loadPinnedConfig, pinConfig } from "../config-load"
import type { LogLevel } from "../env"
import { CliError, errorCode, errorMessage } from "../errors"
import { EXIT, type ExitCode } from "../exit-codes"
import { readGeneratorInfo } from "../generator-info"
import {
  assertNotShallow,
  assertNotSparse,
  GIT_NOT_FOUND,
  gitRepositoryAbove,
  hasCommits,
} from "../git/preflight"
import { defaultGitRunner, type GitRunner } from "../git/runner"
import { joinCapped } from "../listing"
import { createLogger, type LogWrite } from "../logger"
import {
  DEPENDENCY_TO_EFFECTS_PLUGIN,
  FRAMEWORK_TO_PLUGIN,
  LANGUAGE_TO_PLUGIN,
} from "../plugin-catalog"
import {
  configuredPlugins,
  hintListing,
  type LoadedEntry,
  type LoadedPlugins,
  type PluginListing,
  pluginLoader,
} from "../plugin-loader"
import { resolveWorkspaceRoot } from "../workspace-root"
import { requireLanguagePlugin, strayPluginOptions } from "./scan"
import {
  componentSearchFailure,
  declaredComponents,
  pluginNamedFrameworks,
  resolveComponents,
  unmatchedFrameworks,
} from "./scan-components"
import {
  configPlacementLine,
  pluginNamedFrameworkLine,
  strayPluginOptionsLine,
  unmatchedFrameworkLine,
} from "./scan-incidents"

export type DoctorCheck =
  | "config"
  | "plugin"
  | "components"
  | "languages"
  | "frameworks"
  | "effects"
  | "lsp"
  | "git"

export type DoctorStatus = "pass" | "warn" | "fail" | "skip"

export interface DoctorResult {
  readonly check: DoctorCheck
  readonly status: DoctorStatus
  readonly message: string
}

export interface DoctorOptions {
  cwd?: string
  configPath?: string
  json?: boolean
  logLevel?: LogLevel
  /** Where the plugins' log lines go (default: stderr). */
  log?: LogWrite
  /**
   * The directories past the workspace root's installed commands that a language server's command
   * is looked for in (default: this process's `PATH`).
   */
  commandSearch?: CommandSearch
  git?: GitRunner
}

export interface DoctorOutcome {
  results: readonly DoctorResult[]
  stdout: string
  exitCode: ExitCode
}

interface Setup {
  workspaceRoot: string
  config: Config
  plugins: LoadedPlugins
}

interface ResolvedComponents {
  components: readonly Component[]
  declared: boolean
  languageFallbacks: ReadonlySet<string>
  dependencyNames: ReadonlySet<string>
}

const STOPPED_SCAN = "a scan stops at the failure above"

export async function runDoctor(options: DoctorOptions = {}): Promise<DoctorOutcome> {
  const cwd = resolve(options.cwd ?? process.cwd())
  const log = createLogger({
    minimum: options.logLevel ?? "warn",
    ...(options.log === undefined ? {} : { write: options.log }),
  })
  const results: DoctorResult[] = []
  const setup = await checkSetup(cwd, options.configPath, log, results)
  if (setup === null) {
    results.push(
      ...skipped(["components", "languages", "frameworks", "effects", "lsp"], STOPPED_SCAN),
    )
  } else {
    const resolved = await checkComponents(setup, results)
    if (resolved === null) {
      results.push(
        ...skipped(["languages", "frameworks", "effects"], "the components did not resolve"),
      )
    } else {
      results.push(...checkLanguages(setup, resolved))
      results.push(...checkFrameworks(setup, resolved))
      results.push(...checkEffects(setup, resolved))
    }
    results.push(...(await checkLsp(setup, options.commandSearch ?? commandSearchOf(process.env))))
  }
  results.push(...(await checkGit(options.git ?? defaultGitRunner, cwd)))
  return {
    results,
    stdout: options.json === true ? renderJson(results) : renderLines(results),
    exitCode: results.some((result) => result.status === "fail") ? EXIT.RUNTIME : EXIT.SUCCESS,
  }
}

async function checkSetup(
  cwd: string,
  configPath: string | undefined,
  log: Logger,
  results: DoctorResult[],
): Promise<Setup | null> {
  let workspaceRoot: string
  let loaded: LoadedConfig
  try {
    workspaceRoot = await resolveWorkspaceRoot(cwd)
    loaded = await loadPinnedConfig(await pinConfig(cwd, configPath))
  } catch (error) {
    results.push(failed("config", error))
    return null
  }
  if (!loaded.found) {
    results.push(
      fail(
        "config",
        `No aburi.json or aburi.jsonc was found in ${cwd} or a directory above it, so a scan has no language plugin to load. Run aburi init.`,
      ),
    )
    return null
  }
  results.push(pass("config", loaded.source))
  const placement = configPlacementLine(loaded.source, workspaceRoot)
  if (placement !== null) results.push(warn("config", placement))
  const plugins = await checkPlugins(loaded, workspaceRoot, log, results)
  return plugins === null ? null : { workspaceRoot, config: loaded.config, plugins }
}

interface CheckedEntry {
  listing: PluginListing
  loaded: LoadedEntry | null
  failure: string | null
}

async function checkPlugins(
  loaded: Extract<LoadedConfig, { found: true }>,
  workspaceRoot: string,
  log: Logger,
  results: DoctorResult[],
): Promise<LoadedPlugins | null> {
  const loader = pluginLoader({ workspaceRoot })
  const entries: CheckedEntry[] = []
  for (const listing of configuredPlugins(loaded.config)) {
    try {
      entries.push({
        listing,
        loaded: await loader.load(listing, loader.specifierOf(listing)),
        failure: null,
      })
    } catch (error) {
      entries.push({ listing, loaded: null, failure: failed("plugin", error).message })
    }
  }
  for (const plugin of loaded.syntheticPlugins) {
    const listing = hintListing(plugin.manifest)
    try {
      loader.loadHint(plugin)
      entries.push({ listing, loaded: { manifest: plugin.manifest, repeats: null }, failure: null })
    } catch (error) {
      entries.push({ listing, loaded: null, failure: failed("plugin", error).message })
    }
  }
  const plugins = loader.loaded
  const initFailures = await initializeEach(plugins, loaded.config, workspaceRoot, log)
  const { version } = await readGeneratorInfo()
  for (const { listing, loaded: entry, failure } of entries) {
    const subject = listingName(listing)
    if (entry === null) {
      results.push(fail("plugin", `${subject}: ${failure}`))
      continue
    }
    const { manifest, repeats } = entry
    if (repeats !== null) {
      results.push(
        warn(
          "plugin",
          `${subject} loads ${manifest.name}, which ${listingName(repeats)} loaded already, so it adds nothing. Remove one of the two.`,
        ),
      )
      continue
    }
    const initFailure = initFailures.get(manifest.name)
    if (initFailure !== undefined) {
      results.push(fail("plugin", `${subject}: ${initFailure}`))
      continue
    }
    results.push(pass("plugin", `${subject}: ${describeLoaded(manifest, listing, plugins)}`))
    const engines = enginesFinding(manifest, version)
    if (engines !== null) results.push(warn("plugin", `${subject}: ${engines}`))
  }
  const loadedNames = [...plugins.listedIn.keys()]
  for (const stray of strayPluginOptions(loaded.config, loadedNames, loaded.syntheticPlugins)) {
    results.push(warn("plugin", strayPluginOptionsLine(stray, loadedNames)))
  }
  const languagesListed = configuredPlugins(loaded.config).some(
    (listing) => listing.field === "languages",
  )
  if (!languagesListed) {
    try {
      requireLanguagePlugin(0, loaded.source)
    } catch (error) {
      results.push(failed("plugin", error))
    }
  }
  const stopped =
    !languagesListed ||
    entries.some(({ loaded: entry, failure }) => {
      if (failure !== null || entry === null) return true
      return entry.repeats === null && initFailures.has(entry.manifest.name)
    })
  return stopped ? null : plugins
}

type PluginSlot = Pick<LoadedPlugins, "languages" | "frameworks" | "effects">

/** Each plugin initialized on its own, so one that fails does not keep the next from being tried. */
async function initializeEach(
  plugins: LoadedPlugins,
  config: Config,
  workspaceRoot: string,
  log: Logger,
): Promise<Map<string, string>> {
  const failures = new Map<string, string>()
  const cleanups: PluginCleanup[] = []
  const lineup: { name: string; slot: PluginSlot }[] = [
    ...plugins.languages.map((plugin) => ({
      name: plugin.manifest.name,
      slot: { languages: [plugin], frameworks: [], effects: [] },
    })),
    ...plugins.frameworks.map((plugin) => ({
      name: plugin.manifest.name,
      slot: { languages: [], frameworks: [plugin], effects: [] },
    })),
    ...plugins.effects.map((plugin) => ({
      name: plugin.manifest.name,
      slot: { languages: [], frameworks: [], effects: [plugin] },
    })),
  ]
  try {
    for (const { name, slot } of lineup) {
      try {
        cleanups.push(
          await initializePlugins(
            { ...slot, registry: plugins.registry },
            { workspaceRoot, config },
            log,
          ),
        )
      } catch (error) {
        failures.set(name, failed("plugin", error).message)
      }
    }
  } finally {
    for (const cleanup of cleanups.reverse()) await cleanup()
  }
  return failures
}

function describeLoaded(
  manifest: PluginManifest,
  listing: PluginListing,
  plugins: LoadedPlugins,
): string {
  if (listing.field === "frameworkHints") return "a framework plugin built from the entry"
  const module = plugins.modules.get(manifest.name)
  return `${manifest.name} ${manifest.version}${module === null || module === undefined ? "" : `, from ${module}`}`
}

function enginesFinding(manifest: PluginManifest, version: string): string | null {
  const engines: unknown = manifest.engines
  const range: unknown =
    typeof engines === "object" && engines !== null ? (engines as { aburi?: unknown }).aburi : null
  if (typeof range !== "string") return null
  if (validRange(range) === null) {
    return `${manifest.name} declares engines.aburi "${range}", which is not a semver range, so it names no version of Aburi the plugin was written for.`
  }
  if (satisfies(version, range, { includePrerelease: true })) return null
  return `${manifest.name} ${manifest.version} declares engines.aburi "${range}", and this CLI is ${version}: a scan loads it all the same, but it was not written for this version.`
}

async function checkComponents(
  setup: Setup,
  results: DoctorResult[],
): Promise<ResolvedComponents | null> {
  const { config, workspaceRoot, plugins } = setup
  try {
    const resolved = await resolveComponents(config, workspaceRoot, plugins.languages)
    let dependencyNames: string[]
    try {
      dependencyNames = await detectDependencyNames({
        workspaceRoot,
        respectGitignore: config.respectGitignore,
      })
    } catch (error) {
      throw componentSearchFailure("resolve", error)
    }
    const declared = declaredComponents(config) !== undefined
    const ids = resolved.components.map((component) => component.id)
    results.push(
      pass(
        "components",
        `${ids.length} component(s), ${declared ? "as the config declares them" : "detected"}: ${joinCapped(ids)}`,
      ),
    )
    return {
      components: resolved.components,
      declared,
      languageFallbacks: new Set(resolved.languageFallbacks),
      dependencyNames: new Set(dependencyNames),
    }
  } catch (error) {
    results.push(failed("components", error))
    return null
  }
}

function checkLanguages(setup: Setup, resolved: ResolvedComponents): DoctorResult[] {
  const read = new Set(setup.plugins.languages.flatMap(languagesReadBy))
  const findings: DoctorResult[] = []
  const counted = new Set<LanguageId>()
  for (const component of resolved.components) {
    if (resolved.languageFallbacks.has(component.id)) continue
    for (const language of component.languages) {
      counted.add(language)
      if (read.has(language)) continue
      const has = resolved.declared
        ? `declares the language "${language}"`
        : `holds enough ${language} files for the language census to name the language`
      findings.push(
        warn(
          "languages",
          `Component "${component.id}" ${has}, and no loaded language plugin reads it, so a scan reads none of those files. ${languageFix(language)}`,
        ),
      )
    }
  }
  if (findings.length > 0) return findings
  return [
    pass(
      "languages",
      counted.size === 0
        ? "the language census named no language in any component"
        : `${sorted(counted)}: each read by a loaded language plugin`,
    ),
  ]
}

function languagesReadBy(plugin: LanguagePlugin): LanguageId[] {
  return plugin.fileExtensions.flatMap((extension) => {
    const language = languageOfExtension(extension)
    return language === null ? [] : [language]
  })
}

function languageFix(language: string): string {
  const plugin = LANGUAGE_TO_PLUGIN.get(language)
  return plugin === undefined
    ? "Aburi ships no plugin for it: load one that reads it, or leave the files out with ignore."
    : `Add "${plugin}" to languages.`
}

function checkFrameworks(setup: Setup, resolved: ResolvedComponents): DoctorResult[] {
  const { config, plugins } = setup
  const { registry } = plugins
  const findings: DoctorResult[] = []
  const recorded = new Set<string>()
  const provided = new Set<string>()
  const unshipped = new Set<string>()
  for (const component of resolved.components) {
    for (const value of component.frameworks ?? []) {
      recorded.add(value)
      if (registry.findFramework(value) !== null) {
        provided.add(value)
        continue
      }
      const plugin = FRAMEWORK_TO_PLUGIN.get(value)
      if (plugin === undefined) {
        if (DETECTED_FRAMEWORKS.has(value)) unshipped.add(value)
        continue
      }
      findings.push(
        warn(
          "frameworks",
          `Component "${component.id}" records the framework "${value}", which no loaded plugin provides, so a scan classifies none of its files by it. Add "${plugin}" to frameworks.`,
        ),
      )
    }
  }
  for (const found of pluginNamedFrameworks(config, registry)) {
    findings.push(warn("frameworks", pluginNamedFrameworkLine(found)))
  }
  for (const found of unmatchedFrameworks(config, plugins)) {
    findings.push(warn("frameworks", unmatchedFrameworkLine(found)))
  }
  const signalled = new Set([...recorded, ...frameworksSignalledBy(resolved.dependencyNames)])
  for (const { manifest } of plugins.frameworks) {
    if (registry.isHint(manifest.name)) continue
    const provided = manifest.provides.frameworks
    // A framework detection never records cannot be looked for, so its plugin is taken at its word.
    if (provided.length === 0 || !provided.every((id) => DETECTED_FRAMEWORKS.has(id))) continue
    if (recorded.has(manifest.name) || provided.some((id) => signalled.has(id))) continue
    const named = provided.join(" or ")
    findings.push(
      warn(
        "frameworks",
        `${manifest.name} provides ${named}, which no component records and no workspace manifest depends on a package for, so it can classify only the files of a component or package that records no framework. Remove it if the workspace does not use ${named}.`,
      ),
    )
  }
  if (findings.length > 0) return findings
  const parts: string[] = []
  if (provided.size > 0) parts.push(`${sorted(provided)}: each provided by a loaded plugin`)
  if (unshipped.size > 0) parts.push(`${sorted(unshipped)}: recorded, with no plugin Aburi ships`)
  if (parts.length > 0) return [pass("frameworks", parts.join("; "))]
  return [
    pass(
      "frameworks",
      recorded.size === 0
        ? "no component records a framework"
        : "no component records a framework a loaded plugin provides",
    ),
  ]
}

function sorted(values: ReadonlySet<string>): string {
  return [...values].sort(compareCodeUnit).join(", ")
}

function checkEffects(setup: Setup, resolved: ResolvedComponents): DoctorResult[] {
  const listed = new Set(setup.plugins.effects.map((plugin) => plugin.manifest.name))
  const unlisted = new Map<string, string[]>()
  const covered = new Set<string>()
  for (const name of resolved.dependencyNames) {
    const plugin = DEPENDENCY_TO_EFFECTS_PLUGIN.get(name)
    if (plugin === undefined) continue
    if (listed.has(plugin)) {
      covered.add(plugin)
      continue
    }
    unlisted.set(plugin, [...(unlisted.get(plugin) ?? []), name])
  }
  if (unlisted.size > 0) {
    return [...unlisted]
      .sort(([a], [b]) => compareCodeUnit(a, b))
      .map(([plugin, packages]) =>
        warn(
          "effects",
          `The workspace depends on ${packages.join(", ")}, which "${plugin}" reads, and the config does not list it, so a scan attributes no effect to ${packages.length === 1 ? "that library" : "those libraries"}. Add "${plugin}" to effects.`,
        ),
      )
  }
  return [
    pass(
      "effects",
      covered.size === 0
        ? "the workspace depends on no library an effects plugin Aburi ships reads"
        : `${sorted(covered)}: listed for the libraries the workspace depends on`,
    ),
  ]
}

async function checkLsp(setup: Setup, search: CommandSearch): Promise<DoctorResult[]> {
  const { config, plugins, workspaceRoot } = setup
  if (config.lsp?.enabled !== true) {
    return [skip("lsp", "lsp.enabled is not true, so a scan starts no language server")]
  }
  const servers = Object.entries(config.lsp.servers ?? {})
    .flatMap(([language, server]) => (server === undefined ? [] : [{ language, server }]))
    .sort((a, b) => compareCodeUnit(a.language, b.language))
  if (servers.length === 0) {
    return [
      warn("lsp", "lsp.enabled is true, and lsp.servers names no server, so a scan starts none."),
    ]
  }
  const languageIds = plugins.languages.map((plugin): string => plugin.manifest.languageId)
  const results: DoctorResult[] = []
  for (const { language, server } of servers) {
    const subject = `${language} (${server.command})`
    if (!languageIds.includes(language)) {
      results.push(
        warn(
          "lsp",
          `lsp.servers.${language} names no loaded language plugin (loaded: ${languageIds.join(", ")}), so its server is never started.`,
        ),
      )
      continue
    }
    const probe = await probeLspServer(server, workspaceRoot, search)
    if (!probe.answered) {
      results.push(
        fail("lsp", `${subject}: ${probe.reason}. A scan reads the language's calls without it.`),
      )
      continue
    }
    const as = probe.serverInfo === null ? "" : ` as ${probe.serverInfo}`
    results.push(pass("lsp", `${subject}: answered initialize${as}`))
    if (probe.stranded !== null) {
      results.push(
        warn(
          "lsp",
          `${subject}: did not shut down when asked (${probe.stranded}), so it may still be running.`,
        ),
      )
    }
  }
  return results
}

async function checkGit(git: GitRunner, cwd: string): Promise<DoctorResult[]> {
  const stops =
    "so aburi diff <base>..<head> would stop; a diff of IR files with --base and --head needs no git"
  let version: string
  try {
    version = (await git.run(["--version"], { cwd })).stdout.trim()
  } catch (error) {
    return [
      warn(
        "git",
        errorCode(error) === "ENOENT" ? GIT_NOT_FOUND : `git --version failed: ${gitSaid(error)}`,
      ),
    ]
  }
  let top: string
  try {
    const { stdout } = await git.run(["rev-parse", "--is-inside-work-tree"], { cwd })
    if (stdout.trim() !== "true") {
      return [warn("git", `${cwd} is inside a git directory, not a working tree, ${stops}.`)]
    }
    // git spells the path with `/` on Windows too.
    top = resolve((await git.run(["rev-parse", "--show-toplevel"], { cwd })).stdout.trim())
  } catch (error) {
    return [
      warn(
        "git",
        (await gitRepositoryAbove(cwd))
          ? `git would not say whether ${cwd} is in a working tree, ${stops}. What it reported: ${gitSaid(error)}`
          : `${cwd} is not inside a git repository, ${stops}.`,
      ),
    ]
  }
  const commits = await hasCommits(git, cwd)
  if (commits !== true) {
    return [
      warn(
        "git",
        commits === null
          ? `git would not list the commits of the repository at ${top}, ${stops}.`
          : `The repository at ${top} has no commits yet, ${stops}.`,
      ),
    ]
  }
  const findings: DoctorResult[] = []
  for (const assertShape of [assertNotShallow, assertNotSparse]) {
    try {
      await assertShape(git, cwd)
    } catch (error) {
      findings.push(
        warn(
          "git",
          error instanceof CliError
            ? error.message
            : `git would not say what shape the repository at ${top} has, ${stops}. What it reported: ${gitSaid(error)}`,
        ),
      )
    }
  }
  if (findings.length > 0) return findings
  return [pass("git", `${version}; ${top} is a working tree with commits and its full history`)]
}

function gitSaid(error: unknown): string {
  return errorMessage(error).trim()
}

function listingName({ field, ref }: PluginListing): string {
  return `${field} "${ref}"`
}

function failed(check: DoctorCheck, error: unknown): DoctorResult {
  if (error instanceof CliError || error instanceof CoreError) return fail(check, error.message)
  throw error
}

function pass(check: DoctorCheck, message: string): DoctorResult {
  return { check, status: "pass", message }
}

function warn(check: DoctorCheck, message: string): DoctorResult {
  return { check, status: "warn", message }
}

function fail(check: DoctorCheck, message: string): DoctorResult {
  return { check, status: "fail", message }
}

function skip(check: DoctorCheck, message: string): DoctorResult {
  return { check, status: "skip", message }
}

function skipped(checks: readonly DoctorCheck[], because: string): DoctorResult[] {
  return checks.map((check) => skip(check, `not checked: ${because}`))
}

function renderLines(results: readonly DoctorResult[]): string {
  const width = Math.max(...results.map((result) => result.check.length))
  const lines = results.map(
    ({ check, status, message }) => `${status}  ${check.padEnd(width)}  ${message}`,
  )
  const counts = countsOf(results)
  lines.push(
    `${counts.passed} passed, ${counts.warnings} warning(s), ${counts.failed} failed, ${counts.skipped} skipped`,
  )
  return `${lines.join("\n")}\n`
}

function renderJson(results: readonly DoctorResult[]): string {
  return `${JSON.stringify({ results, ...countsOf(results) }, null, 2)}\n`
}

function countsOf(results: readonly DoctorResult[]): {
  passed: number
  warnings: number
  failed: number
  skipped: number
} {
  const count = (status: DoctorStatus) =>
    results.filter((result) => result.status === status).length
  return {
    passed: count("pass"),
    warnings: count("warn"),
    failed: count("fail"),
    skipped: count("skip"),
  }
}
