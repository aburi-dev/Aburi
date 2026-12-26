import type { CallArguments } from "@aburi/types"
import {
  type FetchFunction,
  GLOBAL_OBJECT_NAMES,
  NUXT_FETCH_COMPOSABLES,
  NUXT_MODULES,
  NUXT_REQUEST_FETCH,
  OFETCH_FACTORY,
  OFETCH_MEMBERS,
} from "./clients"
import { type MadeClient, madeClientOf, type SourceCall } from "./made-client"

/** A request function, and what the instance it sends through was made with. */
export interface FetchReading {
  readonly sends: FetchFunction
  readonly defaults?: CallArguments
}

const GLOBAL_OFETCH = "$fetch"

/** The names Nuxt's build imports for a file, and the `$fetch` Nitro gives its server and Nuxt its app. */
export function globalOfetchCall({ call, segments, ctx }: SourceCall): FetchReading | null {
  if (call.unboundHead !== true || !recordsNitro(ctx.frameworks)) return null
  const [head, ...members] = GLOBAL_OBJECT_NAMES.has(segments[0]) ? segments.slice(1) : segments
  if (head === GLOBAL_OFETCH) return throughOfetch(members)
  const composable = head !== undefined && members.length === 0 && NUXT_FETCH_COMPOSABLES.has(head)
  return composable && ctx.frameworks?.includes("nuxt") === true ? { sends: "useFetch" } : null
}

function recordsNitro(frameworks: readonly string[] | undefined): boolean {
  return frameworks?.includes("nuxt") === true || frameworks?.includes("nitro") === true
}

const NITRO_EXT_KIND_PREFIX = "framework:nitro:"

/** The `$fetch` and the `fetch` of the event Nitro hands a handler, which send its headers on. */
export function nitroEventFetch({ call, segments, ctx }: SourceCall): FetchReading | null {
  if (ctx.owner.extKind?.startsWith(NITRO_EXT_KIND_PREFIX) !== true) return null
  const { headParameter } = call
  if (headParameter?.index !== 0) return null
  const [, ...members] = segments
  const [read, ...rest] =
    headParameter.key === undefined ? members : [headParameter.key, ...members]
  if (read === GLOBAL_OFETCH) return throughOfetch(rest)
  return read === "fetch" && rest.length === 0 ? { sends: "fetch" } : null
}

/** A call through an instance `ofetch.create(…)` makes, or through what `useRequestFetch()` gives back. */
export function ofetchInstanceCall(source: SourceCall): FetchReading | null {
  const made = madeClientOf(source)
  if (made === null) return null
  const nuxt = recordsNitro(source.ctx.frameworks)
  if (givesRequestFetch(made, nuxt)) return throughOfetch(made.members)
  if (!makesOfetch(made, nuxt)) return null
  const reading = throughOfetch(made.members)
  if (reading?.sends !== "ofetch" || made.args === undefined) return reading
  return { ...reading, defaults: made.args }
}

function givesRequestFetch({ maker, written }: MadeClient, nuxt: boolean): boolean {
  if (maker === null) return nuxt && written === NUXT_REQUEST_FETCH
  return NUXT_MODULES.has(maker.source) && maker.path.join(".") === NUXT_REQUEST_FETCH
}

function makesOfetch({ maker, written }: MadeClient, nuxt: boolean): boolean {
  if (maker === null) return nuxt && written === `${GLOBAL_OFETCH}.${OFETCH_FACTORY}`
  const [exported = "", member, ...rest] = maker.path
  return (
    maker.source === "ofetch" &&
    (exported === "ofetch" || exported === GLOBAL_OFETCH) &&
    member === OFETCH_FACTORY &&
    rest.length === 0
  )
}

/** What `members` of an `ofetch` function send, the function itself with none. */
export function throughOfetch(members: readonly string[]): FetchReading | null {
  const [member, ...rest] = members
  if (member === undefined) return { sends: "ofetch" }
  const sends = rest.length === 0 ? OFETCH_MEMBERS.get(member) : undefined
  return sends === undefined ? null : { sends }
}
