import type { CallCandidate } from "@aburi/types"

const EVENT_FETCH = ["fetch"] as const
const HANDED_EVENT_FETCH = ["event", "fetch"] as const

// SvelteKit hands a route's functions an event, and a server hook an object holding one. `reroute`
// is handed the `fetch` itself.
const FETCH_READS_BY_EXT_KIND: ReadonlyMap<string, readonly (readonly string[])[]> = new Map([
  ["framework:sveltekit:page-load", [EVENT_FETCH]],
  ["framework:sveltekit:layout-load", [EVENT_FETCH]],
  ["framework:sveltekit:page-server-load", [EVENT_FETCH]],
  ["framework:sveltekit:layout-server-load", [EVENT_FETCH]],
  ["framework:sveltekit:endpoint", [EVENT_FETCH]],
  ["framework:sveltekit:action", [EVENT_FETCH]],
  ["framework:sveltekit:handle", [HANDED_EVENT_FETCH]],
  ["framework:sveltekit:handle-error", [HANDED_EVENT_FETCH]],
  ["framework:sveltekit:handle-fetch", [EVENT_FETCH, HANDED_EVENT_FETCH]],
  ["framework:sveltekit:reroute", [EVENT_FETCH]],
])

/** Whether a call is of the `fetch` SvelteKit passes the function it is written in. */
export function isSvelteKitFetch(
  { headParameter }: Pick<CallCandidate, "headParameter">,
  members: readonly string[],
  extKind: string | null,
): boolean {
  if (extKind === null || headParameter?.index !== 0) return false
  const { key } = headParameter
  const read = key === undefined ? members : [key, ...members]
  return (FETCH_READS_BY_EXT_KIND.get(extKind) ?? []).some(
    (path) => path.length === read.length && path.every((name, index) => name === read[index]),
  )
}
