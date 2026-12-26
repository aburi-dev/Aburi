import {
  assertNonEmptySegments,
  type PluginInputOrigin,
  spelledArgument,
  UNSPELLED,
} from "@aburi/plugin-registry/plugin-input"
import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  ImportEdge,
  PackageReference,
} from "@aburi/types"
import { EFFECTS_NEST_DERIVED_BY_PREFIX, EFFECTS_NEST_PLUGIN_NAME } from "./constants"
import {
  hasNestCqrsImport,
  hasNestEmitterImport,
  isNestEmitMethod,
  isNestEmitterClass,
  isNestEventBusClass,
  isNestEventEmitterIdentifier,
  isNestPublishMethod,
  NEST_EMITTER_CLASS,
  NEST_EVENT_BUS_CLASS,
  NEST_EVENT_BUS_IDENTIFIER,
  namesNestEmitterClass,
  namesNestEventBusClass,
} from "./emitters"

interface EventChannel {
  readonly namesReceiver: (name: string) => boolean
  readonly className: string
  readonly namesClass: (imports: readonly ImportEdge[], type: string, filePath: string) => boolean
  readonly isClass: (reference: PackageReference) => boolean
  /** The event a call publishes, as the source spells it, or `null` where it does not. */
  readonly eventOf: (call: CallCandidate) => string | null
}

const EMITTER: EventChannel = {
  namesReceiver: isNestEventEmitterIdentifier,
  className: NEST_EMITTER_CLASS,
  namesClass: namesNestEmitterClass,
  isClass: isNestEmitterClass,
  eventOf: (call) => spelledArgument(call, 0),
}

const EVENT_BUS: EventChannel = {
  namesReceiver: (name) => name === NEST_EVENT_BUS_IDENTIFIER,
  className: NEST_EVENT_BUS_CLASS,
  namesClass: namesNestEventBusClass,
  isClass: isNestEventBusClass,
  // An event is an instance of its class, which its handlers name.
  eventOf: (call) => call.constructedArgs?.[0] ?? null,
}

export function classifyNestCall(
  call: CallCandidate,
  ctx: ClassifyContext,
): EffectClassification | null {
  const origin: PluginInputOrigin = { plugin: EFFECTS_NEST_PLUGIN_NAME, filePath: ctx.file.path }

  const { segments, last: method } = assertNonEmptySegments(call.target, origin)

  const { imports, path } = ctx.file
  // Read for every call, so a malformed edge fails the file whatever the call's method.
  const emitterImported = hasNestEmitterImport(imports, path)
  const channel = channelOf(method)
  // The two-segment minimum: a bare `emit()` or `publish()` has no receiver to read.
  const name = segments[segments.length - 2]
  if (channel === null || name === undefined) return null

  const imported = channel === EMITTER ? emitterImported : hasNestCqrsImport(imports, path)
  const receiver = imported ? importedReceiver(name, call.receiverType, channel, ctx) : null
  if (receiver === null && !inheritsFrom(channel, call)) return null
  return {
    effectId: "event.publish",
    confidence: "high",
    derivedBy: [
      EFFECTS_NEST_DERIVED_BY_PREFIX,
      `${receiver ?? channel.className}.${method}`,
      channel.eventOf(call) ?? UNSPELLED,
    ].join(":"),
  }
}

// The method picks the channel: `eventBus` names an EventEmitter2 for `emit` and an EventBus for
// `publish`.
function channelOf(method: string): EventChannel | null {
  if (isNestEmitMethod(method)) return EMITTER
  return isNestPublishMethod(method) ? EVENT_BUS : null
}

/** What places the receiver where the file imports the channel's library: its name, then its type. */
function importedReceiver(
  name: string,
  type: string | undefined,
  channel: EventChannel,
  { file }: ClassifyContext,
): string | null {
  if (channel.namesReceiver(name)) return name
  if (type === undefined || !channel.namesClass(file.imports, type, file.path)) return null
  return channel.className
}

// A workspace class that extends the channel's inherits the method called, wherever it is declared.
function inheritsFrom({ isClass }: EventChannel, { inheritedFrom }: CallCandidate): boolean {
  return inheritedFrom !== undefined && isClass(inheritedFrom)
}
