import { argumentClauses } from "@aburi/plugin-registry/clauses"
import { libraryReceiverOf, receiverMaker } from "@aburi/plugin-registry/library-calls"
import {
  assertNonEmptySegments,
  headMayBeImported,
  type PluginInputOrigin,
  packagePathOf,
  spelledArgument,
  UNSPELLED,
} from "@aburi/plugin-registry/plugin-input"
import type {
  CallCandidate,
  ClassifyContext,
  Confidence,
  EffectClassification,
  ImportEdge,
} from "@aburi/types"
import { EFFECTS_SOCKETIO_DERIVED_BY_PREFIX, EFFECTS_SOCKETIO_PLUGIN_NAME } from "./constants"
import { opensSocket, SCOPES, SOCKETIO, socketCallOf } from "./sockets"

export function classifySocketioCall(
  call: CallCandidate,
  ctx: ClassifyContext,
): EffectClassification | null {
  // A server that is made waits to be connected to; so does a `Manager`, for its first socket.
  if (call.inNew) return null
  const origin: PluginInputOrigin = {
    plugin: EFFECTS_SOCKETIO_PLUGIN_NAME,
    filePath: ctx.file.path,
  }
  const { last: method } = assertNonEmptySegments(call.target, origin)
  const { imports } = ctx.file
  const exported = headMayBeImported(call) ? packagePathOf(imports, call.target, origin) : null
  if (exported !== null && opensSocket(exported.source, exported.path)) {
    const isAddressed = (call.outlineArgs?.[0] ?? null) === null
    return sent(call, "connect", "high", payloadClauses(call, isAddressed ? 1 : 0))
  }
  const receiver = libraryReceiverOf(call, imports, origin, SOCKETIO)
  if (receiver === null || receiver.role === null) return null
  const does = socketCallOf(receiver.role, method)
  if (does === null) return null
  const confidence = receiver.byName ? "medium" : "high"
  const scope = scopeOf(call, imports, origin)
  const payload = payloadClauses(call, does.namesEvent ? 1 : 0)
  return sent(does.namesEvent ? call : null, does.method, confidence, [...scope, ...payload])
}

function sent(
  about: CallCandidate | null,
  method: string,
  confidence: Confidence,
  clauses: readonly string[],
): EffectClassification {
  const subject = about === null ? "" : `:${spelledArgument(about, 0) ?? UNSPELLED}`
  return {
    effectId: "network.ws",
    confidence,
    derivedBy: `${EFFECTS_SOCKETIO_DERIVED_BY_PREFIX}:${method}${subject}`,
    ...(clauses.length === 0 ? {} : { clauses: [...clauses] }),
  }
}

/** Which of the server's sockets a message goes to: `to` for `io.to(room).emit("message")`. */
function scopeOf(
  call: CallCandidate,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): string[] {
  const chains = [call.target, receiverMaker(call, imports, origin)?.target ?? ""]
  return [
    ...new Set(chains.flatMap((chain) => chain.split(".")).filter((name) => SCOPES.has(name))),
  ]
}

/** The keys of what is sent, from the argument at `first` on. */
function payloadClauses(call: CallCandidate, first: number): string[] {
  const clauses: string[] = []
  for (let at = first; at < call.argumentCount; at++) clauses.push(...argumentClauses(call, at))
  return clauses
}
