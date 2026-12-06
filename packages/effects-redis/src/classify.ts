import {
  assertNonEmptySegments,
  type ImportGate,
  importedReceiverOf,
  importGate,
  type NonEmptySegments,
  type PackagePath,
  type PluginInputOrigin,
  packagePathOf,
  packagePathOfReference,
  spelledArgument,
  UNSPELLED,
} from "@aburi/plugin-registry/plugin-input"
import type {
  CallCandidate,
  ClassifyContext,
  Confidence,
  EffectClassification,
  EffectDecline,
  ImportEdge,
  ImportedValue,
  PackageReference,
} from "@aburi/types"
import { declaredRedisRole, isRedisModule, type RedisRole, redisExportOf } from "./clients"
import {
  commandNamed,
  type DataCommand,
  type KeyArguments,
  methodCommand,
  normalizedName,
  type PubSubCommand,
  type RedisCommand,
} from "./commands"
import {
  EFFECTS_REDIS_DERIVED_BY_PREFIX,
  EFFECTS_REDIS_PLUGIN_NAME,
  REDIS_READ,
  REDIS_WRITE,
} from "./constants"
import { memberRole, opensPipeline, redisClientName } from "./receivers"

const UNNAMED_COMMAND: EffectDecline = { declined: `${EFFECTS_REDIS_DERIVED_BY_PREFIX}:command` }

const SCRIPT: EffectDecline = { declined: `${EFFECTS_REDIS_DERIVED_BY_PREFIX}:script` }

/** ioredis's methods that send the command their first argument names. */
const COMMAND_SENDERS: ReadonlySet<string> = new Set(["call", "callBuffer"])

/** node-redis's method that sends a command and its arguments in one array. */
const SEND_COMMAND = "sendCommand"

/**
 * How a receiver was placed. One a type, a call or an imported value places is Redis's on that
 * alone; one a name, or a pipeline method, places is only where the file reaches Redis, and only
 * `medium`.
 */
interface Placement {
  readonly role: RedisRole
  readonly byName: NamedPlacement | null
}

interface NamedPlacement {
  /** The name the receiver's chain starts from, whose import gates the file. */
  readonly head: string
  /** The gates under which the name places it. */
  readonly gates: ReadonlySet<ImportGate>
}

const IMPORTED: ReadonlySet<ImportGate> = new Set<ImportGate>(["direct", "bound"])

// A name that says `redis` places a receiver in a file that only reaches Redis through a module
// it imports, such as `this.redisService.redis` beside a `RedisService` that holds the client.
const REACHED: ReadonlySet<ImportGate> = new Set<ImportGate>(["direct", "bound", "reached"])

const named = (head: string, name: "redis" | "client" | null): NamedPlacement => ({
  head,
  gates: name === "redis" ? REACHED : IMPORTED,
})

export function classifyRedisCall(
  call: CallCandidate,
  ctx: ClassifyContext,
): EffectClassification | EffectDecline | null {
  const origin: PluginInputOrigin = { plugin: EFFECTS_REDIS_PLUGIN_NAME, filePath: ctx.file.path }
  const { segments, last: method } = assertNonEmptySegments(call.target, origin)
  if (call.inNew || segments.length < 2) return null
  const imports = ctx.file.imports
  const placement = placementOf(call, segments, imports, origin)
  if (placement === null) return null
  const { byName } = placement
  if (
    byName !== null &&
    !byName.gates.has(importGate(imports, byName.head, origin, isRedisModule))
  ) {
    return null
  }
  const sent = sentCommand(call, method)
  // A decline says the call is Redis's, which a receiver placed by its name alone does not.
  if (sent === null || "declined" in sent) return byName === null ? sent : null
  const confidence: Confidence =
    byName !== null || call.dynamicReceiver === true ? "medium" : "high"
  const { command, consumed } = sent
  if (command.kind === "pubsub") {
    return {
      effectId: command.effectId,
      confidence,
      derivedBy: derivedBy(command.name, channelOf(command, call, consumed)),
    }
  }
  return {
    effectId: command.access === "read" ? REDIS_READ : REDIS_WRITE,
    confidence,
    derivedBy: derivedBy(command.name, keyOf(command.keys, call, consumed)),
  }
}

function derivedBy(command: string, name: string): string {
  return `${EFFECTS_REDIS_DERIVED_BY_PREFIX}:${command}:${name}`
}

/** What a call sends: a command that reads or writes, or Pub/Sub, after the arguments that name it. */
interface SentCommand {
  readonly command: DataCommand | PubSubCommand
  /** The arguments that name the command or its subcommand, before the command's own. */
  readonly consumed: number
}

function sentCommand(call: CallCandidate, method: string): SentCommand | EffectDecline | null {
  if (method === SEND_COMMAND) return UNNAMED_COMMAND
  if (COMMAND_SENDERS.has(method)) {
    const name = call.literalArgs[0] ?? null
    if (name === null) return UNNAMED_COMMAND
    const command = commandNamed(name)
    return command === null ? null : sentBy(command, call, 1)
  }
  const named = methodCommand(method)
  if (named === null) return null
  if (named.subcommand !== undefined) return { command: named.subcommand, consumed: 0 }
  return sentBy(named.command, call, 0)
}

function sentBy(
  command: RedisCommand,
  call: CallCandidate,
  consumed: number,
): SentCommand | EffectDecline | null {
  switch (command.kind) {
    case "script":
      return SCRIPT
    case "container": {
      const name = call.literalArgs[consumed] ?? null
      if (name === null) return UNNAMED_COMMAND
      const subcommand = command.subcommands.get(normalizedName(name))
      return subcommand === undefined ? null : { command: subcommand, consumed: consumed + 1 }
    }
    default:
      return { command, consumed }
  }
}

function keyOf(keys: KeyArguments, call: CallCandidate, consumed: number): string {
  const passed = call.argumentCount - consumed
  const one =
    keys === "first" ||
    (keys === "each" && passed === 1) ||
    ((keys === "pairs" || keys === "allButLast") && passed <= 2)
  return one ? (spelledArgument(call, consumed) ?? UNSPELLED) : UNSPELLED
}

// node-redis passes a listener after the one channel it subscribes, ioredis every channel alike.
function channelOf(command: PubSubCommand, call: CallCandidate, consumed: number): string {
  if (command.variadic && spelledArgument(call, consumed + 1) !== null) return UNSPELLED
  return spelledArgument(call, consumed) ?? UNSPELLED
}

// What the source says the receiver is decides alone: the type a package declares it with, the call
// it is the result of, or what an imported name holds. Its name, its type's where the workspace
// declares the type, or a pipeline method called on it, places it only where nothing else does.
function placementOf(
  call: CallCandidate,
  segments: NonEmptySegments,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): Placement | null {
  if (call.receiverType !== undefined && call.receiverType.length > 0) {
    return typedPlacement(call.receiverType, call.inheritedFrom, imports, origin)
  }
  if (call.receiverCall !== undefined) {
    const chain = assertNonEmptySegments(call.receiverCall.target, origin).segments
    const path = packagePathOf(imports, call.receiverCall.target, origin)
    if (path !== null && isRedisModule(path.source)) return placed(madeRole(path))
    const imported = importedReceiverOf(imports, chain, origin)
    const held = imported === null ? undefined : heldRole(imported.value, imported.members)
    return held === undefined ? namedPlacement(chain, true) : placed(held)
  }
  const receiver: NonEmptySegments = [segments[0], ...segments.slice(1, -1)]
  if (call.importedReceiver === true) {
    const imported = importedReceiverOf(imports, segments, origin)
    const held =
      imported === null ? undefined : heldRole(imported.value, imported.members.slice(0, -1))
    if (held !== undefined) return placed(held)
  }
  return namedPlacement(receiver, false)
}

// A type no package declares is placed only by its name, as a receiver is: an alias the workspace
// declares, `type RedisClient = ReturnType<typeof createClient>`, says no more.
function typedPlacement(
  receiverType: string,
  inheritedFrom: PackageReference | undefined,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): Placement | null {
  const declared = packagePathOf(imports, receiverType, origin)
  const role =
    (declared === null ? null : declaredRedisRole(declared)) ??
    (inheritedFrom === undefined ? null : declaredRedisRole(packagePathOfReference(inheritedFrom)))
  if (role !== null) return placed(role)
  if (inheritedFrom !== undefined || (declared !== null && isRedisModule(declared.source))) {
    return null
  }
  const [head, ...rest] = assertNonEmptySegments(receiverType, origin).segments
  const name = redisClientName(rest.at(-1) ?? head)
  if (name === null) return null
  // Another package's type is that package's, whatever it is called.
  if (declared !== null && importGate(imports, head, origin, isRedisModule) !== "bound") return null
  return { role: "client", byName: named(head, name) }
}

function placed(role: RedisRole | null): Placement | null {
  return role === null ? null : { role, byName: null }
}

/** What a call of a name a client package exports gives back: a client a class or a factory makes. */
function madeRole(path: PackagePath): RedisRole | null {
  const name = redisExportOf(path)
  if (name === null || name.exported.made === "type") return null
  return memberRole(name.exported.role, name.members)
}

/**
 * What an imported name holds, read off the type or the call its declaration names, then through
 * the members a chain calls off it. `undefined` where the declaration names neither, so that
 * nothing the source says places it.
 */
function heldRole(value: ImportedValue, members: readonly string[]): RedisRole | null | undefined {
  if (value.type === undefined && value.call === undefined) return undefined
  const held =
    roleOfReference(value.type, declaredRedisRole) ?? roleOfReference(value.call, madeRole)
  return held === null ? null : memberRole(held, members)
}

function roleOfReference(
  reference: PackageReference | undefined,
  role: (path: PackagePath) => RedisRole | null,
): RedisRole | null {
  if (reference === undefined) return null
  const path = packagePathOfReference(reference)
  return isRedisModule(path.source) ? role(path) : null
}

/**
 * A receiver placed by its chain: the longest run of client and pipeline methods it ends with,
 * read from a client. One that opens a pipeline is one; any other is a client where the name it
 * is called on says so (`client.duplicate()`, `this.redis`). A chain that ends in a call must end
 * in such a method: a function of the workspace says nothing of what it gives back.
 */
function namedPlacement(chain: NonEmptySegments, endsInCall: boolean): Placement | null {
  const last = endsInCall ? chain.length - 1 : chain.length
  for (let start = 1; start <= last; start++) {
    const methods = chain.slice(start)
    const role = memberRole("client", methods)
    if (role === null) continue
    const receiver = chain[start - 1]
    const name = receiver === undefined ? null : redisClientName(receiver)
    if (name === null && !methods.some(opensPipeline)) return null
    return { role, byName: named(chain[0], name) }
  }
  return null
}
