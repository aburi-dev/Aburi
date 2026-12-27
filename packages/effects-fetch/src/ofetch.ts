import type { PackagePath } from "@aburi/plugin-registry/plugin-input"
import type { CallArguments } from "@aburi/types"
import {
  type FetchFunction,
  GLOBAL_OBJECT_NAMES,
  NUXT_FETCH_COMPOSABLES,
  NUXT_MODULES,
  NUXT_REQUEST_FETCH,
  OFETCH_FACTORY,
  OFETCH_MEMBERS,
  OFETCH_MODULE,
  OFETCH_TYPE,
  OFETCH_TYPE_MODULES,
} from "./clients"
import { type MadeClient, madeClientOf, type SourceCall, typedClientOf } from "./made-client"

/** An instance of `ofetch`, by what it was made with where the source says. */
export interface OfetchInstance {
  readonly options: CallArguments | undefined
}

/** A request function, and the instance it sends through where it is one's. */
export interface FetchReading {
  readonly sends: FetchFunction
  readonly instance?: OfetchInstance
}

export const GLOBAL_OFETCH = "$fetch"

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

/**
 * A call through an instance `ofetch.create(…)` makes, or one declared as `ofetch`'s `$Fetch`, or
 * through what `useRequestFetch()` gives back.
 */
export function ofetchInstanceCall(source: SourceCall): FetchReading | null {
  const typed = typedClientOf(source)
  if (typed !== null && isOfetchType(typed.type)) return throughInstance(typed.members, undefined)
  const made = madeClientOf(source)
  if (made === null) return null
  const nuxt = recordsNitro(source.ctx.frameworks)
  if (givesRequestFetch(made, nuxt)) return throughOfetch(made.members)
  return makesOfetch(made, nuxt) ? throughInstance(made.members, made.args) : null
}

function isOfetchType({ source, path }: PackagePath): boolean {
  return OFETCH_TYPE_MODULES.has(source) && path.join(".") === OFETCH_TYPE
}

function throughInstance(
  members: readonly string[],
  options: CallArguments | undefined,
): FetchReading | null {
  const reading = throughOfetch(members)
  return reading?.sends === "ofetch" ? { ...reading, instance: { options } } : reading
}

function givesRequestFetch({ maker, written }: MadeClient, nuxt: boolean): boolean {
  if (maker === null) return nuxt && written === NUXT_REQUEST_FETCH
  return NUXT_MODULES.has(maker.source) && maker.path.join(".") === NUXT_REQUEST_FETCH
}

function makesOfetch({ maker, written }: MadeClient, nuxt: boolean): boolean {
  if (maker === null) return nuxt && written === `${GLOBAL_OFETCH}.${OFETCH_FACTORY}`
  const [exported = "", member, ...rest] = maker.path
  if (member !== OFETCH_FACTORY || rest.length > 0) return false
  if (NUXT_MODULES.has(maker.source)) return exported === GLOBAL_OFETCH
  return maker.source === OFETCH_MODULE && (exported === "ofetch" || exported === GLOBAL_OFETCH)
}

/** What `members` of an `ofetch` function send, the function itself with none. */
export function throughOfetch(members: readonly string[]): FetchReading | null {
  const [member, ...rest] = members
  if (member === undefined) return { sends: "ofetch" }
  const sends = rest.length === 0 ? OFETCH_MEMBERS.get(member) : undefined
  return sends === undefined ? null : { sends }
}
