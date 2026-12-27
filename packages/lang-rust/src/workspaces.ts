import { findWorkspaceManifests, resolveMemberPatterns } from "@aburi/core"
import { settledValue } from "@aburi/tree-sitter-support"
import type {
  DetectedWorkspace,
  WorkspaceDetectionContext,
  WorkspaceDetector,
  WorkspaceMember,
} from "@aburi/types"
import {
  CARGO_MANIFEST,
  type CargoManifest,
  readCargoManifest,
  readFoundCargoManifests,
} from "./cargo"

/** The framework ids the packages a crate depends on record. */
const FRAMEWORK_OF_PACKAGE: ReadonlyMap<string, string> = new Map([
  ["axum", "axum"],
  ["actix-web", "actix"],
  ["rocket", "rocket"],
  ["warp", "warp"],
])

export const RUST_WORKSPACE_DETECTORS: readonly WorkspaceDetector[] = [
  {
    tool: "cargo",
    markers: [CARGO_MANIFEST],
    search: true,
    frameworks: [...FRAMEWORK_OF_PACKAGE.values()],
  },
]

/**
 * Where a manifest is most likely a copy: `cargo package` unpacks the crates it builds under
 * `target`. The files of a crate the project keeps there are scanned all the same.
 */
export const CARGO_SEARCH_IGNORES: readonly string[] = ["**/target/**", "**/node_modules/**"]

/**
 * The root manifest's `[workspace]` members, its own package among them when it declares one;
 * without a workspace, every package the tree holds, whether or not the root is one, as Cargo
 * builds each on its own.
 */
export async function detectCargoWorkspaces(
  ctx: WorkspaceDetectionContext,
): Promise<DetectedWorkspace[]> {
  if (!ctx.tools.includes("cargo")) return []
  const { workspaceRoot } = ctx
  const root = await readCargoManifest(workspaceRoot, CARGO_MANIFEST)
  if (root !== null && root.workspace !== null) {
    const { members: patterns, exclude } = root.workspace
    const members = await resolveMemberPatterns(workspaceRoot, patterns, {
      manifest: CARGO_MANIFEST,
      exclude,
    })
    const rootMember: WorkspaceMember[] =
      root.packageName === null ? [] : [{ root: ".", manifest: CARGO_MANIFEST }]
    return [
      {
        tool: "cargo",
        manifest: CARGO_MANIFEST,
        patterns: [...patterns],
        members: await described(workspaceRoot, [...rootMember, ...members]),
      },
    ]
  }
  const found = await findWorkspaceManifests(workspaceRoot, CARGO_MANIFEST, {
    respectGitignore: ctx.respectGitignore,
    configIgnore: ctx.configIgnore,
    ignore: CARGO_SEARCH_IGNORES,
  })
  const manifests = await readFoundCargoManifests(
    workspaceRoot,
    found.map((member) => member.manifest),
    ctx.log,
  )
  const members = packagesOf(found, manifests)
  return members.length === 0 ? [] : [{ tool: "cargo", members }]
}

async function described(
  workspaceRoot: string,
  members: readonly WorkspaceMember[],
): Promise<WorkspaceMember[]> {
  const read = await Promise.allSettled(
    members.map((member) => readCargoManifest(workspaceRoot, member.manifest)),
  )
  return packagesOf(members, read.map(settledValue))
}

/** The members whose manifest, read at the same index, declares a package. */
function packagesOf(
  members: readonly WorkspaceMember[],
  manifests: readonly (CargoManifest | null)[],
): WorkspaceMember[] {
  return members.flatMap((member, index) => {
    const manifest = manifests[index]
    return manifest?.packageName == null ? [] : [describedBy(manifest, member)]
  })
}

function describedBy(manifest: CargoManifest, member: WorkspaceMember): WorkspaceMember {
  const frameworks = frameworksOf(manifest.dependencies)
  return {
    ...member,
    ...(manifest.packageName === null ? {} : { name: manifest.packageName }),
    ...(frameworks.length === 0 ? {} : { frameworks }),
  }
}

function frameworksOf(dependencies: readonly string[]): string[] {
  const frameworks = new Set<string>()
  for (const name of dependencies) {
    const framework = FRAMEWORK_OF_PACKAGE.get(name)
    if (framework !== undefined) frameworks.add(framework)
  }
  return [...frameworks].sort()
}
