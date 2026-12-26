import {
  assertNonEmptySegments,
  capSpelling,
  importBindingOf,
  type PluginInputOrigin,
} from "@aburi/plugin-registry/plugin-input"
import type { CallCandidate, ClassifyContext, EffectClassification } from "@aburi/types"
import { FETCH_CLIENT_EXPORTS, type FetchFunction, GLOBAL_OBJECT_NAMES } from "./clients"
import { EFFECTS_FETCH_DERIVED_BY_PREFIX, EFFECTS_FETCH_PLUGIN_NAME } from "./constants"
import { describeRequest } from "./request"
import { isSvelteKitFetch } from "./sveltekit"

const NAMESPACE = "*"
const DEFAULT_EXPORT = "default"

export function classifyFetchCall(
  call: CallCandidate,
  ctx: ClassifyContext,
): EffectClassification | null {
  const origin: PluginInputOrigin = { plugin: EFFECTS_FETCH_PLUGIN_NAME, filePath: ctx.file.path }
  const { segments } = assertNonEmptySegments(call.target, origin)
  if (call.inNew) return null
  const fetchFunction = fetchFunctionOf(call, segments, ctx, origin)
  if (fetchFunction === null) return null
  const { method, url, clauses } = describeRequest(fetchFunction, call)
  return {
    effectId: "network.http",
    confidence: "high",
    derivedBy: `${EFFECTS_FETCH_DERIVED_BY_PREFIX}:${method}:${capSpelling(url)}`,
    request: { protocol: "http", method, url },
    clauses,
  }
}

function fetchFunctionOf(
  call: Pick<CallCandidate, "unboundHead" | "localHead" | "headParameter">,
  [head, ...members]: readonly [string, ...string[]],
  { owner, file: { imports } }: Pick<ClassifyContext, "owner" | "file">,
  origin: PluginInputOrigin,
): FetchFunction | null {
  if (call.unboundHead === true) return isGlobalFetch(head, members) ? "fetch" : null
  if (isSvelteKitFetch(call, members, owner.extKind)) return "fetch"
  // A scope inside the module that declares the name hides the import.
  if (call.localHead === true) return null
  const bound = importBindingOf(imports, head, origin)
  if (bound === null) return null
  // A name a workspace barrel passes on is read as the package exports it.
  const { origins, originNames } = bound.edge
  const module = origins?.get(bound.imported) ?? bound.edge.source
  const imported = originNames?.get(bound.imported) ?? bound.imported
  const exported = exportCalled(imported, members)
  return exported === null ? null : (FETCH_CLIENT_EXPORTS.get(module)?.get(exported) ?? null)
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
