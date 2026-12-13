import { resolve } from "node:path"
import type { FilePackage, RelativePath } from "@aburi/types"
import { stripUtf8Bom } from "../codepoints"
import { isRecord } from "../collections"
import {
  collectFrameworks,
  type FrameworkDetectionTable,
  NPM_MANIFEST,
} from "../component-manifest"
import { compareCodeUnit } from "../order"
import { readManifestText } from "../workspace-fs"

/** A `package.json` discovery reached. */
export interface PackageManifestFile {
  /** The directory holding it, normalised; `.` for the workspace root. */
  readonly root: RelativePath
  /** Its path as the walk spelled it, relative to the workspace root. */
  readonly fsPath: string
}

// Enough reads in flight to hide their latency, and few enough to stay clear of the open-file limit.
const READS_IN_FLIGHT = 32

export async function readFilePackages(
  workspaceRoot: string,
  manifests: readonly PackageManifestFile[],
  table: FrameworkDetectionTable,
): Promise<FilePackage[]> {
  const packages: FilePackage[] = []
  for (let start = 0; start < manifests.length; start += READS_IN_FLIGHT) {
    const batch = manifests.slice(start, start + READS_IN_FLIGHT)
    const read = await Promise.all(
      batch.map(async ({ root, fsPath }) => ({
        root,
        frameworks: await frameworksIn(resolve(workspaceRoot, fsPath), table),
      })),
    )
    packages.push(...read)
  }
  return packages
}

// Unlike a Component's, this manifest is only evidence, so one that does not parse gives none
// rather than ending the run.
async function frameworksIn(path: string, table: FrameworkDetectionTable): Promise<string[]> {
  const text = await readManifestText(path)
  if (text === null) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(stripUtf8Bom(text))
  } catch {
    return []
  }
  return isRecord(parsed) ? collectFrameworks(parsed, table) : []
}

/**
 * The frameworks the `package.json` directly in each of `roots` records, together and sorted. A
 * root holding none, or one that does not parse, records none.
 */
export async function frameworksRecordedAt(
  workspaceRoot: string,
  roots: readonly string[],
  table: FrameworkDetectionTable,
): Promise<string[]> {
  const recorded = await Promise.all(
    roots.map((root) => frameworksIn(resolve(workspaceRoot, root, NPM_MANIFEST), table)),
  )
  return [...new Set(recorded.flat())].sort(compareCodeUnit)
}
