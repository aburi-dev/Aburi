import { isAbsolute, join, relative, sep } from "node:path"
import type { WorkspacePaths } from "./paths"

/**
 * The files under `.git` that move what a ref names: a checkout rewrites `HEAD`, a commit or a
 * fetch a ref under `refs/`, and `git pack-refs` moves refs into `packed-refs`.
 */
function movesARef(withinGitDirectory: readonly string[]): boolean {
  const [first] = withinGitDirectory
  if (first === "HEAD" || first === "packed-refs") return withinGitDirectory.length === 1
  return first === "refs"
}

function isInside(directory: string, path: string): boolean {
  const within = relative(directory, path)
  return within !== ".." && !within.startsWith(`..${sep}`) && !isAbsolute(within)
}

/**
 * Whether a change to the file `uri` names can change what the server answers: a file the scan
 * reads, or a ref, which may name the revision the working tree is compared with. `unwatched` are the directories,
 * absolute, that the scans themselves write.
 */
export function changesTheAnswers(
  paths: WorkspacePaths,
  unwatched: readonly string[],
  uri: string,
): boolean {
  const within = paths.relativePathOf(uri)
  if (within === null) return false
  if (unwatched.some((directory) => isInside(directory, join(paths.root, within)))) return false
  const segments = within.split(sep)
  if (segments[0] === ".git") return movesARef(segments.slice(1))
  return !segments.includes(".git") && !segments.includes("node_modules")
}
