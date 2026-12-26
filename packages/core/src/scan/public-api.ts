import type { Component, ImportResolver, Logger } from "@aburi/types"
import { resolveRelativeSpecifier } from "../callgraph-specifier"
import { toNfc } from "../codepoints"
import { describeThrown } from "./faults"
import { builtOutputGuesses } from "./package-entry"
import type { LanguageRouter } from "./route"

export interface PublicApiSourcesInput {
  workspaceRoot: string
  installedRoot?: string
  /** `config.respectGitignore`, handed to each language's resolver. */
  respectGitignore: boolean
  /** `config.ignore`, handed to each language's resolver. */
  configIgnore: readonly string[]
  components: readonly Component[]
  /** Every file the scan read. */
  files: ReadonlySet<string>
  router: LanguageRouter
  logger: Logger
}

// A glob or a Symbol id names no one file to map.
const NOT_A_PATH = /[*?[\]{}!#]/

/**
 * The Components with each `publicApi` entry that names a file the scan did not read, such as a
 * package's built output, replaced by the source that file is built from, where that is one the
 * scan read: the one the language's build config says, else where such sources are commonly kept.
 */
export async function withPublicApiSources(input: PublicApiSourcesInput): Promise<Component[]> {
  const resolvers = new Map<string, ImportResolver | null>()
  // What a resolver has to say about the build config, extraction's resolvers said already.
  const debug = (message: string, meta?: Record<string, unknown>) =>
    input.logger.debug(message, meta)
  const log: Logger = { debug, info: debug, warn: debug, error: debug }
  const resolverOf = (output: string): ImportResolver | null => {
    const language = input.router.route(output)
    if (language === null || typeof language.createImportResolver !== "function") return null
    const plugin = language.manifest.name
    if (!resolvers.has(plugin)) {
      try {
        resolvers.set(
          plugin,
          language.createImportResolver({
            workspaceRoot: input.workspaceRoot,
            respectGitignore: input.respectGitignore,
            configIgnore: input.configIgnore,
            ...(input.installedRoot === undefined ? {} : { installedRoot: input.installedRoot }),
            log,
          }),
        )
      } catch (error) {
        // Extraction asked the same plugin and warned about it already.
        input.logger.debug(
          `Plugin ${plugin}: creating its import resolver threw: ${describeThrown(error)}, so the sources of built output a Component's publicApi names are not read through it.`,
        )
        resolvers.set(plugin, null)
      }
    }
    return resolvers.get(plugin) ?? null
  }
  const declaredSources = async (output: string): Promise<readonly string[]> => {
    const resolver = resolverOf(output)
    if (resolver === null || typeof resolver.sourcesOf !== "function") return []
    try {
      const paths: unknown = await resolver.sourcesOf(output)
      return Array.isArray(paths)
        ? paths.filter((path): path is string => typeof path === "string").map(toNfc)
        : []
    } catch (error) {
      input.logger.debug(
        `Plugin ${input.router.route(output)?.manifest.name}: its import resolver threw on the sources of ${output}: ${describeThrown(error)}.`,
      )
      return []
    }
  }
  const sourceOf = async (component: Component, entry: string): Promise<string> => {
    if (NOT_A_PATH.test(entry) || input.files.has(entry)) return entry
    const candidates = [
      ...(await declaredSources(entry)),
      ...component.roots.flatMap((root) => builtOutputGuesses(root, entry)),
    ]
    for (const candidate of candidates) {
      const found = resolveRelativeSpecifier({
        fromDirectory: "",
        specifier: candidate,
        layout: input.router.layoutOf(entry),
        knownFiles: input.files,
      })
      if (found !== null) return found
    }
    return entry
  }
  return Promise.all(
    input.components.map(async (component) => {
      if (component.publicApi === undefined) return component
      const publicApi: string[] = []
      for (const entry of component.publicApi) publicApi.push(await sourceOf(component, entry))
      return { ...component, publicApi }
    }),
  )
}
