import {
  assertNonEmptySegments,
  capSpelling,
  importBindingOf,
} from "@aburi/plugin-registry/plugin-input"
import type { CallCandidate, ClassifyContext, EffectClassification } from "@aburi/types"
import {
  FETCH_CLIENT_EXPORTS,
  type FetchFunction,
  GLOBAL_OBJECT_NAMES,
  NUXT_FETCH_COMPOSABLES,
  NUXT_MODULES,
} from "./clients"
import { EFFECTS_FETCH_DERIVED_BY_PREFIX, EFFECTS_FETCH_PLUGIN_NAME } from "./constants"
import { readGotOrKyCall } from "./got-and-ky"
import { readHonoClientCall } from "./hono-client"
import type { SourceCall } from "./made-client"
import {
  type FetchReading,
  GLOBAL_OFETCH,
  globalOfetchCall,
  nitroEventFetch,
  ofetchInstanceCall,
  throughOfetch,
} from "./ofetch"
import { readOazapftsCall, readOpenapiFetchCall } from "./openapi-clients"
import type { ReadRequest } from "./read-request"
import { describeRequest } from "./request"
import { readConfiguredCall } from "./request-functions"
import { isSvelteKitFetch } from "./sveltekit"

const NAMESPACE = "*"
const DEFAULT_EXPORT = "default"

/** What the config names is read as it says; no two of the others read one call. */
const READERS: readonly ((source: SourceCall) => ReadRequest | null)[] = [
  readConfiguredCall,
  readFetchCall,
  readHonoClientCall,
  readOpenapiFetchCall,
  readOazapftsCall,
  readGotOrKyCall,
]

export function classifyFetchCall(
  call: CallCandidate,
  ctx: ClassifyContext,
): EffectClassification | null {
  const origin = { plugin: EFFECTS_FETCH_PLUGIN_NAME, filePath: ctx.file.path }
  const { segments } = assertNonEmptySegments(call.target, origin)
  if (call.inNew) return null
  const source: SourceCall = { call, segments, ctx, origin }
  const readers = call.workspaceMethod === true ? [readConfiguredCall] : READERS
  for (const read of readers) {
    const request = read(source)
    if (request !== null) return classificationOf(request)
  }
  return null
}

function classificationOf(request: ReadRequest): EffectClassification {
  const { method, url, clauses, confidence, webSocket } = request
  return {
    effectId: webSocket === true ? "network.ws" : "network.http",
    confidence,
    derivedBy: `${EFFECTS_FETCH_DERIVED_BY_PREFIX}:${method}:${capSpelling(url)}`,
    request: { protocol: "http", method, url },
    clauses,
  }
}

function readFetchCall(source: SourceCall): ReadRequest | null {
  const reading = fetchReadingOf(source)
  if (reading === null) return null
  const described = describeRequest(reading.sends, source.call, reading.instance)
  return { ...described, confidence: "high" }
}

function fetchReadingOf(source: SourceCall): FetchReading | null {
  const { call, segments, ctx } = source
  const [head, ...members] = segments
  if (call.unboundHead === true) {
    if (isGlobalFetch(head, members)) return { sends: "fetch" }
    return globalOfetchCall(source) ?? ofetchInstanceCall(source)
  }
  if (isSvelteKitFetch(call, members, ctx.owner.extKind)) return { sends: "fetch" }
  const read = nitroEventFetch(source) ?? ofetchInstanceCall(source)
  if (read !== null) return read
  // A scope inside the module that declares the name hides the import.
  return call.localHead === true ? null : importedFetch(source)
}

function importedFetch({ segments, ctx, origin }: SourceCall): FetchReading | null {
  const [head, ...members] = segments
  const bound = importBindingOf(ctx.file.imports, head, origin)
  if (bound === null) return null
  // A name a workspace barrel passes on is read as the package exports it.
  const { origins, originNames } = bound.edge
  const module = origins?.get(bound.imported) ?? bound.edge.source
  const imported = originNames?.get(bound.imported) ?? bound.imported
  if (NUXT_MODULES.has(module)) {
    if (imported === GLOBAL_OFETCH) return throughOfetch(members)
    const composable = members.length === 0 && NUXT_FETCH_COMPOSABLES.has(imported)
    return composable ? { sends: "useFetch" } : null
  }
  const exports = FETCH_CLIENT_EXPORTS.get(module)
  if (exports === undefined) return null
  const exported = exportCalled(imported, members)
  if (exported !== null) return sentBy(exports.get(exported))
  const [first = "", ...rest] = imported === NAMESPACE ? members : [imported, ...members]
  return exports.get(first) === "ofetch" ? throughOfetch(rest) : null
}

function sentBy(sends: FetchFunction | undefined): FetchReading | null {
  return sends === undefined ? null : { sends }
}

/**
 * The export a call reaches from the name it imports. A CommonJS module's `module.exports` is both
 * what `require` binds whole and what a default import binds, so calling a namespace calls the
 * default export, and a default export's member is the module's export of that name.
 */
function exportCalled(imported: string, members: readonly string[]): string | null {
  const path = imported === NAMESPACE ? members : [imported, ...members]
  const [first = DEFAULT_EXPORT, second, ...rest] = path
  if (rest.length > 0) return null
  if (second === undefined) return first
  return first === DEFAULT_EXPORT ? second : null
}

function isGlobalFetch(head: string, members: readonly string[]): boolean {
  if (members.length === 0) return head === "fetch"
  return members.length === 1 && members[0] === "fetch" && GLOBAL_OBJECT_NAMES.has(head)
}
