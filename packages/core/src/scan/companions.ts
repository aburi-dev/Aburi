import type { CompanionFile, FrameworkFileContext, FrameworkPlugin } from "@aburi/types"
import { toNfc } from "../codepoints"
import { describeJsonType } from "./faults"
import type { ImportOrigins, OpenedCompanion } from "./import-origins"

/** The files the plugins classifying a file read beside it, and the trees opened for them. */
export interface OpenCompanions {
  readonly files: ReadonlyMap<string, CompanionFile | null>
  /** What the reader releases once the file's Symbols are classified. */
  readonly opened: readonly OpenedCompanion[]
}

export const NO_COMPANIONS: OpenCompanions = { files: new Map(), opened: [] }

/**
 * Reads each file a plugin names in `companionFiles`, once however many name it. Without `origins`
 * there is nothing to read them through, so every path reads as no file.
 */
export async function openCompanions(
  plugins: readonly FrameworkPlugin[],
  ctx: FrameworkFileContext,
  origins: ImportOrigins | undefined,
): Promise<OpenCompanions> {
  const paths = new Set<string>()
  for (const plugin of plugins) {
    for (const path of namedPaths(plugin, ctx)) paths.add(path)
  }
  if (paths.size === 0) return NO_COMPANIONS
  const files = new Map<string, CompanionFile | null>()
  const opened: OpenedCompanion[] = []
  for (const path of paths) {
    const companion = origins === undefined ? null : await origins.companion(toNfc(path))
    if (companion !== null && companion.tree !== null) opened.push(companion)
    files.set(path, companion === null ? null : { file: companion.file, tree: companion.tree })
  }
  return { files, opened }
}

// A plugin outside the tree may answer anything; a path the scan cannot look up names no file.
function namedPaths(plugin: FrameworkPlugin, ctx: FrameworkFileContext): string[] {
  if (plugin.companionFiles === undefined) return []
  const named: unknown = plugin.companionFiles(ctx)
  if (!Array.isArray(named)) {
    throw new TypeError(
      `${plugin.manifest.name}: companionFiles returned ${describeJsonType(named)}, not a list of paths`,
    )
  }
  return named.filter((path): path is string => typeof path === "string" && path.length > 0)
}
