import { requestClauses } from "@aburi/plugin-registry/clauses"
import {
  assertNonEmptySegments,
  capSpelling,
  headMayBeImported,
  type ImportedReceiver,
  importedReceiverOf,
  type NonEmptySegments,
  type PluginInputOrigin,
  packagePathOf,
  packagePathOfReference,
  spelledArgument,
} from "@aburi/plugin-registry/plugin-input"
import { instanceBase, type RequestOption } from "@aburi/plugin-registry/requests"
import type {
  CallArguments,
  CallCandidate,
  CallSiteRef,
  ClassifyContext,
  EffectClassification,
  ImportEdge,
} from "@aburi/types"
import { type AxiosRole, axiosRoleOf, SERVICE_INSTANCE_MEMBER } from "./clients"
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
  const reading = requestOf(call, segments, ctx.file.imports, origin)
  if (reading === null) return null
  const { shape, base } = reading
  const { method, url } = describeRequest(shape, call, base)
  return {
    effectId: "network.http",
    confidence: call.argumentCount > shape.maxArguments ? "medium" : "high",
    derivedBy: `${EFFECTS_AXIOS_DERIVED_BY_PREFIX}:${method}:${capSpelling(url)}`,
    request: { protocol: "http", method, url },
    clauses: requestClauses(call, shape.config),
  }
}

interface RequestReading {
  readonly shape: RequestShape
  readonly base: RequestOption
}

function requestOf(
  call: CallCandidate,
  segments: NonEmptySegments,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): RequestReading | null {
  const called = heldBy(calleeOf(call, segments), call, imports, origin)
  if (called?.holder === "instance") {
    return { shape: callShape(firstArgumentOf(call)), base: called.base }
  }
  const receiver = receiverOf(call, segments)
  const shape = REQUEST_METHODS.get(segments[segments.length - 1] ?? "")
  if (receiver === null || shape === undefined) return null
  const held = heldBy(receiver, call, imports, origin)
  return held === null ? null : { shape, base: held.base }
}

function firstArgumentOf(call: CallCandidate): "url" | "config" | "unread" {
  if (spelledArgument(call, 0) !== null) return "url"
  if ((call.objectArgs?.[0] ?? call.openObjectArgs?.[0] ?? null) !== null) return "config"
  // A config is the only argument `axios(config)` takes.
  return call.argumentCount > 1 ? "url" : "unread"
}

/** What the source says of a value a call goes through: of its callee, or of its receiver. */
interface WrittenValue {
  /** The value as the target spells it. */
  readonly path: NonEmptySegments
  /** The type a value on the path is declared with, and the members read off that value. */
  readonly declared: { readonly type: string; readonly members: readonly string[] } | null
  /** The call the value is the result of. */
  readonly givenBy: CallSiteRef | undefined
}

function calleeOf(call: CallCandidate, segments: NonEmptySegments): WrittenValue {
  const { calleeType: type, calleeCall: givenBy } = call
  if (type !== undefined) return { path: segments, declared: { type, members: [] }, givenBy }
  // The call that made what a field holds says it, not the class `this` is.
  const receiver = givenBy === undefined ? receiverOf(call, segments) : null
  const declared = receiver?.declared ?? null
  if (declared === null) return { path: segments, declared, givenBy }
  const members = [...declared.members, ...segments.slice(-1)]
  return { path: segments, declared: { type: declared.type, members }, givenBy }
}

function receiverOf(call: CallCandidate, segments: NonEmptySegments): WrittenValue | null {
  const [head, ...rest] = segments
  if (rest.length === 0) return null
  const path: NonEmptySegments = [head, ...rest.slice(0, -1)]
  const { receiverType, receiverRootType, receiverCall: givenBy } = call
  if (receiverType !== undefined) {
    return { path, declared: { type: receiverType, members: [] }, givenBy }
  }
  if (receiverRootType === undefined) return { path, declared: null, givenBy }
  // The root is a name, or a field of `this`.
  const members = path.slice(head === "this" ? 2 : 1)
  return { path, declared: { type: receiverRootType, members }, givenBy }
}

// A type the source declares decides alone. Otherwise the import that binds the leading name, which
// a `require` is too, or the call the value is the result of, places it.
function heldBy(
  { path, declared, givenBy }: WrittenValue,
  call: CallCandidate,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): HeldValue | null {
  if (declared !== null) {
    const holder = holderThrough(roleOf(imports, declared.type, origin), declared.members)
    return valueHeld(holder, UNSAID_BASE)
  }
  if (headMayBeImported(call)) {
    if (roleOf(imports, path.join("."), origin) === "client") return valueHeld("instance", "absent")
    const imported = importedReceiverOf(imports, path, origin)
    const held = valueHeld(holderImported(imported), baseOf(imported?.value.args))
    if (held !== null) return held
  }
  if (givenBy === undefined || roleOf(imports, givenBy.target, origin) !== "factory") return null
  return valueHeld("instance", baseOf(givenBy.args))
}

interface HeldValue {
  readonly holder: Holder
  /** The `baseURL` the instance was made with. */
  readonly base: RequestOption
}

function valueHeld(holder: Holder | null, base: RequestOption): HeldValue | null {
  return holder === null ? null : { holder, base }
}

function baseOf(args: CallArguments | undefined): RequestOption {
  return instanceBase(args, "baseURL")
}

// A type says a value is an instance, and nothing of what made it.
const UNSAID_BASE: RequestOption = { text: null }

/** What sends a request: an axios instance, or NestJS's service around one. */
type Holder = Extract<AxiosRole, "instance" | "service">

// What `members` read off a value of a type of `role`.
function holderThrough(role: AxiosRole | null, members: readonly string[]): Holder | null {
  if (role !== "instance" && role !== "service") return null
  if (members.length === 0) return role
  const [member, ...rest] = members
  const readsInstance =
    role === "service" && member === SERVICE_INSTANCE_MEMBER && rest.length === 0
  return readsInstance ? "instance" : null
}

function holderImported(imported: ImportedReceiver | null): Holder | null {
  if (imported === null) return null
  const { value, members } = imported
  if (value.type !== undefined) {
    return holderThrough(axiosRoleOf(packagePathOfReference(value.type)), members)
  }
  const made = axiosRoleOf(packagePathOfReference(value.call)) === "factory"
  return made && members.length === 0 ? "instance" : null
}

function roleOf(
  imports: readonly ImportEdge[],
  written: string,
  origin: PluginInputOrigin,
): AxiosRole | null {
  const path = packagePathOf(imports, written, origin)
  return path === null ? null : axiosRoleOf(path)
}
