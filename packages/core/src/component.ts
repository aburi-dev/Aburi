import type { Component, ComponentId, LanguageId, RelativePath } from "@aburi/types"
import { type CandidateRoot, decideId, decideName, resolveIdCollisions } from "./component-id"
import {
  countLanguagesOutside,
  countLanguagesPerRoot,
  type LanguageCensus,
} from "./component-languages"
import {
  collectFrameworks,
  collectPublicApi,
  declaredNamesOf,
  dependencyNamesOf,
  type FrameworkDetectionTable,
  type IgnoredPublicApiValue,
  type ManifestSource,
  NPM_MANIFEST,
  readNpmManifest,
} from "./component-manifest"
import { CoreError, type CoreErrorCode } from "./errors"
import { makeLanguageId, toDocumentPath } from "./id"
import { compareBy, compareCodeUnit } from "./order"
import type { LanguageFileDrops } from "./scan/language-drops"
import type { PassesOverDirectory } from "./scan/walk"
import {
  type DetectManagersOptions,
  type DetectManagersResult,
  detectManagers,
  type WorkspaceCandidate,
} from "./workspace"

const FALLBACK_LANGUAGE: LanguageId = makeLanguageId("ts")

const NO_LANGUAGE: LanguageCensus = { languages: [], named: false }

export interface DetectComponentsOptions extends DetectManagersOptions {
  /** Absolute. */
  workspaceRoot: string
  passesOverDirectory?: PassesOverDirectory
  /** Each language's drop patterns, which leave out only the files of the extensions it claims. */
  languageDrops?: readonly LanguageFileDrops[]
  /**
   * What a Component's dependencies record as its frameworks: `frameworkDetectionTable` of the
   * registry `scan` is given, so the two agree on which plugins a Component rules out, or
   * `CORE_FRAMEWORK_DETECTION` where no plugin is registered.
   */
  frameworkDetection: FrameworkDetectionTable
  /** What `detectManagers` found for the caller already, so no detector is asked twice. */
  managers?: Pick<DetectManagersResult, "workspaces">
}

/** A string `package.json` value of a detected Component that gave its `publicApi` no entry. */
export interface IgnoredPublicApi extends IgnoredPublicApiValue {
  component: ComponentId
  /** Workspace-relative. */
  manifestPath: string
}

export interface DetectComponentsResult {
  components: Component[]
  /** By component id, then in the order its manifest holds them. */
  ignoredPublicApi: IgnoredPublicApi[]
  /**
   * Every package the `package.json` at the workspace root or at a detected Component's root names
   * in `dependencies`, `devDependencies`, `peerDependencies` or `optionalDependencies`, sorted.
   */
  dependencyNames: string[]
  /**
   * The Components too small for any language to reach the census's threshold: their `languages`
   * name every language they hold, or `ts` where they hold none.
   */
  languageFallbacks: ComponentId[]
  /** Those of them that hold no file of any language the census names, whose `ts` is no finding. */
  withoutLanguage: ComponentId[]
}

export async function detectComponents(
  options: DetectComponentsOptions,
): Promise<DetectComponentsResult> {
  const { candidates: mergedCandidates, rootUnclaimed } = await componentCandidates(options)
  const { workspaceRoot } = options
  const roots = mergedCandidates.map((entry) => entry.relativeRoot)
  const [languages, outside] = await Promise.all([
    countLanguagesPerRoot(workspaceRoot, roots, options),
    rootUnclaimed ? countLanguagesOutside(workspaceRoot, roots, options) : NO_LANGUAGE,
  ])
  if (outside.languages.length > 0) {
    const root = rootCandidate(workspaceRoot)
    mergedCandidates.push(root)
    languages.set(root.relativeRoot, outside)
  }
  const [built, rootDependencies] = await Promise.all([
    Promise.all(
      mergedCandidates.map((entry) =>
        buildComponent(
          entry,
          languages.get(entry.relativeRoot) ?? NO_LANGUAGE,
          options.frameworkDetection,
        ),
      ),
    ),
    mergedCandidates.some((entry) => entry.relativeRoot === ".")
      ? new Set<string>()
      : readNpmManifest(workspaceRoot).then(dependencyNamesOf),
  ])
  // Collision resolution renames in place, so each ignored value is labelled after it.
  const components = resolveIdCollisions(built.map(({ component }) => component)).sort(
    compareBy((component) => component.id),
  )
  const ignoredPublicApi = built
    .flatMap(({ component, root, ignored }) =>
      ignored.map((value) => ({
        component: component.id,
        manifestPath: root === "." ? NPM_MANIFEST : `${root}/${NPM_MANIFEST}`,
        ...value,
      })),
    )
    .sort(compareBy((value) => value.component))
  const dependencyNames = new Set(rootDependencies)
  for (const { dependencies } of built) for (const name of dependencies) dependencyNames.add(name)
  return {
    components,
    ignoredPublicApi,
    dependencyNames: [...dependencyNames].sort(compareCodeUnit),
    languageFallbacks: idsOf(built.filter(({ census }) => !census.named)),
    withoutLanguage: idsOf(built.filter(({ census }) => census.languages.length === 0)),
  }
}

/**
 * The `dependencyNames` `detectComponents` reports, read from the same manifests without the
 * language census. A manifest that cannot be read or parsed names none, where `detectComponents`
 * fails on it.
 */
export async function detectDependencyNames(
  options: Pick<DetectComponentsOptions, "workspaceRoot" | "respectGitignore" | "managers">,
): Promise<string[]> {
  const { candidates } = await componentCandidates(options)
  if (!candidates.some((entry) => entry.relativeRoot === ".")) {
    candidates.push(rootCandidate(options.workspaceRoot))
  }
  const names = new Set<string>()
  for (const dependencies of await Promise.all(candidates.map(readableDependencies))) {
    for (const name of dependencies) names.add(name)
  }
  return [...names].sort(compareCodeUnit)
}

// Components a config declares leave most of these manifests unread by a scan, or read for a
// package's name alone.
async function readableDependencies(entry: MergedCandidate): Promise<Set<string>> {
  try {
    return await manifestDependencies(entry)
  } catch (error) {
    if (error instanceof CoreError && UNREADABLE_MANIFEST.has(error.code)) return new Set()
    throw error
  }
}

const UNREADABLE_MANIFEST: ReadonlySet<CoreErrorCode> = new Set<CoreErrorCode>([
  "workspace-manifest-malformed",
  "workspace-manifest-unreadable",
])

interface ComponentCandidates {
  candidates: MergedCandidate[]
  /**
   * No file declares which directories the workspace's projects are, and the root is not one that
   * was found, so files outside every candidate are still a project's: the root's own.
   */
  rootUnclaimed: boolean
}

async function componentCandidates(
  options: Pick<
    DetectComponentsOptions,
    "workspaceRoot" | "respectGitignore" | "ignore" | "languages" | "managers"
  >,
): Promise<ComponentCandidates> {
  const { workspaces } =
    options.managers ??
    (await detectManagers(options.workspaceRoot, {
      respectGitignore: options.respectGitignore,
      ignore: options.ignore,
      languages: options.languages,
    }))
  if (workspaces.length === 0) {
    return { candidates: [rootCandidate(options.workspaceRoot)], rootUnclaimed: false }
  }
  const candidates = mergeCandidatesByPath(workspaces)
  return {
    candidates,
    rootUnclaimed:
      workspaces.every((candidate) => candidate.searched === true) &&
      !candidates.some((candidate) => candidate.relativeRoot === "."),
  }
}

interface MergedCandidate extends CandidateRoot {
  readonly relativeRoot: RelativePath
  readonly sources: ManifestSource[]
  /** What language plugins' detectors handed over for the directory, beside its `package.json`. */
  readonly publicApi: Set<string>
  readonly frameworks: Set<string>
}

function rootCandidate(workspaceRoot: string): MergedCandidate {
  return {
    relativeRoot: toDocumentPath("."),
    absoluteRoot: workspaceRoot,
    sources: [],
    publicApi: new Set(),
    frameworks: new Set(),
  }
}

function mergeCandidatesByPath(candidates: readonly WorkspaceCandidate[]): MergedCandidate[] {
  const byPath = new Map<string, MergedCandidate>()
  for (const candidate of candidates) {
    let merged = byPath.get(candidate.relativeRoot)
    if (merged === undefined) {
      merged = {
        relativeRoot: candidate.relativeRoot,
        absoluteRoot: candidate.absoluteRoot,
        sources: [],
        publicApi: new Set(),
        frameworks: new Set(),
      }
      byPath.set(candidate.relativeRoot, merged)
    }
    const source: ManifestSource = { path: candidate.manifestPath, tool: candidate.managerTool }
    if (candidate.name !== undefined) source.name = candidate.name
    merged.sources.push(source)
    for (const entry of candidate.publicApi ?? []) merged.publicApi.add(entry)
    for (const framework of candidate.frameworks ?? []) merged.frameworks.add(framework)
  }
  return [...byPath.values()]
}

async function manifestDependencies(entry: MergedCandidate): Promise<Set<string>> {
  return dependencyNamesOf(await readNpmManifest(entry.absoluteRoot))
}

interface BuiltComponent {
  component: Component
  root: string
  ignored: IgnoredPublicApiValue[]
  dependencies: ReadonlySet<string>
  census: LanguageCensus
}

function idsOf(built: readonly BuiltComponent[]): ComponentId[] {
  return built.map(({ component }) => component.id).sort(compareCodeUnit)
}

async function buildComponent(
  entry: MergedCandidate,
  census: LanguageCensus,
  frameworkDetection: FrameworkDetectionTable,
): Promise<BuiltComponent> {
  const npmManifest = await readNpmManifest(entry.absoluteRoot)
  const declared = await declaredNamesOf(entry.absoluteRoot, npmManifest, entry.sources)
  const id = decideId(entry, declared)
  const name = decideName(entry, declared)
  const frameworks = sortedUnion(
    collectFrameworks(npmManifest, frameworkDetection),
    entry.frameworks,
  )
  const publicApi = collectPublicApi(npmManifest, entry.relativeRoot)
  const publicApiEntries = sortedUnion(publicApi.entries, entry.publicApi)
  const component: Component = {
    id,
    name,
    roots: [entry.relativeRoot],
    languages: census.languages.length > 0 ? [...census.languages] : [FALLBACK_LANGUAGE],
    description: null,
  }
  if (publicApiEntries.length > 0) component.publicApi = publicApiEntries
  if (frameworks.length > 0) component.frameworks = frameworks
  return {
    component,
    root: entry.relativeRoot,
    ignored: publicApi.ignored,
    dependencies: dependencyNamesOf(npmManifest),
    census,
  }
}

function sortedUnion(first: Iterable<string>, second: Iterable<string>): string[] {
  return [...new Set([...first, ...second])].sort(compareCodeUnit)
}
