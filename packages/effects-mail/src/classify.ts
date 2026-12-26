import { argumentClauses } from "@aburi/plugin-registry/clauses"
import { libraryReceiverOf } from "@aburi/plugin-registry/library-calls"
import { assertNonEmptySegments, type PluginInputOrigin } from "@aburi/plugin-registry/plugin-input"
import type { CallCandidate, ClassifyContext, EffectClassification } from "@aburi/types"
import { EFFECTS_MAIL_DERIVED_BY_PREFIX, EFFECTS_MAIL_PLUGIN_NAME } from "./constants"
import { MAIL, senderOf } from "./senders"

export function classifyMailCall(
  call: CallCandidate,
  ctx: ClassifyContext,
): EffectClassification | null {
  if (call.inNew) return null
  const origin: PluginInputOrigin = { plugin: EFFECTS_MAIL_PLUGIN_NAME, filePath: ctx.file.path }
  const { last: method } = assertNonEmptySegments(call.target, origin)
  const receiver = libraryReceiverOf(call, ctx.file.imports, origin, MAIL)
  if (receiver === null || receiver.role === null) return null
  const sender = senderOf(receiver.role, method)
  if (sender === null) return null
  const options = sender.options === null ? [] : argumentClauses(call, sender.options)
  const clauses = [
    ...argumentClauses(call, sender.message),
    ...options.map((option) => `options.${option}`),
  ]
  return {
    effectId: "email.send",
    confidence: receiver.byName ? "medium" : "high",
    derivedBy: `${EFFECTS_MAIL_DERIVED_BY_PREFIX}:${receiver.role}.${method}`,
    ...(clauses.length === 0 ? {} : { clauses }),
  }
}
