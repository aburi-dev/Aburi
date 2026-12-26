import { argumentClauses } from "@aburi/plugin-registry/clauses"
import { libraryReceiverOf, receiverMaker } from "@aburi/plugin-registry/library-calls"
import {
  assertNonEmptySegments,
  type PluginInputOrigin,
  spelledArgument,
  UNSPELLED,
} from "@aburi/plugin-registry/plugin-input"
import type {
  CallCandidate,
  ClassifyContext,
  Confidence,
  EffectClassification,
  EffectDecline,
  ImportEdge,
} from "@aburi/types"
import {
  READS_BY_FUNCTION,
  RUNS_DATABASE_FUNCTION,
  SUPABASE,
  type SupabaseCall,
  type SupabaseRole,
  supabaseCallOf,
} from "./client"
import { selectedColumns } from "./columns"
import { EFFECTS_SUPABASE_DERIVED_BY_PREFIX, EFFECTS_SUPABASE_PLUGIN_NAME } from "./constants"

const UNREAD_FUNCTION: EffectDecline = {
  declined: `${EFFECTS_SUPABASE_DERIVED_BY_PREFIX}:${RUNS_DATABASE_FUNCTION}`,
}

export function classifySupabaseCall(
  call: CallCandidate,
  ctx: ClassifyContext,
): EffectClassification | EffectDecline | null {
  if (call.inNew) return null
  const origin: PluginInputOrigin = {
    plugin: EFFECTS_SUPABASE_PLUGIN_NAME,
    filePath: ctx.file.path,
  }
  const { last: method } = assertNonEmptySegments(call.target, origin)
  const { imports } = ctx.file
  const receiver = libraryReceiverOf(call, imports, origin, SUPABASE)
  if (receiver === null || receiver.role === null) return null
  const { role, byName } = receiver
  const confidence = byName ? "medium" : "high"
  if (role === "client" && method === RUNS_DATABASE_FUNCTION) {
    if (call.outlineArgs?.[2]?.members.get !== true) return UNREAD_FUNCTION
    return classified(READS_BY_FUNCTION, `:${spelledFirst(call)}`, call, confidence)
  }
  const does = supabaseCallOf(role, method)
  if (does === null) return null
  return classified(does, subjectOf(role, call, imports, origin), call, confidence)
}

function classified(
  does: SupabaseCall,
  subject: string,
  call: CallCandidate,
  confidence: Confidence,
): EffectClassification {
  const clauses = clausesOf(does, call)
  return {
    effectId: does.effectId,
    confidence,
    derivedBy: `${EFFECTS_SUPABASE_DERIVED_BY_PREFIX}:${does.evidence}${subject}`,
    ...(clauses.length === 0 ? {} : { clauses }),
  }
}

const spelledFirst = (call: Pick<CallCandidate, "literalArgs" | "templateArgs">): string =>
  spelledArgument(call, 0) ?? UNSPELLED

const OPENS: Readonly<Partial<Record<SupabaseRole, RegExp>>> = {
  table: /\.from$/,
  files: /\.from$/,
  channel: /\.channel$/,
}

/** The table, the bucket, the channel or the function a call is about, where the source spells it. */
function subjectOf(
  role: SupabaseRole,
  call: CallCandidate,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): string {
  if (role === "functions" || role === "storage") return `:${spelledFirst(call)}`
  const opens = OPENS[role]
  if (opens === undefined) return ""
  let maker = receiverMaker(call, imports, origin)
  // `channel("room").on("broadcast", f).subscribe()` is about what `channel` opened.
  while (maker?.receiverCall !== undefined && !opens.test(maker.target)) maker = maker.receiverCall
  if (maker?.args === undefined || !opens.test(maker.target)) return `:${UNSPELLED}`
  return `:${spelledFirst(maker.args)}`
}

/** The methods chained on a query that say which rows and columns it is about. */
const QUERY_CLAUSES: ReadonlySet<string> = new Set([
  "containedBy",
  "contains",
  "eq",
  "filter",
  "gt",
  "gte",
  "ilike",
  "ilikeAllOf",
  "ilikeAnyOf",
  "in",
  "is",
  "isDistinct",
  "like",
  "likeAllOf",
  "likeAnyOf",
  "limit",
  "lt",
  "lte",
  "match",
  "maxAffected",
  "maybeSingle",
  "neq",
  "not",
  "notIn",
  "or",
  "order",
  "overlaps",
  "range",
  "rangeAdjacent",
  "rangeGt",
  "rangeGte",
  "rangeLt",
  "rangeLte",
  "regexIMatch",
  "regexMatch",
  "select",
  "single",
  "textSearch",
])

function clausesOf({ asks }: SupabaseCall, call: CallCandidate): string[] {
  const asked = asks.flatMap((ask, index) => {
    if (ask === null) return []
    if (ask === "columns") return columnsOf(call).map((column) => `select.${column}`)
    return argumentClauses(call, index).map((clause) => `${ask}.${clause}`)
  })
  return [...asked, ...(call.chainedCalls ?? []).filter((member) => QUERY_CLAUSES.has(member))]
}

function columnsOf(call: CallCandidate): string[] {
  const text = call.argumentCount === 0 ? "*" : (call.literalArgs[0] ?? null)
  const held = call.heldTextArgs?.[0]
  return selectedColumns(text ?? (held?.length === 1 ? (held[0] ?? null) : null))
}
