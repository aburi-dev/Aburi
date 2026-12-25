import type { FileComponent, FilePackage, RelativePath } from "@aburi/types"

/**
 * The directory of the package a file belongs to: that of the `package.json` its frameworks are
 * taken from, since one that only sets the module format starts no project of its own.
 */
export function packageDirectory(nearestPackage: FilePackage): RelativePath {
  const { root, frameworks, frameworksFrom } = nearestPackage
  return frameworks.length === 0 ? root : (frameworksFrom ?? root)
}

/**
 * The directory a framework reads its file conventions from, workspace-relative: the file's
 * package's where it lies at or below the root of the file's Component, or no Component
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
  const directory = packageDirectory(nearestPackage)
  if (component === null) return directory
  const below = segmentsBelow(component.root, directory)
  if (below === null) return directory
  const [first = ""] = below
  return conventions.includes(first) ? directory : component.root
}

/** The segments of `path` under `root`; null where it is `root` or lies outside it. */
function segmentsBelow(path: string, root: string): string[] | null {
  if (path === root) return null
  if (root === ".") return path === "." ? null : path.split("/")
  return path.startsWith(`${root}/`) ? path.slice(root.length + 1).split("/") : null
}
