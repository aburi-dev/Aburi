import {
  assertNonEmptySegments,
  capSpelling,
  importedReceiverOf,
  type NonEmptySegments,
  type PluginInputOrigin,
  spelledArgument,
  UNSPELLED,
} from "@aburi/plugin-registry/plugin-input"
import type {
  CallCandidate,
  ClassifyContext,
  Confidence,
  EffectClassification,
  EffectDecline,
  EffectId,
  FileSummary,
} from "@aburi/types"
import { EFFECTS_NODE_DERIVED_BY_PREFIX, EFFECTS_NODE_PLUGIN_NAME } from "./constants"
import { platformNameOf, platformNameWritten, platformReferenceOf } from "./names"
import { methodEffectOf, operationOf, WEB_SOCKETS } from "./operations"
import { requestSentBy } from "./request"

type Answer = EffectClassification | EffectDecline | null

export function classifyNodeCall(call: CallCandidate, ctx: ClassifyContext): Answer {
  const origin: PluginInputOrigin = { plugin: EFFECTS_NODE_PLUGIN_NAME, filePath: ctx.file.path }
  const { segments } = assertNonEmptySegments(call.target, origin)
  const name = calledName(call, ctx.file, origin)
  if (name !== null) return call.inNew ? construction(name, call) : functionCall(name, call)
  if (call.inNew) return null
  return (
    promisifiedCall(call, segments, ctx.file, origin) ??
    methodCall(call, segments, ctx.file, origin)
  )
}

function calledName(
  call: CallCandidate,
  file: FileSummary,
  origin: PluginInputOrigin,
): string | null {
  if (call.localHead === true) return null
  return platformNameOf(file, call.target, call.unboundHead === true ? "global" : "import", origin)
}

function construction(name: string, call: CallCandidate): Answer {
  if (name === "Date") return call.argumentCount === 0 ? classified("time.now", name) : null
  return WEB_SOCKETS.has(name) ? classified("network.ws", name, spelledOf(call, 0)) : null
}

function functionCall(name: string, call: CallCandidate, confidence: Confidence = "high"): Answer {
  const request = requestSentBy(name, call)
  if (request !== null) {
    const sent = `${request.method}:${capSpelling(request.url)}`
    return {
      ...classified("network.http", name, sent),
      request: { protocol: "http", ...request },
    }
  }
  // Called without `new`, it gives the current time whatever it is handed.
  if (name === "Date") return classified("time.now", name)
  if (OPENS_FILE.test(name)) return fileOpened(name, call, confidence)
  if (LISTENS_TO_PROCESS.test(name)) return processListener(name, call)
  const operation = operationOf(name)
  if (operation === null) return null
  const { effectId, names } = operation
  const acted = names === undefined ? undefined : spelledOf(call, names)
  return { ...classified(effectId, name, acted), confidence }
}

const OPENS_FILE = /^fs\.open(?:Sync)?$/

const READ_FLAGS = /^(?:r|rs|sr|undefined)$/
const WRITE_FLAGS = /[aw+]/

function fileOpened(name: string, call: CallCandidate, confidence: Confidence): Answer {
  const flags = call.argumentCount < 2 ? "r" : (call.literalArgs[1] ?? "")
  const effectId = READ_FLAGS.test(flags) ? "fs.read" : WRITE_FLAGS.test(flags) ? "fs.write" : null
  if (effectId === null) return declined("open-flags")
  return { ...classified(effectId, name, spelledOf(call, 0)), confidence }
}

const LISTENS_TO_PROCESS = /^process\.(?:on|once|addListener|prependListener|prependOnceListener)$/

const SIGNAL = /^SIG[A-Z\d]+$/

function processListener(name: string, call: CallCandidate): Answer {
  const event = spelledOf(call, 0) ?? UNSPELLED
  if (SIGNAL.test(event)) return classified("process.signal", name, event)
  return event.includes(UNSPELLED) ? declined("process-event") : null
}

const PROMISIFY = "util.promisify"

/** `execAsync("ls")` beside `const execAsync = promisify(exec)`, in the file or a module it imports. */
function promisifiedCall(
  call: CallCandidate,
  segments: NonEmptySegments,
  file: FileSummary,
  origin: PluginInputOrigin,
): Answer {
  const maker = call.calleeCall
  if (maker !== undefined) {
    if (platformNameOf(file, maker.target, "import", origin) !== PROMISIFY) return null
    const written = maker.args?.pathArgs?.[0] ?? null
    const name = written === null ? null : platformNameWritten(file, written, origin)
    return name === null ? null : functionCall(name, call)
  }
  const imported =
    call.localHead === true ? null : importedReceiverOf(file.imports, segments, origin)
  if (imported === null || imported.members.length > 0) return null
  const { call: made, args } = imported.value
  if (made === undefined || platformReferenceOf(made) !== PROMISIFY) return null
  // The name is the other module's, whose imports nothing says here.
  const written = args?.pathArgs?.[0]?.split(".").at(-1)
  const name = PROMISIFIED_MODULES.map((module) => `${module}.${written}`).find(
    (each) => operationOf(each) !== null,
  )
  return name === undefined ? null : functionCall(name, call, "medium")
}

const PROMISIFIED_MODULES: readonly string[] = ["child_process", "fs"]

/** A method of a child process, a socket or a file handle, whose maker or type the source says. */
function methodCall(
  call: CallCandidate,
  segments: NonEmptySegments,
  file: FileSummary,
  origin: PluginInputOrigin,
): Answer {
  const method = segments.length > 1 ? segments.at(-1) : undefined
  if (method === undefined) return null
  const maker = makerOfReceiver(call, segments, file, origin)
  const effectId = maker === null ? null : methodEffectOf(maker, method)
  return effectId === null ? null : classified(effectId, `${maker}.${method}`)
}

function makerOfReceiver(
  call: CallCandidate,
  segments: NonEmptySegments,
  file: FileSummary,
  origin: PluginInputOrigin,
): string | null {
  const { receiverType, receiverCall } = call
  if (receiverType !== undefined) return platformNameWritten(file, receiverType, origin)
  if (receiverCall !== undefined) {
    return platformNameOf(file, receiverCall.target, "import", origin)
  }
  const imported =
    call.localHead === true ? null : importedReceiverOf(file.imports, segments, origin)
  if (imported === null || imported.members.length !== 1) return null
  const made = imported.value.type ?? imported.value.call
  return made === undefined ? null : platformReferenceOf(made)
}

/** An argument as evidence spells it, `undefined` where the call leaves it out. */
function spelledOf(call: CallCandidate, index: number): string | undefined {
  if (index >= call.argumentCount) return undefined
  return spelledArgument(call, index) ?? UNSPELLED
}

function classified(effectId: EffectId, name: string, acted?: string): EffectClassification {
  const detail = acted === undefined ? "" : `:${acted}`
  return {
    effectId,
    confidence: "high",
    derivedBy: `${EFFECTS_NODE_DERIVED_BY_PREFIX}:${name}${detail}`,
  }
}

function declined(reason: string): EffectDecline {
  return { declined: `${EFFECTS_NODE_DERIVED_BY_PREFIX}:${reason}` }
}
