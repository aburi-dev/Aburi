import { type ArrayDelta, type LineRange, listedMembersIn, type SymbolChange } from "@aburi/types"
import { changesCalls } from "./delta"

/**
 * An owner's calls hold those its members are declared with: a class gains `Post` with every
 * `@Post()` method. Of a member the diff lists, they are left to its own entry.
 */
export function withOwnCalls(changes: readonly SymbolChange[]): SymbolChange[] {
  const membersOf = listedMembersIn(changes)
  return changes.map((change) => {
    if (change.status !== "changed" && change.status !== "moved+changed") return change
    const { before, after, delta } = change
    if (delta.calls === undefined || !changesCalls(delta)) return change
    const was = membersOf("base", before)
    const now = membersOf("head", after)
    if (was.length === 0 && now.length === 0) return change
    return { ...change, delta: { ...delta, calls: callsOutside(delta.calls, was, now) } }
  })
}

function callsOutside(
  { added, removed, modified, modifiedFrom }: ArrayDelta,
  was: readonly LineRange[],
  now: readonly LineRange[],
): ArrayDelta {
  const kept = modified.map((call) => isOutside(call, now))
  return {
    added: added.filter((call) => isOutside(call, now)),
    removed: removed.filter((call) => isOutside(call, was)),
    modified: modified.filter((_, index) => kept[index]),
    ...(modifiedFrom === undefined
      ? {}
      : { modifiedFrom: modifiedFrom.filter((_, index) => kept[index]) }),
  }
}

function isOutside(call: unknown, members: readonly LineRange[]): boolean {
  if (typeof call !== "object" || call === null || !("line" in call)) return true
  const { line } = call
  return (
    typeof line !== "number" ||
    !members.some(({ startLine, endLine }) => startLine <= line && line <= endLine)
  )
}
