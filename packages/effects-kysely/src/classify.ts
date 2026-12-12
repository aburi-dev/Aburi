import {
  assertNonEmptySegments,
  exportedNamesOf,
  headMayBeImported,
  type ImportGate,
  importedReceiverOf,
  importGate,
  type NonEmptySegments,
  type PluginInputOrigin,
  packagePathOf,
  receiverConfidence,
  receiverTypeFromMatchingModule,
  spelledArgument,
  typedReceiverConfidence,
  UNSPELLED,
} from "@aburi/plugin-registry/plugin-input"
import type {
  CallCandidate,
  ClassifyContext,
  Confidence,
  EffectClassification,
  EffectDecline,
  ImportEdge,
} from "@aburi/types"
import { EFFECTS_KYSELY_DERIVED_BY_PREFIX, EFFECTS_KYSELY_PLUGIN_NAME } from "./constants"
import { isKyselyModule } from "./imports"
import {
  KYSELY_FRAGMENT_BUILDERS,
  KYSELY_METHODS,
  KYSELY_PASS_THROUGH_METHODS,
  KYSELY_RAW_RUNNERS,
  KYSELY_RAW_STATEMENTS,
  KYSELY_RUN,
  KYSELY_SCHEMA_MEMBER,
  type KyselyMethod,
  type KyselyReceiver,
} from "./methods"
import { madeByKysely, namerFor } from "./receivers"
import { statementEffectOf } from "./statements"

type Answer = EffectClassification | EffectDecline | null

const RAW_SQL_DECLINE: EffectDecline = { declined: `${EFFECTS_KYSELY_DERIVED_BY_PREFIX}:raw-sql` }

const DERIVED_BY_KIND: Readonly<Record<KyselyMethod["effectId"], string>> = {
  "db.read": "read",
  "db.write": "write",
  "db.transaction": "tx",
  "db.migration": "migration",
}

/** Kysely reads `"person as p"` as the table `person` under the alias `p`. */
const ALIAS = " as "

export function classifyKyselyCall(call: CallCandidate, ctx: ClassifyContext): Answer {
  const origin: PluginInputOrigin = { plugin: EFFECTS_KYSELY_PLUGIN_NAME, filePath: ctx.file.path }
  const { segments, last } = assertNonEmptySegments(call.target, origin)
  if (call.inNew) return null
  const imports = ctx.file.imports

  const raw = rawStatementAnswer(call, segments, imports, origin)
  if (raw !== undefined) return raw

  const method = KYSELY_METHODS.get(last)
  if (method === undefined) return null
  if (call.argumentCount < method.minArguments) return null
  // `db.transaction(cb)` is Drizzle's, Knex's or TypeORM's: Kysely's takes nothing.
  if (method.takesNoArguments && call.argumentCount > 0) return null

  const receiver = segments.slice(0, -1)
  const client = clientOf(receiver, method.receiver)
  if (client === null) return null
  const gate = importGate(imports, segments[0], origin, isKyselyModule)
  if (gate === null) return null
  const placement = placementOf(call, receiver, client, method.receiver, gate, imports, origin)
  if (placement === null) return null

  // `db.with(…).selectFrom(…)` is read off the call that hands the client on, which is no less the
  // client's than `db.selectFrom` is.
  const handedOn =
    client.length < receiver.length && call.receiverCall?.target === receiver.join(".")
  const tiered = handedOn ? { ...call, dynamicReceiver: false } : call
  const confidence: Confidence =
    placement === "declared"
      ? typedReceiverConfidence(tiered, method.maxArguments)
      : receiverConfidence(client.at(-1), tiered, method.maxArguments, namerFor(method.receiver))
  return {
    effectId: method.effectId,
    confidence,
    derivedBy: derivedByOf(method.effectId, method.namesObject ? objectNamed(call) : UNSPELLED),
  }
}

/**
 * The segments up to the client a statement is built on: past the calls that only hand the client
 * on (`db.with(…).selectFrom`), and past `schema` for a schema change. `null` where no client
 * stands in front of the method.
 */
function clientOf(receiver: readonly string[], on: KyselyReceiver): NonEmptySegments | null {
  let path = withoutPassThrough(receiver)
  if (on === "schema") {
    if (path.length < 2 || path.at(-1) !== KYSELY_SCHEMA_MEMBER) return null
    path = withoutPassThrough(path.slice(0, -1))
  }
  const [head, ...rest] = path
  return head === undefined ? null : [head, ...rest]
}

function withoutPassThrough(path: readonly string[]): readonly string[] {
  let end = path.length
  while (end > 1 && KYSELY_PASS_THROUGH_METHODS.has(path[end - 1] ?? "")) end -= 1
  return path.slice(0, end)
}

/**
 * `declared`: a type Kysely exports declares the receiver, or another module makes it with one;
 * `named`: its name says what it is; `gated`: only the file's own import of Kysely places it.
 */
type Placement = "declared" | "named" | "gated"

function placementOf(
  call: CallCandidate,
  receiver: readonly string[],
  client: NonEmptySegments,
  on: KyselyReceiver,
  gate: Exclude<ImportGate, null>,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): Placement | null {
  // `receiverType` declares the call's own receiver, which for `db.schema.createTable` is not `db`.
  const ownReceiver = client.length === receiver.length
  if (
    ownReceiver &&
    receiverTypeFromMatchingModule(imports, call.receiverType, origin, isKyselyModule)
  ) {
    return "declared"
  }
  if (headMayBeImported(call) && madeByKysely(importedReceiverOf(imports, client, origin), on)) {
    return "declared"
  }
  if (namerFor(on)(client.at(-1) ?? client[0])) return "named"
  // A module the file imports from using Kysely is a weaker sign than the file's own import, so
  // there the client must be one its type, its value or its name places.
  return gate === "direct" ? "gated" : null
}

/**
 * The tag's statement where the source runs or compiles it in place (`` sql`…`.execute(db) ``), a
 * `CompiledQuery.raw(text)` wherever it is, and a decline for a statement the tag builds that is
 * run off the `const` holding it. `undefined` for any other call.
 */
function rawStatementAnswer(
  call: CallCandidate,
  segments: NonEmptySegments,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): Answer | undefined {
  const built = headMayBeImported(call) ? kyselyExportCalled(imports, call.target, origin) : null
  const maxArguments = built === null ? undefined : KYSELY_RAW_STATEMENTS.get(built)
  if (built !== null && maxArguments !== undefined) {
    const whole =
      !KYSELY_FRAGMENT_BUILDERS.has(built) ||
      call.chainedCalls?.some((member) => KYSELY_RAW_RUNNERS.has(member)) === true
    return whole ? statementAnswer(call, maxArguments) : null
  }
  const held = call.receiverCall?.target
  const receiver = segments.slice(0, -1).join(".")
  if (segments.at(-1) !== KYSELY_RUN || held === undefined || held === receiver) return undefined
  const holder = kyselyExportCalled(imports, held, origin)
  return holder !== null && KYSELY_FRAGMENT_BUILDERS.has(holder) ? RAW_SQL_DECLINE : undefined
}

/** The name Kysely exports that a written name reaches (`sql.raw`), or `null` for another's. */
function kyselyExportCalled(
  imports: readonly ImportEdge[],
  written: string,
  origin: PluginInputOrigin,
): string | null {
  const path = packagePathOf(imports, written, origin)
  return path !== null && isKyselyModule(path.source) ? exportedNamesOf(path.path).join(".") : null
}

/** Read off the statement's text: its first argument, a string or a template's pieces. */
function statementAnswer(call: CallCandidate, maxArguments: number): Answer {
  const literal = call.literalArgs[0] ?? null
  const pieces = call.templateArgs?.[0] ?? (literal === null ? null : [literal])
  const effect = pieces === null ? null : statementEffectOf(pieces)
  if (effect === null) return RAW_SQL_DECLINE
  if (effect === "none") return null
  return {
    effectId: effect,
    confidence: call.argumentCount > maxArguments ? "medium" : "high",
    derivedBy: derivedByOf(effect, UNSPELLED),
  }
}

function derivedByOf(effectId: KyselyMethod["effectId"], object: string): string {
  const kind = `${EFFECTS_KYSELY_DERIVED_BY_PREFIX}:${DERIVED_BY_KIND[effectId]}`
  return effectId === "db.transaction" ? kind : `${kind}:${object}`
}

function objectNamed(call: CallCandidate): string {
  const name = spelledArgument(call, 0)?.split(ALIAS)[0]?.trim() ?? ""
  return name === "" ? UNSPELLED : name
}
