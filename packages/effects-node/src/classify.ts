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
  CallArguments,
  CallCandidate,
  ClassifyContext,
  Confidence,
  EffectClassification,
  EffectDecline,
  EffectId,
  FileSummary,
} from "@aburi/types"
import { EFFECTS_NODE_DERIVED_BY_PREFIX, EFFECTS_NODE_PLUGIN_NAME } from "./constants"
import {
  platformNameOf,
  platformNameRequired,
  platformNameWritten,
  platformReferenceOf,
} from "./names"
import { FILE_HANDLE, methodEffectOf, operationOf, WEB_SOCKETS } from "./operations"
import { requestSentBy } from "./request"

type Answer = EffectClassification | EffectDecline | null

export function classifyNodeCall(call: CallCandidate, ctx: ClassifyContext): Answer {
  const origin: PluginInputOrigin = { plugin: EFFECTS_NODE_PLUGIN_NAME, filePath: ctx.file.path }
  const { segments } = assertNonEmptySegments(call.target, origin)
  const name = calledName(call, segments, ctx.file, origin)
  if (name !== null) return call.inNew ? construction(name, call) : functionCall(name, call)
  if (call.inNew) return null
  return (
    givenFunctionCall(call, segments, ctx.file, origin) ??
    methodCall(call, segments, ctx.file, origin)
  )
}

function calledName(
  call: CallCandidate,
  segments: NonEmptySegments,
  file: FileSummary,
  origin: PluginInputOrigin,
): string | null {
  const required = platformNameRequired(call.receiverCall, segments.slice(1))
  if (required !== null) return required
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
  if (effectId === "process.spawn" && isHandedOptions(call)) return null
  const acted = names === undefined ? undefined : spelledOf(call, names)
  return { ...classified(effectId, name, acted), confidence }
}

/** execa's functions and zx's `$` handed options alone give one with those bound, and run nothing. */
function isHandedOptions(call: CallArguments): boolean {
  return (call.objectArgs?.[0] ?? call.openObjectArgs?.[0] ?? null) !== null
}

const OPENS_FILE = /^fs\.open(?:Sync)?$/

const DEFAULT_FLAGS = "r"
const READ_FLAGS = /^(?:r|rs|sr|undefined)$/
const WRITE_FLAGS = /[aw+]/

function fileOpened(name: string, call: CallCandidate, confidence: Confidence): Answer {
  const flags = call.argumentCount < 2 ? DEFAULT_FLAGS : (call.literalArgs[1] ?? "")
  const opened = spelledOf(call, 0)
  if (READ_FLAGS.test(flags)) return { ...classified("fs.read", name, opened), confidence }
  if (!WRITE_FLAGS.test(flags)) return declined("open-flags")
  return { ...classified("fs.write", name, opened), confidence, clauses: [`flags.${flags}`] }
}

// Each gives the process back, so a listener is often added to what the one before it gave.
const LISTENS_TO_PROCESS =
  /^process(?:\.(?:on|once|addListener|prependListener|prependOnceListener))+$/

const SIGNAL = /^SIG[A-Z\d]+$/

function processListener(name: string, call: CallCandidate): Answer {
  const event = spelledOf(call, 0) ?? UNSPELLED
  const listened = `process.${name.split(".").at(-1)}`
  if (SIGNAL.test(event)) return classified("process.signal", listened, event)
  return event.includes(UNSPELLED) ? declined("process-event") : null
}

const PROMISIFY = "util.promisify"

/**
 * A call of a function another call gave back, in the file or a module it imports:
 * `execAsync("ls")` beside `const execAsync = promisify(exec)`, and `` quiet`ls` `` beside
 * `const quiet = $({ quiet: true })`.
 */
function givenFunctionCall(
  call: CallCandidate,
  segments: NonEmptySegments,
  file: FileSummary,
  origin: PluginInputOrigin,
): Answer {
  const { calleeCall } = call
  if (calleeCall !== undefined) {
    const { receiverCall: madeOn, target } = calleeCall
    const maker =
      platformNameRequired(madeOn, target.split(".").slice(1)) ??
      platformNameOf(file, target, "import", origin)
    if (maker !== PROMISIFY) return boundFunctionCall(maker, calleeCall.args, call)
    const written = calleeCall.args?.pathArgs?.[0] ?? null
    const name =
      written === null ? requiredName(calleeCall.args) : platformNameWritten(file, written, origin)
    return name === null ? null : functionCall(name, call)
  }
  const imported =
    call.localHead === true ? null : importedReceiverOf(file.imports, segments, origin)
  if (imported === null || imported.members.length > 0) return null
  const { call: made, args } = imported.value
  const maker = made === undefined ? null : platformReferenceOf(made)
  if (maker !== PROMISIFY) return boundFunctionCall(maker, args, call)
  const required = requiredName(args)
  if (required !== null) return functionCall(required, call)
  // The name is the other module's, whose imports nothing says here.
  const written = args?.pathArgs?.[0]?.split(".").at(-1)
  const name = PROMISIFIED_MODULES.map((module) => `${module}.${written}`).find(
    (each) => operationOf(each) !== null,
  )
  return name === undefined ? null : functionCall(name, call, "medium")
}

const PROMISIFIED_MODULES: readonly string[] = ["child_process", "fs"]

function requiredName(args: CallArguments | undefined): string | null {
  const required = args?.requiredArgs?.[0] ?? null
  return required === null ? null : platformReferenceOf(required)
}

function boundFunctionCall(
  maker: string | null,
  bound: CallArguments | undefined,
  call: CallCandidate,
): Answer {
  if (maker === null || bound === undefined || !isHandedOptions(bound)) return null
  return operationOf(maker)?.effectId === "process.spawn" ? functionCall(maker, call) : null
}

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
  const { receiverType, receiverCall, receiverAwaitedCall } = call
  if (receiverType !== undefined) return platformNameWritten(file, receiverType, origin)
  if (receiverCall !== undefined) {
    return platformNameOf(file, receiverCall.target, "import", origin)
  }
  if (receiverAwaitedCall !== undefined) {
    const awaited = platformNameOf(file, receiverAwaitedCall.target, "import", origin)
    return awaited === "fs.open" ? FILE_HANDLE : null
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
