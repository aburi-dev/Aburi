import {
  assertNonEmptySegments,
  type ImportedReceiver,
  importedReceiverOf,
  type NonEmptySegments,
  type PluginInputOrigin,
  packagePathOf,
  packagePathOfReference,
  spelledArgument,
} from "@aburi/plugin-registry/plugin-input"
import type { CallCandidate, ClassifyContext, EffectClassification, ImportEdge } from "@aburi/types"
import { type AxiosRole, axiosRoleOf } from "./clients"
import { EFFECTS_AXIOS_DERIVED_BY_PREFIX, EFFECTS_AXIOS_PLUGIN_NAME } from "./constants"
import { callShape, REQUEST_METHODS, type RequestShape } from "./methods"
import { describeRequest } from "./request"

export function classifyAxiosCall(
  call: CallCandidate,
  ctx: ClassifyContext,
): EffectClassification | null {
  const origin: PluginInputOrigin = { plugin: EFFECTS_AXIOS_PLUGIN_NAME, filePath: ctx.file.path }
  const { segments } = assertNonEmptySegments(call.target, origin)
  if (call.inNew) return null
  const shape = requestShapeOf(call, segments, ctx.file.imports, origin)
  if (shape === null) return null
  const { method, url } = describeRequest(shape, call)
  return {
    effectId: "network.http",
    confidence: call.argumentCount > shape.maxArguments ? "medium" : "high",
    derivedBy: `${EFFECTS_AXIOS_DERIVED_BY_PREFIX}:${method}:${url}`,
  }
}

function requestShapeOf(
  call: CallCandidate,
  segments: NonEmptySegments,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): RequestShape | null {
  const verb = segments.length > 1 ? segments[segments.length - 1] : undefined
  if (verb === undefined) {
    if (!importsName(call) || roleOf(imports, segments[0], origin) !== "client") return null
    return callShape(firstArgumentOf(call))
  }
  const shape = REQUEST_METHODS.get(verb)
  if (shape === undefined) return null
  return isInstance(call, segments, imports, origin) ? shape : null
}

function firstArgumentOf(call: CallCandidate): "url" | "config" | "unread" {
  if (spelledArgument(call, 0) !== null) return "url"
  return (call.objectArgs?.[0] ?? null) === null ? "unread" : "config"
}

// What the source says the receiver is decides alone: a type, then the call it is the result of,
// then, only where an import binds its leading name, what that import is.
function isInstance(
  call: CallCandidate,
  segments: NonEmptySegments,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): boolean {
  if (call.receiverType !== undefined) {
    return roleOf(imports, call.receiverType, origin) === "instance"
  }
  if (call.receiverCall !== undefined) {
    return roleOf(imports, call.receiverCall.target, origin) === "factory"
  }
  if (!importsName(call)) return false
  if (roleOf(imports, segments.slice(0, -1).join("."), origin) === "client") return true
  return madeByAxios(importedReceiverOf(imports, segments, origin))
}

// A name a scope inside the module declares, or one nothing declares, is no import's.
function importsName(call: Pick<CallCandidate, "localHead" | "unboundHead">): boolean {
  return call.localHead !== true && call.unboundHead !== true
}

function roleOf(
  imports: readonly ImportEdge[],
  written: string,
  origin: PluginInputOrigin,
): AxiosRole | null {
  const path = packagePathOf(imports, written, origin)
  return path === null ? null : axiosRoleOf(path)
}

function madeByAxios(imported: ImportedReceiver | null): boolean {
  if (imported === null || imported.members.length !== 1) return false
  const { call, type } = imported.value
  if (call !== undefined && axiosRoleOf(packagePathOfReference(call)) === "factory") return true
  return type !== undefined && axiosRoleOf(packagePathOfReference(type)) === "instance"
}
