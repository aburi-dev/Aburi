import {
  assertNonEmptySegments,
  databaseDerivedBy,
  exportedNamesOf,
  fileImportGate,
  headMayBeImported,
  importedReceiverOf,
  importGate,
  type NonEmptySegments,
  type PluginInputOrigin,
  packagePathOf,
  receiverTypeFromMatchingModule,
  spelledArgument,
  typedReceiverConfidence,
  UNSPELLED,
} from "@aburi/plugin-registry/plugin-input"
import { readStatementArgument } from "@aburi/plugin-registry/statements"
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
  KYSELY_CLAUSES,
  KYSELY_FRAGMENT_BUILDERS,
  KYSELY_METHODS,
  KYSELY_PASS_THROUGH_METHODS,
  KYSELY_RAW_BUILDER,
  KYSELY_RAW_PASS_THROUGH,
  KYSELY_RAW_RUNNERS,
  KYSELY_RAW_STATEMENTS,
  KYSELY_SCHEMA_MEMBER,
  type KyselyMethod,
  type KyselyReceiver,
} from "./methods"
import { madeByKysely, namesInstance, packageOfType } from "./receivers"

type Answer = EffectClassification | EffectDecline | null

const RAW_SQL_DECLINE: EffectDecline = { declined: `${EFFECTS_KYSELY_DERIVED_BY_PREFIX}:raw-sql` }

const DERIVED_BY = databaseDerivedBy(EFFECTS_KYSELY_DERIVED_BY_PREFIX)

/** Kysely reads `"person as p"` as the table `person` under the alias `p`. */
const ALIAS = " as "

// Keywords, which no import binds.
const KEYWORD_HEADS: ReadonlySet<string> = new Set(["this", "super"])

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
  const transaction = method.effectId === "db.transaction"
  if (transaction && declaredByAnotherPackage(call, imports, origin)) return null

  const reading = readingOf(call, segments.slice(0, -1), method.receiver)
  if (reading === null) return null
  const placement = placementOf(call, reading, imports, origin)
  // Knex's, Sequelize's, TypeORM's and MongoDB's take nothing either, so the file's imports alone
  // do not make a transaction Kysely's.
  if (placement === null || (transaction && placement === "gated")) return null

  // `db.with(…).selectFrom(…)` is read off the call that hands the client on, which is no less the
  // client's than `db.selectFrom` is.
  const tiered = reading.handedOn ? { ...call, dynamicReceiver: false } : call
  const confidence: Confidence =
    placement === "gated" ? "medium" : typedReceiverConfidence(tiered, method.maxArguments)
  return {
    effectId: method.effectId,
    confidence,
    derivedBy: derivedByOf(method.effectId, method.namesObject ? objectNamed(call) : UNSPELLED),
    clauses: (call.chainedCalls ?? []).filter((member) => KYSELY_CLAUSES.has(member)),
  }
}

/**
 * Whether the receiver is declared with another package's type: TypeORM's `QueryRunner`, MongoDB's
 * `ClientSession` and `Knex` open a transaction with no argument too.
 */
function declaredByAnotherPackage(
  call: CallCandidate,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): boolean {
  const declaredBy = packageOfType(imports, call.receiverType, origin)
  return declaredBy !== null && !isKyselyModule(declaredBy)
}

/** What holds the instance a method is called on, as `readingOf` finds it. */
interface Reading {
  readonly path: NonEmptySegments
  readonly instance: KyselyReceiver
  /** A call that only hands the client on stands between it and the method. */
  readonly handedOn: boolean
  /** `path` is the call a `const` holds, not the receiver as written. */
  readonly held: boolean
}

/**
 * The segments up to what holds the instance: read past the calls that only hand a client on
 * (`db.with(…).selectFrom`), through a `const` holding what one gave back
 * (`const scoped = db.withSchema("audit")`), and past `schema` to the client for a schema change.
 * A schema module held apart from its client (`schema.createTable` after `const { schema } = db`,
 * a parameter declared `SchemaModule`) is its own instance.
 */
function readingOf(
  call: CallCandidate,
  receiver: readonly string[],
  on: KyselyReceiver,
): Reading | null {
  const held = heldPassThrough(call, receiver)
  const written = held ?? receiver
  const path = withoutPassThrough(written)
  const handedOn = held !== null || path.length < written.length
  const reading = (segments: readonly string[], instance: KyselyReceiver, passed: boolean) => {
    const [head, ...rest] = segments
    if (head === undefined) return null
    const nonEmpty: NonEmptySegments = [head, ...rest]
    return { path: nonEmpty, instance, handedOn: passed, held: held !== null }
  }
  if (on !== "schema") return reading(path, on, handedOn)
  if (path.length < 2 || path.at(-1) !== KYSELY_SCHEMA_MEMBER) {
    return reading(path, "schema", handedOn)
  }
  const client = withoutPassThrough(path.slice(0, -1))
  return reading(client, "client", handedOn || client.length < path.length - 1)
}

/**
 * The call a `const` the receiver names holds, where that call only hands a client on:
 * `["db", "withSchema"]` for `scoped.insertInto(…)` beside `const scoped = db.withSchema("audit")`.
 */
function heldPassThrough(call: CallCandidate, receiver: readonly string[]): string[] | null {
  const held = call.receiverCall?.target
  if (receiver.length !== 1 || held === undefined || held === receiver[0]) return null
  const segments = held.split(".")
  return segments.length > 1 && KYSELY_PASS_THROUGH_METHODS.has(segments.at(-1) ?? "")
    ? segments
    : null
}

function withoutPassThrough(path: readonly string[]): readonly string[] {
  let end = path.length
  while (end > 1 && KYSELY_PASS_THROUGH_METHODS.has(path[end - 1] ?? "")) end -= 1
  return path.slice(0, end)
}

/**
 * `declared`: a type Kysely exports declares the receiver, or another module makes it with one;
 * `named`: its name says what it is; `gated`: only the file's imports place it.
 */
type Placement = "declared" | "named" | "gated"

function placementOf(
  call: CallCandidate,
  { path, instance, held }: Reading,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): Placement | null {
  // A type is the receiver's as written, which a `const` holding a call has none of.
  if (receiverTypeFromMatchingModule(imports, call.receiverType, origin, isKyselyModule)) {
    return "declared"
  }
  const importable = held || headMayBeImported(call)
  if (importable && madeByKysely(importedReceiverOf(imports, path, origin), instance)) {
    return "declared"
  }
  const local = !held && (call.localHead === true || KEYWORD_HEADS.has(path[0]))
  const gate = local
    ? fileImportGate(imports, origin, isKyselyModule)
    : importGate(imports, path[0], origin, isKyselyModule)
  if (gate === null) return null
  if (namesInstance(instance, path.at(-1) ?? path[0])) return "named"
  // A module the file imports from using Kysely is a weaker sign than the file's own import: it
  // places what the file declares, a parameter, a callback's (a CTE's builder) or `this`'s, and
  // not a name imported from a module whose value says nothing.
  const placeable = instance !== "schema" || (path.length === 1 && path[0] === KYSELY_SCHEMA_MEMBER)
  return placeable && (gate === "direct" || local) ? "gated" : null
}

/**
 * The tag's statement where the source runs or compiles it in place (`` sql`…`.execute(db) ``), a
 * `CompiledQuery.raw(text)` wherever it is, and a decline for a statement the tag builds that is
 * run or compiled off a `const`. `undefined` for any other call.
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
  if (segments.length < 2 || !KYSELY_RAW_RUNNERS.has(segments.at(-1) ?? "")) return undefined
  return runsHeldStatement(call, segments, imports, origin) ? RAW_SQL_DECLINE : undefined
}

/**
 * Whether the receiver holds what the tag or `sql.raw` built: a `const` holding it, typed or
 * planned on the way (`` sql`…`.$castTo<Row>() ``), or one declared `RawBuilder`.
 */
function runsHeldStatement(
  call: CallCandidate,
  segments: NonEmptySegments,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): boolean {
  if (call.receiverType !== undefined) {
    const declared = packagePathOf(imports, call.receiverType, origin)
    return (
      declared !== null &&
      isKyselyModule(declared.source) &&
      exportedNamesOf(declared.path).join(".") === KYSELY_RAW_BUILDER
    )
  }
  const held = call.receiverCall?.target
  if (held === undefined || held === segments.slice(0, -1).join(".")) return false
  const holder = kyselyExportCalled(imports, withoutRawPassThrough(held), origin)
  return holder !== null && KYSELY_FRAGMENT_BUILDERS.has(holder)
}

function withoutRawPassThrough(written: string): string {
  const segments = written.split(".")
  while (segments.length > 1 && KYSELY_RAW_PASS_THROUGH.has(segments.at(-1) ?? "")) segments.pop()
  return segments.join(".")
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
  const statement = readStatementArgument(call, 0)
  if (statement === null) return RAW_SQL_DECLINE
  const { effect, clauses } = statement
  if (effect === "none") return null
  return {
    effectId: effect,
    confidence: call.argumentCount > maxArguments ? "medium" : "high",
    derivedBy: derivedByOf(effect, UNSPELLED),
    clauses,
  }
}

function derivedByOf(effectId: KyselyMethod["effectId"], object: string): string {
  return effectId === "db.transaction" ? DERIVED_BY[effectId] : `${DERIVED_BY[effectId]}:${object}`
}

function objectNamed(call: CallCandidate): string {
  const name = spelledArgument(call, 0)?.split(ALIAS)[0]?.trim() ?? ""
  return name === "" ? UNSPELLED : name
}
