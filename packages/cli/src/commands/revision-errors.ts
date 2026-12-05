import { realpathSync } from "node:fs"
import { sep } from "node:path"
import { describedForThread, rebuiltFromThread, type ThreadThrown } from "../thread-errors"

/** A revision `aburi diff` checked out in a worktree of its own, and how its incidents are labelled. */
export interface CheckedOutRevision {
  /** As the side's warnings name it: `base ref "main"`. */
  readonly label: string
  readonly ref: string
  /** The commit's abbreviated id, as `git rev-parse --short` prints it. */
  readonly shortCommit: string
  readonly worktree: string
}

/**
 * What a scan of `revision` threw, said of that revision: its message under the side's label and
 * commit, and every path into the worktree, which is removed before the message is read, written as
 * `<ref>:<path>`, the spelling `git show` opens. Causes keep their own messages, with the same paths.
 */
export function thrownByRevision(error: unknown, revision: CheckedOutRevision): unknown {
  const rewrite = revisionPaths(revision)
  const thrown = rewritten(describedForThread(error), rewrite)
  return rebuiltFromThread(prefixed(thrown, `${revision.label}${commitBeside(revision)}: `))
}

function commitBeside({ ref, shortCommit }: CheckedOutRevision): string {
  // A ref that spells the commit's own id would only say it twice.
  if (shortCommit.length === 0 || ref.startsWith(shortCommit) || shortCommit.startsWith(ref)) {
    return ""
  }
  return ` (${shortCommit})`
}

function rewritten(thrown: ThreadThrown, rewrite: (text: string) => string): ThreadThrown {
  switch (thrown.kind) {
    case "value":
      return { kind: "value", text: rewrite(thrown.text) }
    case "cli":
    case "error":
      return {
        ...thrown,
        message: rewrite(thrown.message),
        cause: thrown.cause === undefined ? undefined : rewritten(thrown.cause, rewrite),
      }
  }
}

function prefixed(thrown: ThreadThrown, prefix: string): ThreadThrown {
  return thrown.kind === "value"
    ? { kind: "value", text: `${prefix}${thrown.text}` }
    : { ...thrown, message: `${prefix}${thrown.message}` }
}

// Stops where prose resumes after a path: a quote, a bracket, a list separator or `: <reason>`.
const PATH_TAIL = String.raw`(?:[\\/][^\s"'\`,;:()<>|]*)?`
// Windows names some files behind the long-path prefix.
const LONG_PATH_PREFIX = String.raw`(?:\\\\\?\\)?`

function revisionPaths(revision: CheckedOutRevision): (text: string) => string {
  const spellings = new Set([revision.worktree, ...realpaths(revision.worktree)])
  if (sep === "\\") {
    for (const spelling of [...spellings]) spellings.add(spelling.replaceAll("\\", "/"))
  }
  // The longest first: `/private/var/…` holds `/var/…`, which would leave `/private` behind.
  const roots = [...spellings].sort((a, b) => b.length - a.length).map(escapedForPattern)
  const pattern = new RegExp(
    `${LONG_PATH_PREFIX}(?:${roots.join("|")})(${PATH_TAIL})`,
    // Windows paths compare without case.
    sep === "\\" ? "gi" : "g",
  )
  return (text) =>
    text.replace(
      pattern,
      (_, tail: string) => `${revision.ref}:${tail.replace(/^[\\/]/, "").replaceAll("\\", "/")}`,
    )
}

/** Both of Node's readings: the native one also expands a Windows short name (`RUNNER~1`). */
function realpaths(path: string): string[] {
  try {
    return [realpathSync(path), realpathSync.native(path)]
  } catch {
    return []
  }
}

function escapedForPattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
