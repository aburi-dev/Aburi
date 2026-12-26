import type { IRRef } from "@aburi/types"

const SHORT_COMMIT_LENGTH = 7

/** What a diff's side is called: its ref, or the ref a merge base was taken with and its commit. */
export function diffSideName(
  { ref, mergeBaseOf }: IRRef,
  writeRef: (ref: string) => string = (written) => written,
): string {
  if (mergeBaseOf === undefined) return writeRef(ref)
  return `merge base of ${writeRef(mergeBaseOf)} (${ref.slice(0, SHORT_COMMIT_LENGTH)})`
}
