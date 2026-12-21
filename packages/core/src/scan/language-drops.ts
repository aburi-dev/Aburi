import type { LanguagePlugin } from "@aburi/types"
import picomatch from "picomatch"
import { toNfc } from "../codepoints"
import { asTheWalkReads, isNegated } from "./drop-patterns"
import { fileExtension } from "./route"

/** A language plugin's `fileDropPatterns` and the extensions it claims, whose files they drop. */
export interface LanguageFileDrops {
  readonly extensions: readonly string[]
  readonly patterns: readonly string[]
}

/** The file-drop patterns of each language that declares some, scoped to its own extensions. */
export function languageFileDrops(languages: readonly LanguagePlugin[]): LanguageFileDrops[] {
  return languages.flatMap(({ fileExtensions, fileDropPatterns = [] }) =>
    fileDropPatterns.length === 0
      ? []
      : [{ extensions: fileExtensions, patterns: fileDropPatterns }],
  )
}

/**
 * Whether a language's patterns drop a workspace-relative POSIX path: its extension is one that
 * language claims, and one of the patterns names the file or a directory above it, as the walk reads
 * a drop pattern.
 */
export function languageDropMatcher(
  drops: readonly LanguageFileDrops[],
): (path: string) => boolean {
  const byExtension = new Map<string, (path: string) => boolean>()
  for (const { extensions, patterns } of drops) {
    const written = patterns.filter((pattern) => !isNegated(pattern))
    if (written.length === 0) continue
    const matches = picomatch(written.map(asTheWalkReads), { dot: true, posix: true })
    for (const extension of extensions) {
      const key = fileExtension(extension)
      if (key !== null) byExtension.set(key, matches)
    }
  }
  if (byExtension.size === 0) return () => false
  return (path) => {
    const extension = fileExtension(path)
    const matches = extension === null ? undefined : byExtension.get(extension)
    return matches?.(toNfc(path)) === true
  }
}
