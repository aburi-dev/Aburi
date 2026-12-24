import { stat } from "node:fs/promises"
import { resolve } from "node:path"
import type { LanguageId, RelativePath, SkippedFile as SkippedFileRecord } from "@aburi/types"
import { toNfc } from "../codepoints"
import { NPM_MANIFEST } from "../component-manifest"
import { symbolIdSeparatorSite, toDocumentPath, type UnnameableSite, unnameableSite } from "../id"
import { languageOfExtension } from "../language-extensions"
import { compareBy, compareCodeUnit } from "../order"
import { describeThrown, isVanishedFile } from "./faults"
import { openGitignoreTree } from "./gitignore"
import { type LanguageFileDrops, languageDropMatcher } from "./language-drops"
import type { PackageManifestFile } from "./packages"
import { fileExtension } from "./route"
import { type PassesOverDirectory, walk } from "./walk"

export const CORE_IGNORE_PATTERNS: readonly string[] = [
  "**/node_modules/**",
  "**/.yarn/**",
  "**/.pnp.cjs",
  "**/.pnp.loader.mjs",
  "**/dist/**",
  "**/build/**",
  "**/out/**",
  "**/target/**",
  "**/.next/**",
  "**/.nuxt/**",
  "**/.svelte-kit/**",
  "**/.output/**",
  "**/.vitepress/cache/**",
  "**/coverage/**",
  "**/__snapshots__/**",
  "**/*.snap",
  "**/*.d.ts",
  "**/*.d.mts",
  "**/*.d.cts",
  "**/*.generated.*",
  "**/*.gen.*",
  "**/*.g.ts",
  "**/*.min.js",
  "**/*.bundle.js",
  "**/__pycache__/**",
  "**/*.pyc",
  "**/.venv/**",
  "**/venv/**",
  "**/site-packages/**",
  "**/vendor/**",
  "**/Cargo.lock",
  "**/go.sum",
]

export const DEFAULT_MAX_FILE_SIZE_BYTES: number = 2 * 1024 * 1024

export interface DiscoverOptions {
  workspaceRoot: string
  ignore?: readonly string[]
  passesOverDirectory?: PassesOverDirectory | undefined
  /** Each language's drop patterns, which leave out only the files of the extensions it claims. */
  languageDrops?: readonly LanguageFileDrops[]
  respectGitignore?: boolean
  maxFileSizeBytes?: number
  languageExtensions?: readonly string[]
}

export interface DiscoveredFile {
  path: RelativePath
  fsPath: string
  size: number
}

export interface SkippedFile extends SkippedFileRecord {
  detail?: string
}

export type UnrepresentableFile = UnnameableFile | CollidingFile

interface UnrepresentableBase {
  fsPath: string
}

export interface UnnameableFile extends UnrepresentableBase {
  reason: UnnameableSite["reason"]
  unnameablePrefix: string
}

export interface CollidingFile extends UnrepresentableBase {
  reason: "colliding-spelling"
  documentPath: string
}

/** A file of a language no loaded plugin claims, which the Document counts nowhere. */
export interface UnclaimedFile {
  path: string
  language: LanguageId
}

export interface DiscoverResult {
  files: DiscoveredFile[]
  skipped: SkippedFile[]
  unrepresentableFiles: UnrepresentableFile[]
  unclaimedFiles: UnclaimedFile[]
  /** Every `package.json` the walk reached and git does not ignore, by directory. */
  packageManifests: PackageManifestFile[]
  /**
   * The manifests, TypeScript and JavaScript project configs and lock files the walk reached, which
   * decide what an import leads to and which version of it, as the filesystem spells their paths.
   */
  projectFiles: string[]
}

const PROJECT_FILE =
  /(?:^|\/)(?:package\.json|[jt]sconfig[^/]*\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/

export async function discoverFiles(options: DiscoverOptions): Promise<DiscoverResult> {
  const workspaceRoot = resolve(options.workspaceRoot)
  const maxSize = options.maxFileSizeBytes ?? DEFAULT_MAX_FILE_SIZE_BYTES
  const respectGitignore = options.respectGitignore ?? true

  const dropGlobs = [...CORE_IGNORE_PATTERNS, ...(options.ignore ?? [])]
  const droppedByLanguage = languageDropMatcher(options.languageDrops ?? [])

  const gitignore = respectGitignore ? openGitignoreTree(workspaceRoot) : null

  const matches = await walk(["**/*"], {
    cwd: workspaceRoot,
    ignore: dropGlobs,
    onlyFiles: true,
    dot: true,
    absolute: false,
    // Followed, a link gives a file one Symbol id per path reaching it and brings in files from
    // outside the workspace. Git keeps the link itself as an entry, but never looks behind it.
    followSymbolicLinks: false,
    skipNestedCheckouts: true,
    passesOverDirectory: options.passesOverDirectory,
    gitignore,
  })

  const extensions = new Set((options.languageExtensions ?? []).map(toNfc))
  const files: DiscoveredFile[] = []
  const skipped: SkippedFile[] = []
  const unrepresentableFiles: UnrepresentableFile[] = []
  const unclaimedFiles: UnclaimedFile[] = []
  const claimants = new Map<string, string[]>()
  const packageManifests: PackageManifestFile[] = []
  const projectFiles = matches.filter((path) => PROJECT_FILE.test(path)).sort(compareCodeUnit)

  for (const rawPath of matches) {
    if (isPackageManifest(rawPath) && (gitignore === null || !(await gitignore.ignores(rawPath)))) {
      packageManifests.push({ root: directoryOf(rawPath), fsPath: rawPath })
    }
    const claimed = extensions.size === 0 || hasKnownExtension(rawPath, extensions)
    const unclaimedLanguage = claimed ? null : languageOfExtension(rawPath)
    if (!claimed && unclaimedLanguage === null) continue
    if (claimed && droppedByLanguage(rawPath)) continue

    if (gitignore !== null && (await gitignore.ignores(rawPath))) continue

    if (unclaimedLanguage !== null) {
      unclaimedFiles.push({ path: toNfc(rawPath), language: unclaimedLanguage })
      continue
    }

    const unnameable = unnameableSite(rawPath)
    if (unnameable !== null) {
      unrepresentableFiles.push({
        fsPath: rawPath,
        reason: unnameable.reason,
        unnameablePrefix: unnameable.prefix,
      })
      continue
    }

    const documentPath = toDocumentPath(rawPath)

    const claimantsByPath = claimants.get(documentPath)
    if (claimantsByPath === undefined) claimants.set(documentPath, [rawPath])
    else claimantsByPath.push(rawPath)

    const separatorSite = symbolIdSeparatorSite(documentPath)
    if (separatorSite !== null) {
      const quotedSeparators = separatorSite.separators
        .map((separator) => `"${separator}"`)
        .join(" and ")
      skipped.push({
        path: documentPath,
        reason: "unroutable",
        detail: `its path segment "${separatorSite.segment}" contains ${quotedSeparators}, which a Symbol id is split on, so nothing declared in this file could be given an id`,
      })
      continue
    }

    // A filesystem that stores names as given does not answer to the normalized spelling.
    const absolute = resolve(workspaceRoot, rawPath)
    let size: number
    try {
      const info = await stat(absolute)
      size = info.size
    } catch (error) {
      if (!isVanishedFile(error)) throw error
      skipped.push({ path: documentPath, reason: "unreadable", detail: describeThrown(error) })
      continue
    }

    if (size > maxSize) {
      skipped.push({ path: documentPath, reason: "over-size", detail: `${size} > ${maxSize}` })
      continue
    }

    files.push({ path: documentPath, fsPath: rawPath, size })
  }

  withdrawCollisions(claimants, files, skipped, unrepresentableFiles)

  files.sort(compareBy((file) => file.path))
  skipped.sort(compareBy((file) => file.path))
  unrepresentableFiles.sort(compareBy((file) => file.fsPath))
  unclaimedFiles.sort(compareBy((file) => file.path))
  packageManifests.sort(compareBy((manifest) => manifest.root))

  return { files, skipped, unrepresentableFiles, unclaimedFiles, packageManifests, projectFiles }
}

function isPackageManifest(path: string): boolean {
  return path === NPM_MANIFEST || path.endsWith(`/${NPM_MANIFEST}`)
}

function directoryOf(path: string): RelativePath {
  const slash = path.lastIndexOf("/")
  return toNfc(slash < 0 ? "." : path.slice(0, slash)) as RelativePath
}

function withdrawCollisions(
  claimants: ReadonlyMap<string, readonly string[]>,
  files: DiscoveredFile[],
  skipped: SkippedFile[],
  unrepresentableFiles: UnrepresentableFile[],
): void {
  const collided = new Set<string>()
  for (const [documentPath, spellings] of claimants) {
    if (spellings.length < 2) continue
    collided.add(documentPath)
    for (const fsPath of spellings) {
      unrepresentableFiles.push({ fsPath, reason: "colliding-spelling", documentPath })
    }
  }
  if (collided.size === 0) return
  for (const list of [files, skipped]) {
    for (let i = list.length - 1; i >= 0; i--) {
      const entry = list[i]
      if (entry !== undefined && collided.has(entry.path)) list.splice(i, 1)
    }
  }
}

function hasKnownExtension(path: string, extensions: ReadonlySet<string>): boolean {
  const extension = fileExtension(path)
  return extension !== null && extensions.has(extension)
}
