import { resolve } from "node:path"
import type { FilePackage, RelativePath } from "@aburi/types"
import { stripUtf8Bom } from "../codepoints"
import { isRecord } from "../collections"
import {
  collectFrameworks,
  dependencyNamesOf,
  type FrameworkDetectionTable,
  importableDependenciesOf,
  NPM_MANIFEST,
  type NpmManifest,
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

/** What a `package.json` the scan walked records. */
export interface ScannedPackage extends Pick<FilePackage, "root" | "frameworks"> {
  /** The packages outside the workspace its dependency fields let the files under it import, sorted. */
  readonly dependencies: readonly string[]
  /** Whether a dependency field names any package, one of the workspace's own included. */
  readonly declaresDependencies: boolean
}

// Enough reads in flight to hide their latency, and few enough to stay clear of the open-file limit.
const READS_IN_FLIGHT = 32

export async function readFilePackages(
  workspaceRoot: string,
  manifests: readonly PackageManifestFile[],
  table: FrameworkDetectionTable,
): Promise<ScannedPackage[]> {
  const packages: ScannedPackage[] = []
  for (let start = 0; start < manifests.length; start += READS_IN_FLIGHT) {
    const batch = manifests.slice(start, start + READS_IN_FLIGHT)
    const read = await Promise.all(
      batch.map(async ({ root, fsPath }) => {
        const manifest = await evidenceIn(resolve(workspaceRoot, fsPath))
        return {
          root,
          frameworks: collectFrameworks(manifest, table),
          dependencies: importableDependenciesOf(manifest),
          declaresDependencies: dependencyNamesOf(manifest).size > 0,
        }
      }),
    )
    packages.push(...read)
  }
  return packages
}

// Unlike a Component's, this manifest is only evidence, so one that does not parse gives none
// rather than ending the run.
async function evidenceIn(path: string): Promise<NpmManifest | null> {
  const text = await readManifestText(path)
  if (text === null) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(stripUtf8Bom(text))
  } catch {
    return null
  }
  return isRecord(parsed) ? parsed : null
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
    roots.map(async (root) =>
      collectFrameworks(await evidenceIn(resolve(workspaceRoot, root, NPM_MANIFEST)), table),
    ),
  )
  return [...new Set(recorded.flat())].sort(compareCodeUnit)
}
