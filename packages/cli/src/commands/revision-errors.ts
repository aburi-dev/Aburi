import { realpathSync } from "node:fs"
import { sep } from "node:path"

/** A revision `aburi diff` checked out in a worktree of its own, and how its incidents are labelled. */
export interface CheckedOutRevision {
  /** As the side's warnings name it: `base ref "main"`. */
  readonly label: string
  readonly ref: string
  /** The commit's abbreviated id, said after the label; `null` when the ref already spells it. */
  readonly commit: string | null
  readonly worktree: string
}

/**
 * What a scan of `revision` threw, said of that revision: its message under the side's label and
 * commit, and every path into the worktree, which is removed before the message is read, written as
 * `<ref>:<path>`, the spelling `git show` opens. Causes keep their own messages, with the same paths.
 * An error is rewritten where it stands, so it keeps its class and its fields.
 */
export function thrownByRevision(error: unknown, revision: CheckedOutRevision): unknown {
  const rewrite = revisionPaths(revision)
  const prefix = `${revision.label}${revision.commit === null ? "" : ` (${revision.commit})`}: `
  if (!(error instanceof Error)) return `${prefix}${rewrite(String(error))}`
  const message = `${prefix}${rewrite(error.message)}`
  if (!reworded(error, message)) return new Error(message, { cause: error })
  const seen = new Set<unknown>([error])
  for (let at = error; ; ) {
    const cause = at.cause
    if (typeof cause === "string") at.cause = rewrite(cause)
    if (!(cause instanceof Error) || seen.has(cause)) break
    seen.add(cause)
    reworded(cause, rewrite(cause.message))
    at = cause
  }
  return error
}

/** Whether `error` now says `message`: an error from a worker thread can hold either read-only. */
function reworded(error: Error, message: string): boolean {
  const { message: was, stack } = error
  if (!Reflect.set(error, "message", message)) return false
  // The stack opens with the message it was made with, which an uncaught error prints.
  if (stack !== undefined && was.length > 0)
    Reflect.set(
      error,
      "stack",
      stack.replace(was, () => message),
    )
  return true
}

// A directory's name runs on to the separator after it, spaces and brackets included. A file's name
// stops where prose resumes after a path: whitespace, a quote, a bracket, a list separator or `: `.
const DIRECTORY = String.raw`[\\/](?:[^\\/\r\n"'\`<>|:*?]*[^\\/\s"'\`<>|:*?])?(?=[\\/])`
const FILE = String.raw`[\\/][^\\/\s"'\`,;:()<>|]*`
const PATH_TAIL = `(?:${DIRECTORY})*(?:${FILE})?`
// Windows names some files behind the long-path prefix.
const LONG_PATH_PREFIX = String.raw`(?:\\\\\?\\)?`

function revisionPaths(revision: CheckedOutRevision): (text: string) => string {
  const spellings = new Set([revision.worktree, ...realpaths(revision.worktree)])
  if (sep === "\\") {
    for (const spelling of [...spellings]) spellings.add(spelling.replaceAll("\\", "/"))
  }
  // One spelling may be a prefix of another at the same start; the longer must win.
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

/** Each of Node's readings that succeeds: the native one also expands a Windows short name (`RUNNER~1`). */
function realpaths(path: string): string[] {
  const readings: string[] = []
  for (const read of [realpathSync, realpathSync.native]) {
    try {
      readings.push(read(path))
    } catch {
      // Either reading can fail where the other does not, the native one on some RAM disks.
    }
  }
  return readings
}

function escapedForPattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
