import type { Component, ComponentId, LanguageId, RelativePath } from "@aburi/types"
import { type CandidateRoot, decideId, decideName, resolveIdCollisions } from "./component-id"
import { countLanguagesPerRoot } from "./component-languages"
import {
  CORE_FRAMEWORK_DETECTION,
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
import { makeLanguageId, toDocumentPath } from "./id"
import { compareBy, compareCodeUnit } from "./order"
import {
  CORE_WORKSPACE_TOOLS,
  type DetectManagersOptions,
  type DetectManagersResult,
  detectManagers,
  type WorkspaceCandidate,
} from "./workspace"

/**
 * What Aburi's own Component detection records, as a vocabulary registry's options: a plugin that
 * would contradict it is refused when it registers.
 */
export const CORE_DETECTION_VOCAB: {
  readonly coreFrameworkDetection: FrameworkDetectionTable
  readonly coreWorkspaceTools: ReadonlySet<string>
} = {
  coreFrameworkDetection: CORE_FRAMEWORK_DETECTION,
  coreWorkspaceTools: CORE_WORKSPACE_TOOLS,
}

const FALLBACK_LANGUAGE: LanguageId = makeLanguageId("ts")

export interface DetectComponentsOptions extends DetectManagersOptions {
  /** Absolute. */
  workspaceRoot: string
  ignore?: readonly string[]
  /** What a Component's dependencies record as its frameworks; Aburi's own table when absent. */
  frameworkDetection?: FrameworkDetectionTable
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
}

export async function detectComponents(
  options: DetectComponentsOptions,
): Promise<DetectComponentsResult> {
  const { workspaces } =
    options.managers ??
    (await detectManagers(options.workspaceRoot, {
      respectGitignore: options.respectGitignore,
      languages: options.languages,
    }))
  const mergedCandidates =
    workspaces.length === 0
      ? [rootCandidate(options.workspaceRoot)]
      : mergeCandidatesByPath(workspaces)
  const languages = await countLanguagesPerRoot(
    options.workspaceRoot,
    mergedCandidates.map((entry) => entry.relativeRoot),
    options,
  )
  const [built, rootDependencies] = await Promise.all([
    Promise.all(
      mergedCandidates.map((entry) =>
        buildComponent(
          entry,
          languages.get(entry.relativeRoot) ?? [],
          options.frameworkDetection ?? CORE_FRAMEWORK_DETECTION,
        ),
      ),
    ),
    mergedCandidates.some((entry) => entry.relativeRoot === ".")
      ? new Set<string>()
      : readNpmManifest(options.workspaceRoot).then(dependencyNamesOf),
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

interface BuiltComponent {
  component: Component
  root: string
  ignored: IgnoredPublicApiValue[]
  dependencies: ReadonlySet<string>
}

async function buildComponent(
  entry: MergedCandidate,
  languages: readonly LanguageId[],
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
    languages: languages.length > 0 ? [...languages] : [FALLBACK_LANGUAGE],
    description: null,
  }
  if (publicApiEntries.length > 0) component.publicApi = publicApiEntries
  if (frameworks.length > 0) component.frameworks = frameworks
  return {
    component,
    root: entry.relativeRoot,
    ignored: publicApi.ignored,
    dependencies: dependencyNamesOf(npmManifest),
  }
}

function sortedUnion(first: Iterable<string>, second: Iterable<string>): string[] {
  return [...new Set([...first, ...second])].sort(compareCodeUnit)
}
