import { argumentClauses } from "@aburi/plugin-registry/clauses"
import { libraryReceiverOf } from "@aburi/plugin-registry/library-calls"
import { assertNonEmptySegments, type PluginInputOrigin } from "@aburi/plugin-registry/plugin-input"
import type { CallCandidate, ClassifyContext, EffectClassification } from "@aburi/types"
import { STRIPE, stripeCallOf } from "./client"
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
  const clauses = clausesOf(call)
  return {
    effectId: "network.http",
    confidence: receiver.byName ? "medium" : "high",
    derivedBy: `${EFFECTS_STRIPE_DERIVED_BY_PREFIX}:${asked}`,
    ...(clauses.length === 0 ? {} : { clauses }),
  }
}

/**
 * The parameters and the request options a call spells, `amount` and `idempotencyKey`: what comes
 * before them is the id of an object, which the method decides the number of.
 */
function clausesOf(call: CallCandidate): string[] {
  return (call.outlineArgs ?? []).flatMap((outline, index) =>
    outline === null ? [] : argumentClauses(call, index),
  )
}
