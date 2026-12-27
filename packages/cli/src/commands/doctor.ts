import { basename, dirname, join, resolve } from "node:path"
import { CONFIG_FILENAMES, type LoadedConfig } from "@aburi/config"
import {
  type CommandSearch,
  CoreError,
  commandSearchOf,
  compareCodeUnit,
  detectDependencyNames,
  frameworkDetectionTable,
  frameworksRecordedAt,
  frameworksSignalledBy,
  initializePlugins,
  isRuledOut,
  type LanguageFileCount,
  languageOfExtension,
  languageRouterFor,
  languagesInNoComponent,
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
import { configuredGate } from "../configured-gate"
import type { LogLevel } from "../env"
import { CliError, errorCode, errorMessage } from "../errors"
import { EXIT, type ExitCode } from "../exit-codes"
import { pathExists } from "../fs-probe"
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
import { graphViewsPassedOver } from "./graph"
import { requireLanguagePlugin, strayPluginOptions } from "./scan"
import {
  componentSearchFailure,
  declaredComponents,
  languageCensusOptions,
  pluginNamedFrameworks,
  resolveComponents,
  resolveManagers,
  resolveWorkspacePackages,
  unmatchedFrameworks,
} from "./scan-components"
import {
  configPlacementLine,
  pluginNamedFrameworkLine,
  strayPluginOptionsLine,
  unmatchedFrameworkLine,
  unreadPackageManifestLine,
} from "./scan-incidents"

export type DoctorCheck =
  "config" | "plugin" | "components" | "languages" | "frameworks" | "effects" | "lsp" | "git"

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
  /** The languages of the files none of them holds, or why those files could not be counted. */
  outsideLanguages: PromiseSettledResult<readonly LanguageFileCount[]>
  declared: boolean
  languageFallbacks: ReadonlySet<string>
  dependencyNames: ReadonlySet<string>
  /** By declared component id: the frameworks the `package.json` at its roots records, sorted. */
  manifestFrameworks: ReadonlyMap<string, readonly string[]>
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
  if (setup.stoppedAt !== null) {
    const unchecked: DoctorCheck[] = ["components", "languages", "frameworks", "effects", "lsp"]
    results.push(
      ...skipped(setup.stoppedAt === "config" ? ["plugin", ...unchecked] : unchecked, STOPPED_SCAN),
    )
  } else {
    const resolved = await checkComponents(setup, results)
    if (resolved === null) {
      results.push(
        ...skipped(["languages", "frameworks", "effects"], "the components did not resolve"),
      )
    } else {
      results.push(...(await guarded("languages", () => checkLanguages(setup, resolved))))
      results.push(...(await guarded("frameworks", () => checkFrameworks(setup, resolved))))
      results.push(...(await guarded("effects", () => checkEffects(setup, resolved))))
    }
    const search = options.commandSearch ?? commandSearchOf(process.env)
    results.push(...(await guarded("lsp", () => checkLsp(setup, search))))
  }
  results.push(...(await guarded("git", () => checkGit(options.git ?? defaultGitRunner, cwd))))
  return {
    results,
    stdout: options.json === true ? renderJson(results) : renderLines(results),
    exitCode: results.some((result) => result.status === "fail") ? EXIT.RUNTIME : EXIT.SUCCESS,
  }
}

type CheckedSetup =
  (Setup & { readonly stoppedAt: null }) | { readonly stoppedAt: "config" | "plugin" }

/** Passes the config, unless `aburi diff` would refuse the gate it writes. */
function gateResult(config: Config, source: string): DoctorResult {
  try {
    configuredGate(config, source)
    return pass("config", source)
  } catch (error) {
    return failed("config", error)
  }
}

async function checkSetup(
  cwd: string,
  configPath: string | undefined,
  log: Logger,
  results: DoctorResult[],
): Promise<CheckedSetup> {
  let workspaceRoot: string
  let loaded: LoadedConfig
  try {
    workspaceRoot = await resolveWorkspaceRoot(cwd)
    loaded = await loadPinnedConfig(await pinConfig(cwd, configPath))
  } catch (error) {
    results.push(failed("config", error))
    return { stoppedAt: "config" }
  }
  if (!loaded.found) {
    results.push(
      fail(
        "config",
        `No aburi.json or aburi.jsonc was found in ${cwd} or a directory above it, so a scan has no language plugin to load. Run aburi init.`,
      ),
    )
    return { stoppedAt: "config" }
  }
  results.push(gateResult(loaded.config, loaded.source))
  const placement = configPlacementLine(loaded.source, workspaceRoot)
  if (placement !== null) results.push(warn("config", placement))
  results.push(...(await unreadConfigs(loaded.source)))
  let plugins: LoadedPlugins | null
  try {
    plugins = await checkPlugins(loaded, workspaceRoot, log, results)
  } catch (error) {
    results.push(failed("plugin", error))
    plugins = null
  }
  if (plugins === null) return { stoppedAt: "plugin" }
  return { stoppedAt: null, workspaceRoot, config: loaded.config, plugins }
}

async function unreadConfigs(source: string): Promise<DoctorResult[]> {
  const name = basename(source)
  // A config --config or ABURI_CONFIG names may be one discovery never looks for.
  if (!CONFIG_FILENAMES.includes(name)) return []
  const results: DoctorResult[] = []
  for (const later of CONFIG_FILENAMES.slice(CONFIG_FILENAMES.indexOf(name) + 1)) {
    const path = join(dirname(source), later)
    try {
      if (!(await pathExists(path))) continue
      results.push(
        warn("config", `Discovery never reads ${path}, since it reads ${name} beside it first.`),
      )
    } catch (error) {
      results.push(
        warn(
          "config",
          `Whether a config discovery never reads stands beside ${source} could not be told: ${failureMessage(error)}`,
        ),
      )
    }
  }
  return results
}

type CheckedEntry =
  | { readonly listing: PluginListing; readonly loaded: LoadedEntry }
  | { readonly listing: PluginListing; readonly failure: string }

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
      entries.push({ listing, loaded: await loader.load(listing, loader.specifierOf(listing)) })
    } catch (error) {
      entries.push({ listing, failure: failureMessage(error) })
    }
  }
  for (const plugin of loaded.syntheticPlugins) {
    const listing = hintListing(plugin.manifest)
    try {
      loader.loadHint(plugin)
      entries.push({ listing, loaded: { manifest: plugin.manifest, repeats: null } })
    } catch (error) {
      entries.push({ listing, failure: failureMessage(error) })
    }
  }
  const plugins = loader.loaded
  const initFailures = await initializeEach(plugins, loaded.config, workspaceRoot, log)
  const lineup = lineupFaults(plugins.languages)
  for (const [name, fault] of lineup.ofPlugin) initFailures.set(name, fault)
  const { version } = await readGeneratorInfo()
  for (const entry of entries) {
    const subject = listingName(entry.listing)
    if ("failure" in entry) {
      results.push(fail("plugin", `${subject}: ${entry.failure}`))
      continue
    }
    const { listing } = entry
    const { manifest, repeats } = entry.loaded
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
  if (lineup.routing !== null) results.push(fail("plugin", lineup.routing))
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
    lineup.routing !== null ||
    entries.some(
      (entry) =>
        "failure" in entry ||
        (entry.loaded.repeats === null && initFailures.has(entry.loaded.manifest.name)),
    )
  return stopped ? null : plugins
}

/**
 * What a scan refuses the language plugins for before it reads a file: each plugin's own fault, by
 * its name, and then two of the rest claiming one extension.
 */
function lineupFaults(languages: readonly LanguagePlugin[]): {
  ofPlugin: Map<string, string>
  routing: string | null
} {
  const ofPlugin = new Map<string, string>()
  for (const plugin of languages) {
    try {
      languageRouterFor([plugin])
    } catch (error) {
      ofPlugin.set(plugin.manifest.name, failureMessage(error))
    }
  }
  try {
    languageRouterFor(languages.filter((plugin) => !ofPlugin.has(plugin.manifest.name)))
    return { ofPlugin, routing: null }
  } catch (error) {
    return { ofPlugin, routing: failureMessage(error) }
  }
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
        failures.set(name, failureMessage(error))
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
  // What detection warns of is a finding of this check, not a line of the run's log.
  const warned: string[] = []
  const detection: Logger = {
    debug: () => {},
    info: () => {},
    warn: (message) => warned.push(message),
    error: (message) => warned.push(message),
  }
  try {
    const managers = await resolveManagers(config, workspaceRoot, plugins.languages, detection)
    const graphViews = graphViewsPassedOver(detection.warn)
    const resolved = await resolveComponents(config, workspaceRoot, plugins, managers, graphViews)
    const { unreadManifests } = await resolveWorkspacePackages(
      workspaceRoot,
      managers,
      resolved.components,
    )
    let dependencyNames: string[]
    try {
      dependencyNames = await detectDependencyNames({
        workspaceRoot,
        respectGitignore: config.respectGitignore,
        managers,
      })
    } catch (error) {
      throw componentSearchFailure("resolve", error)
    }
    const [outsideLanguages] = await Promise.allSettled([
      languagesInNoComponent(
        workspaceRoot,
        resolved.components,
        languageCensusOptions(config, plugins.languages, graphViews),
      ),
    ])
    const declared = declaredComponents(config) !== undefined
    const manifestFrameworks = declared
      ? await recordedByManifests(workspaceRoot, resolved.components, plugins.registry)
      : new Map<string, readonly string[]>()
    const ids = resolved.components.map((component) => component.id)
    results.push(
      pass(
        "components",
        `${ids.length} component(s), ${declared ? "as the config declares them" : "detected"}: ${joinCapped(ids)}`,
      ),
      ...warned.map((message) => warn("components", message)),
      ...unreadManifests.map((entry) => warn("components", unreadPackageManifestLine(entry))),
    )
    return {
      components: resolved.components,
      outsideLanguages,
      declared,
      languageFallbacks: new Set(resolved.languageFallbacks),
      dependencyNames: new Set(dependencyNames),
      manifestFrameworks,
    }
  } catch (error) {
    results.push(failed("components", error))
    return null
  }
}

// A declared component records only the frameworks it lists, whatever its dependencies say.
async function recordedByManifests(
  workspaceRoot: string,
  components: readonly Component[],
  registry: LoadedPlugins["registry"],
): Promise<Map<string, readonly string[]>> {
  const table = frameworkDetectionTable(registry)
  const listing = components.filter((component) => (component.frameworks ?? []).length > 0)
  const recorded = await Promise.all(
    listing.map((component) => frameworksRecordedAt(workspaceRoot, component.roots, table)),
  )
  return new Map(listing.map((component, index) => [component.id, recorded[index] ?? []]))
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
  const outside = resolved.outsideLanguages
  if (outside.status === "rejected") findings.push(failed("languages", outside.reason))
  for (const { language, files } of outside.status === "fulfilled" ? outside.value : []) {
    counted.add(language)
    if (read.has(language)) continue
    findings.push(
      warn(
        "languages",
        `${files} ${language} files are in no component, and no loaded language plugin reads ${language}, so a scan reads none of them. ${languageFix(language)}`,
      ),
    )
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
  return [
    plugin.manifest.languageId,
    ...plugin.fileExtensions.flatMap((extension) => {
      const language = languageOfExtension(extension)
      return language === null ? [] : [language]
    }),
  ]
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
  const detection = frameworkDetectionTable(registry)
  const detected = new Set(detection.values())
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
        if (detected.has(value)) unshipped.add(value)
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
  findings.push(...leftOutFrameworks(setup, resolved))
  for (const found of pluginNamedFrameworks(config, registry)) {
    findings.push(warn("frameworks", pluginNamedFrameworkLine(found)))
  }
  for (const found of unmatchedFrameworks(config, plugins)) {
    findings.push(warn("frameworks", unmatchedFrameworkLine(found)))
  }
  const signalled = new Set([
    ...recorded,
    ...frameworksSignalledBy(resolved.dependencyNames, detection),
  ])
  for (const { manifest } of plugins.frameworks) {
    if (registry.isHint(manifest.name)) continue
    const frameworks = manifest.provides.frameworks
    // Only a plugin whose every framework is one detection records can be judged unused; any other
    // is taken at its word.
    if (frameworks.length === 0 || !frameworks.every((id) => detected.has(id))) continue
    if (recorded.has(manifest.name) || frameworks.some((id) => signalled.has(id))) continue
    const named = frameworks.join(" or ")
    const searched = [...detection]
      .filter(([, framework]) => frameworks.includes(framework))
      .map(([dependency]) => JSON.stringify(dependency))
      .join(" or ")
    findings.push(
      warn(
        "frameworks",
        `${manifest.name} provides ${named}, which no component records and no workspace manifest depends on a package for (detection reads ${searched}), so it can classify only the files of a component or package that records no framework. Remove it if the workspace does not use ${named}.`,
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

/** A plugin the frameworks a declared component lists rule out, and its own manifest would not. */
function leftOutFrameworks(setup: Setup, resolved: ResolvedComponents): DoctorResult[] {
  const { frameworks, registry } = setup.plugins
  const findings: DoctorResult[] = []
  for (const component of resolved.components) {
    const listed = component.frameworks ?? []
    const left = (resolved.manifestFrameworks.get(component.id) ?? []).filter(
      (framework) => !listed.includes(framework),
    )
    if (left.length === 0) continue
    for (const { manifest } of frameworks) {
      if (!isRuledOut(manifest, listed, registry)) continue
      if (isRuledOut(manifest, [...listed, ...left], registry)) continue
      const enough = left.filter(
        (framework) => !isRuledOut(manifest, [...listed, framework], registry),
      )
      const missing = (enough.length > 0 ? enough : left).map((id) => JSON.stringify(id))
      findings.push(
        warn(
          "frameworks",
          `Component "${component.id}" lists the frameworks ${listed.join(", ")}, and its package.json records ${missing.join(" and ")} too, so ${manifest.name} classifies none of its files. Add ${missing.join(" and ")} to its frameworks.`,
        ),
      )
    }
  }
  return findings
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
          `${subject}: could not be stopped, even by a kill (${probe.stranded}), so it may still be running.`,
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
    const unanswered = `git would not say whether ${cwd} is in a working tree, ${stops}. What it reported: ${gitSaid(error)}`
    let above: boolean
    try {
      above = await gitRepositoryAbove(cwd)
    } catch {
      return [warn("git", unanswered)]
    }
    return [warn("git", above ? unanswered : `${cwd} is not inside a git repository, ${stops}.`)]
  }
  let commits: boolean
  try {
    commits = await hasCommits(git, cwd)
  } catch (error) {
    return [
      warn(
        "git",
        `git would not list the commits of the repository at ${top}, ${stops}. What it reported: ${gitSaid(error)}`,
      ),
    ]
  }
  if (!commits) {
    return [warn("git", `The repository at ${top} has no commits yet, ${stops}.`)]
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

/** What `error` says on a fail line: one Aburi did not expect is named as such, and still a finding. */
function failureMessage(error: unknown): string {
  if (error instanceof CliError || error instanceof CoreError) return error.message
  return `unexpected error: ${errorMessage(error)}`
}

function failed(check: DoctorCheck, error: unknown): DoctorResult {
  return fail(check, failureMessage(error))
}

/** `check`'s findings, or its failure as one: a check that throws leaves the others to run. */
async function guarded(
  check: DoctorCheck,
  run: () => DoctorResult[] | Promise<DoctorResult[]>,
): Promise<DoctorResult[]> {
  try {
    return await run()
  } catch (error) {
    return [failed(check, error)]
  }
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
