import { argumentClauses } from "@aburi/plugin-registry/clauses"
import { libraryReceiverOf } from "@aburi/plugin-registry/library-calls"
import { assertNonEmptySegments, type PluginInputOrigin } from "@aburi/plugin-registry/plugin-input"
import type { CallCandidate, ClassifyContext, EffectClassification } from "@aburi/types"
import { parametersAt, STRIPE, stripeCallOf } from "./client"
import { EFFECTS_STRIPE_DERIVED_BY_PREFIX, EFFECTS_STRIPE_PLUGIN_NAME } from "./constants"

export function classifyStripeCall(
  call: CallCandidate,
  ctx: ClassifyContext,
): EffectClassification | null {
  if (call.inNew) return null
  const origin: PluginInputOrigin = { plugin: EFFECTS_STRIPE_PLUGIN_NAME, filePath: ctx.file.path }
  const { last: method } = assertNonEmptySegments(call.target, origin)
  const receiver = libraryReceiverOf(call, ctx.file.imports, origin, STRIPE)
  if (receiver === null || receiver.role === null) return null
  const asked = stripeCallOf(receiver.role, method, receiver.byName)
  if (asked === null) return null
  const clauses = clausesOf(call, method)
  return {
    effectId: "network.http",
    confidence: receiver.byName ? "medium" : "high",
    derivedBy: `${EFFECTS_STRIPE_DERIVED_BY_PREFIX}:${asked}`,
    ...(clauses.length === 0 ? {} : { clauses }),
  }
}

/** The keys of the parameters and of the request's options, `amount` and `idempotencyKey`. */
function clausesOf(call: CallCandidate, method: string): string[] {
  const isSpelled = (call.outlineArgs?.[0] ?? null) !== null
  const clauses: string[] = []
  for (let at = isSpelled ? 0 : parametersAt(method); at < call.argumentCount; at++) {
    clauses.push(...argumentClauses(call, at))
  }
  return clauses
}
