import {
  assertNonEmptySegments,
  importedReceiverOf,
  type NonEmptySegments,
  type PluginInputOrigin,
  packagePathOf,
  packagePathOfReference,
  typedReceiverConfidence,
} from "@aburi/plugin-registry/plugin-input"
import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  ImportEdge,
  PackageReference,
} from "@aburi/types"
import { type BullmqRole, bullmqRoleOf } from "./classes"
import { EFFECTS_BULLMQ_DERIVED_BY_PREFIX, EFFECTS_BULLMQ_PLUGIN_NAME } from "./constants"
import {
  hasProcessor,
  METHODS,
  type QueueEffect,
  type QueueEffectId,
  WORKER_CONSTRUCTOR,
} from "./methods"

const ACTION: Readonly<Record<QueueEffectId, string>> = {
  "queue.publish": "publish",
  "queue.consume": "consume",
}

const SUPER = "super"

export function classifyBullmqCall(
  call: CallCandidate,
  ctx: ClassifyContext,
): EffectClassification | null {
  const origin: PluginInputOrigin = { plugin: EFFECTS_BULLMQ_PLUGIN_NAME, filePath: ctx.file.path }
  const { segments, last: method } = assertNonEmptySegments(call.target, origin)
  const effect = effectOf(call, segments, method, ctx.file.imports, origin)
  if (effect === null) return null
  return {
    effectId: effect.effectId,
    confidence: typedReceiverConfidence(call, effect.maxArguments),
    derivedBy: [
      EFFECTS_BULLMQ_DERIVED_BY_PREFIX,
      ACTION[effect.effectId],
      ...effect.names(call),
    ].join(":"),
  }
}

function effectOf(
  call: CallCandidate,
  segments: NonEmptySegments,
  method: string,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): QueueEffect | null {
  if (call.inNew) {
    if (!importsName(call) || roleOf(imports, call.target, origin) !== "worker") return null
    return hasProcessor(call) ? WORKER_CONSTRUCTOR : null
  }
  if (segments.length === 1) {
    if (method !== SUPER || call.receiverType === undefined) return null
    if (roleOf(imports, call.receiverType, origin) !== "worker") return null
    return hasProcessor(call) ? WORKER_CONSTRUCTOR : null
  }
  const role = receiverRoleOf(call, segments, imports, origin)
  return role === null ? null : (METHODS[role].get(method) ?? null)
}

// What the source says the receiver is decides alone: the type it is declared with, or the class
// a workspace class of that type inherits the member from, and then what an imported name holds.
// BullMQ exports no function that gives back a queue or a worker, so a receiver a call gives back
// is a workspace function's, whose declared return type the call does not carry.
function receiverRoleOf(
  call: CallCandidate,
  segments: NonEmptySegments,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): BullmqRole | null {
  if (call.receiverType !== undefined && call.receiverType.length > 0) {
    return roleOf(imports, call.receiverType, origin) ?? roleOfReference(call.inheritedFrom)
  }
  if (call.receiverCall !== undefined || call.importedReceiver !== true) return null
  const imported = importedReceiverOf(imports, segments, origin)
  if (imported === null || imported.members.length !== 1) return null
  return roleOfReference(imported.value.type)
}

// A name a scope inside the module declares, or one nothing declares, is no import's.
function importsName(call: Pick<CallCandidate, "localHead" | "unboundHead">): boolean {
  return call.localHead !== true && call.unboundHead !== true
}

function roleOf(
  imports: readonly ImportEdge[],
  written: string,
  origin: PluginInputOrigin,
): BullmqRole | null {
  const path = packagePathOf(imports, written, origin)
  return path === null ? null : bullmqRoleOf(path)
}

function roleOfReference(reference: PackageReference | undefined): BullmqRole | null {
  return reference === undefined ? null : bullmqRoleOf(packagePathOfReference(reference))
}
