import { argumentClauses } from "@aburi/plugin-registry/clauses"
import { libraryReceiverOf } from "@aburi/plugin-registry/library-calls"
import { assertNonEmptySegments, type PluginInputOrigin } from "@aburi/plugin-registry/plugin-input"
import type { CallCandidate, ClassifyContext, EffectClassification } from "@aburi/types"
import { BROKERS, type BrokerCall, brokerCallOf } from "./brokers"
import { EFFECTS_MESSAGING_DERIVED_BY_PREFIX, EFFECTS_MESSAGING_PLUGIN_NAME } from "./constants"

const ACTION: Readonly<Record<BrokerCall["effectId"], string>> = {
  "queue.consume": "consume",
  "queue.publish": "publish",
}

export function classifyMessagingCall(
  call: CallCandidate,
  ctx: ClassifyContext,
): EffectClassification | null {
  if (call.inNew) return null
  const origin: PluginInputOrigin = {
    plugin: EFFECTS_MESSAGING_PLUGIN_NAME,
    filePath: ctx.file.path,
  }
  const { last: method } = assertNonEmptySegments(call.target, origin)
  const receiver = libraryReceiverOf(call, ctx.file.imports, origin, BROKERS)
  if (receiver === null || receiver.role === null) return null
  const does = brokerCallOf(receiver.role, method)
  if (does === null) return null
  const clauses = argumentClauses(call, does.options).filter((clause) => clause !== "topic")
  return {
    effectId: does.effectId,
    confidence: receiver.byName ? "medium" : "high",
    derivedBy: [
      EFFECTS_MESSAGING_DERIVED_BY_PREFIX,
      ACTION[does.effectId],
      ...does.address(call),
    ].join(":"),
    ...(clauses.length === 0 ? {} : { clauses }),
  }
}
