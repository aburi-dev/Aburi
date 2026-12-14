import type { FileComponent, FilePackage } from "@aburi/types"

/**
 * The directory a framework reads its file conventions from, workspace-relative: the nearest
 * `package.json`'s where it lies at or below the root of the file's Component, or no Component
 * holds the file; else the Component's root. A Component rooted inside one of `conventions` under
 * the package, the directories the framework itself names (`app`, `src`), is part of the package's
 * project, so the package's directory stands there too.
 */
export function projectRoot(
  component: FileComponent | null,
  nearestPackage: FilePackage | null,
  conventions: readonly string[],
): string {
  if (nearestPackage === null) return component?.root ?? "."
  if (component === null) return nearestPackage.root
  const below = segmentsBelow(component.root, nearestPackage.root)
  if (below === null) return nearestPackage.root
  const [first = ""] = below
  return conventions.includes(first) ? nearestPackage.root : component.root
}

/** The segments of `path` under `root`; null where it is `root` or lies outside it. */
function segmentsBelow(path: string, root: string): string[] | null {
  if (path === root) return null
  if (root === ".") return path === "." ? null : path.split("/")
  return path.startsWith(`${root}/`) ? path.slice(root.length + 1).split("/") : null
}
