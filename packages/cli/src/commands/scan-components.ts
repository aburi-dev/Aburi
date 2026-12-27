import {
  buildComponentAttribution,
  CoreError,
  type CoreErrorCode,
  compareCodeUnit,
  DETECTED_FRAMEWORKS,
  type DetectComponentsResult,
  type DetectManagersResult,
  describeThrown,
  detectComponents,
  detectManagers,
  frameworkDetectionTable,
  isRuledOut,
  isSymbolId,
  type LanguageCensusOptions,
  languageFileDrops,
  makeComponentId,
  makeLanguageId,
  NPM_MANIFEST,
  posixSpellingViolation,
  readWorkspacePackages,
  toDocumentPath,
  type WorkspacePackage,
} from "@aburi/core"
import type { Component, Config, IR, Logger } from "@aburi/types"
import { CliError, type CliErrorCode, errorCode, errorMessage, internalFault } from "../errors"
import { frameworkIdsForPlugin } from "../plugin-catalog"
import type { LoadedPlugins } from "../plugin-loader"
import type { graphViewsPassedOver } from "./graph"
import type {
  PackageInNoComponent,
  PluginNamedFramework,
  UnmatchedFramework,
  UnreadPackageManifest,
} from "./scan-report"

export function declaredComponents(config: Partial<Config>): Config["components"] | undefined {
  const declared = config.components
  return declared !== undefined && declared.length > 0 ? declared : undefined
}

export async function resolveManagers(
  config: Partial<Config>,
  workspaceRoot: string,
  languages: LoadedPlugins["languages"],
  logger: Logger,
): Promise<DetectManagersResult> {
  try {
    return await detectManagers(workspaceRoot, {
      respectGitignore: config.respectGitignore,
      ignore: config.ignore,
      languages,
      logger,
    })
  } catch (error) {
    throw componentResolutionFailure(error)
  }
}

/**
 * How a component search ends the run, under the verb the command names it by. A manifest fault
 * gets the same exit class whichever search reports it, and a throw that is neither a core error
 * nor an IO one is a bug in Aburi.
 */
export function componentSearchFailure(
  verb: "resolve" | "detect",
  error: unknown,
  hint = "",
): CliError {
  if (!(error instanceof CoreError) && errorCode(error) === null) {
    const phase = verb === "resolve" ? " while resolving components" : " while detecting components"
    return internalFault(phase, errorMessage(error), error)
  }
  return new CliError(
    `Failed to ${verb} components: ${errorMessage(error)}${hint}`,
    componentFaultClass(error),
    { cause: error },
  )
}

function componentFaultClass(error: unknown): CliErrorCode {
  if (!(error instanceof CoreError)) return "runtime-error"
  if (PLUGIN_COMPONENT_ERROR_CODES.has(error.code)) return "plugin-error"
  return CONFIG_COMPONENT_ERROR_CODES.has(error.code) ? "config-error" : "runtime-error"
}

/** The files a scan would read or report unread are the ones a language census counts. */
export function languageCensusOptions(
  config: Partial<Config>,
  languages: LoadedPlugins["languages"],
  graphViews: ReturnType<typeof graphViewsPassedOver>,
): LanguageCensusOptions {
  return {
    ignore: [...(config.ignore ?? []), ...graphViews.passOver],
    passesOverDirectory: graphViews.passesOverDirectory,
    languageDrops: languageFileDrops(languages),
    respectGitignore: config.respectGitignore,
  }
}

/** `managers` is what `resolveManagers` found, so no workspace detector is asked twice. */
export async function resolveComponents(
  config: Partial<Config>,
  workspaceRoot: string,
  plugins: Pick<LoadedPlugins, "languages" | "registry">,
  managers: Pick<DetectManagersResult, "workspaces">,
  graphViews: ReturnType<typeof graphViewsPassedOver>,
): Promise<Pick<DetectComponentsResult, "components" | "ignoredPublicApi" | "languageFallbacks">> {
  const declared = declaredComponents(config)
  try {
    if (declared !== undefined) {
      return {
        components: declared.map(componentFromConfig),
        ignoredPublicApi: [],
        languageFallbacks: declared
          .filter((entry) => (entry.languages ?? []).length === 0)
          .map((entry) => makeComponentId(entry.id))
          .sort(compareCodeUnit),
      }
    }
    return await detectComponents({
      workspaceRoot,
      ...languageCensusOptions(config, plugins.languages, graphViews),
      frameworkDetection: frameworkDetectionTable(plugins.registry),
      managers,
    })
  } catch (error) {
    throw componentResolutionFailure(error)
  }
}

export interface ResolvedWorkspacePackages {
  packages: WorkspacePackage[]
  unreadManifests: UnreadPackageManifest[]
  /** The roots of the workspace packages no Component holds any part of. */
  rootsInNoComponent: string[]
}

export async function resolveWorkspacePackages(
  workspaceRoot: string,
  managers: DetectManagersResult,
  components: readonly Component[],
): Promise<ResolvedWorkspacePackages> {
  const attribute = buildComponentAttribution(components)
  const roots = [
    ...managers.workspaces.map((candidate) => candidate.relativeRoot),
    ...components.flatMap((component) => component.roots),
  ]
  const held = new Set<string>()
  const unheld = new Set<string>()
  for (const root of roots) {
    if (attribute(`${root}/${NPM_MANIFEST}`) === null) unheld.add(root)
    else held.add(root)
  }
  let packages: WorkspacePackage[]
  try {
    packages = await readWorkspacePackages(workspaceRoot, [...held])
  } catch (error) {
    throw componentResolutionFailure(error)
  }
  // A package no Component holds is the end of no edge, so a manifest that cannot be read costs
  // only its name, and the others are still read.
  const named = await Promise.all([...unheld].map((root) => readUnheldPackage(workspaceRoot, root)))
  const componentRoots = components.flatMap((component) => component.roots)
  return {
    packages: [...packages, ...named.flatMap((read) => read.packages)],
    unreadManifests: named.flatMap((read) => read.unreadManifests),
    // A Component root inside a package declares part of it, so the rest is left out on purpose.
    rootsInNoComponent: [...unheld]
      .filter((root) => !componentRoots.some((inner) => contains(root, inner)))
      .sort(compareCodeUnit),
  }
}

function contains(root: string, path: string): boolean {
  return root === "." || path === root || path.startsWith(`${root}/`)
}

/**
 * The workspace packages, among `roots`, that Symbols no Component holds came from, each Symbol
 * counted for the deepest root containing its file.
 */
export function packagesInNoComponent(
  symbols: IR["symbols"],
  roots: readonly string[],
): PackageInNoComponent[] {
  const deepestFirst = [...roots].sort((a, b) => depth(b) - depth(a))
  const counts = new Map<string, number>()
  for (const symbol of symbols) {
    if (symbol.component !== null) continue
    const root = deepestFirst.find((candidate) => contains(candidate, symbol.source.file))
    if (root !== undefined) counts.set(root, (counts.get(root) ?? 0) + 1)
  }
  return roots.flatMap((root) => {
    const count = counts.get(root)
    return count === undefined ? [] : [{ root, symbols: count }]
  })
}

// `.` contains every path, so it is tried after every root that has a name.
function depth(root: string): number {
  return root === "." ? 0 : root.length
}

async function readUnheldPackage(
  workspaceRoot: string,
  root: string,
): Promise<Omit<ResolvedWorkspacePackages, "rootsInNoComponent">> {
  try {
    return { packages: await readWorkspacePackages(workspaceRoot, [root]), unreadManifests: [] }
  } catch (error) {
    if (!(error instanceof CoreError) || !UNHELD_MANIFEST_FAULTS.has(error.code)) {
      throw componentResolutionFailure(error)
    }
    return {
      packages: [],
      unreadManifests: [
        { manifestPath: `${root}/${NPM_MANIFEST}`, reason: describeThrown(error.cause ?? error) },
      ],
    }
  }
}

function componentFromConfig(entry: NonNullable<Config["components"]>[number]): Component {
  const languages = (entry.languages ?? []).map(makeLanguageId)
  const component: Component = {
    id: makeComponentId(entry.id),
    name: entry.name ?? entry.id,
    roots: entry.roots.map((root) => toDocumentPath(root, `components[id=${entry.id}] root`)),
    languages: languages.length > 0 ? languages : [makeLanguageId("ts")],
    description: entry.description ?? null,
  }
  if (entry.publicApi !== undefined && entry.publicApi.length > 0) {
    component.publicApi = entry.publicApi.map((written) =>
      publicApiEntry(written, `components[id=${entry.id}] publicApi entry`),
    )
  }
  if (entry.frameworks !== undefined && entry.frameworks.length > 0) {
    component.frameworks = [...entry.frameworks]
  }
  return component
}

function publicApiEntry(value: string, subject: string): string {
  const normalized = value.normalize("NFC")
  const violation = posixSpellingViolation(normalized, subject)
  if (violation !== null) throw new CoreError(violation.message, violation)
  // No path in the IR holds a "#", so a glob that did would match nothing.
  if (normalized.includes("#") && !isSymbolId(normalized)) {
    throw new CoreError(
      `${subject} "${normalized}" holds "#" but is no Symbol id, which is written "<language>:<path>#<name>", as in "ts:src/index.ts#Invoice"`,
      { code: "invalid-symbol-id", value: normalized },
    )
  }
  return normalized
}

function componentResolutionFailure(error: unknown): CliError {
  return componentSearchFailure("resolve", error)
}

const UNHELD_MANIFEST_FAULTS: ReadonlySet<CoreErrorCode> = new Set<CoreErrorCode>([
  "workspace-manifest-malformed",
  "workspace-manifest-unreadable",
])

const PLUGIN_COMPONENT_ERROR_CODES: ReadonlySet<CoreErrorCode> = new Set<CoreErrorCode>([
  "workspace-detector-failed",
  "workspace-detector-invalid",
])

const CONFIG_COMPONENT_ERROR_CODES: ReadonlySet<CoreErrorCode> = new Set<CoreErrorCode>([
  "invalid-component-id",
  "invalid-language-id",
  "invalid-symbol-id",
  "non-posix-path",
  "workspace-manifest-malformed",
  "workspace-root-outside",
])

export function pluginNamedFrameworks(
  config: Partial<Config>,
  registry: LoadedPlugins["registry"],
): PluginNamedFramework[] {
  const found: PluginNamedFramework[] = []
  for (const component of declaredComponents(config) ?? []) {
    for (const value of component.frameworks ?? []) {
      if (registry.findFramework(value) !== null) continue
      const manifest = registry.listPlugins().find((plugin) => plugin.name === value)
      const frameworkIds = manifest?.provides.frameworks ?? frameworkIdsForPlugin(value)
      if (frameworkIds === null) continue
      found.push({ component: component.id, value, frameworkIds: [...frameworkIds] })
    }
  }
  return found
}

/**
 * The values of a declared Component's `frameworks` that name nothing Aburi knows, in a list that
 * leaves a loaded framework plugin out of the Component's files. A plugin's name is said by
 * `pluginNamedFrameworks` instead.
 */
export function unmatchedFrameworks(
  config: Partial<Config>,
  plugins: Pick<LoadedPlugins, "frameworks" | "registry">,
): UnmatchedFramework[] {
  const { frameworks, registry } = plugins
  const manifests = registry.listPlugins()
  const pluginNames = new Set(manifests.map((plugin) => plugin.name))
  const recordedByLanguages = new Set(
    manifests.flatMap(({ provides }) =>
      (provides.workspaceDetectors ?? []).flatMap((detector) => detector.frameworks ?? []),
    ),
  )
  const found: UnmatchedFramework[] = []
  for (const component of declaredComponents(config) ?? []) {
    const listed = component.frameworks ?? []
    const leftOut = frameworks
      .filter(({ manifest }) => isRuledOut(manifest, listed, registry))
      .map(({ manifest }) => manifest.name)
    if (leftOut.length === 0) continue
    for (const value of listed) {
      if (DETECTED_FRAMEWORKS.has(value) || recordedByLanguages.has(value)) continue
      if (registry.findFramework(value) !== null) continue
      if (pluginNames.has(value) || frameworkIdsForPlugin(value) !== null) continue
      found.push({ component: component.id, value, leftOut })
    }
  }
  return found
}
