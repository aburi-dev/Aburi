import {
  type LibraryObject,
  libraryCalleeOf,
  libraryReceiverOf,
  type MakingCall,
  receiverMaker,
} from "@aburi/plugin-registry/library-calls"
import {
  assertNonEmptySegments,
  type DatabaseEffect,
  databaseDerivedBy,
  type NonEmptySegments,
  type PluginInputOrigin,
  packagePathOf,
  spelledArgument,
  spelledMember,
  UNSPELLED,
} from "@aburi/plugin-registry/plugin-input"
import { readStatementArgument } from "@aburi/plugin-registry/statements"
import type {
  CallArguments,
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  ImportEdge,
  OutlinedArguments,
  SymbolKind,
} from "@aburi/types"
import { ALIAS, clausesOf, type Link } from "./clauses"
import { EFFECTS_KNEX_DERIVED_BY_PREFIX, EFFECTS_KNEX_PLUGIN_NAME } from "./constants"
import {
  BATCH_INSERT,
  GIVES_UNOPENED,
  givesInstance,
  isCalledAsInstance,
  isInstanceName,
  isKnexModule,
  isMemberOfInstance,
  KNEX,
  type KnexRole,
  knexCallOf,
  RAW,
  SPELLS,
} from "./knex"
import { NAMES_TABLE, PREPARES, STATEMENT_METHODS, WRITES } from "./statement-methods"

type Answer = EffectClassification | EffectDecline | null

const DERIVED_BY = databaseDerivedBy(EFFECTS_KNEX_DERIVED_BY_PREFIX)

const UNREAD_SQL: EffectDecline = { declined: `${EFFECTS_KNEX_DERIVED_BY_PREFIX}:raw-sql` }

/** Where a call is read. */
interface Site {
  readonly imports: readonly ImportEdge[]
  readonly origin: PluginInputOrigin
  /** Set where a module or a class holds what the call gives, for its functions to run. */
  readonly isHeld: boolean
}

const VALUE_KINDS: ReadonlySet<SymbolKind> = new Set<SymbolKind>(["class", "const", "variable"])

export function classifyKnexCall(call: CallCandidate, ctx: ClassifyContext): Answer {
  if (call.inNew || call.chainedCalls?.some((member) => SPELLS.has(member)) === true) return null
  const origin: PluginInputOrigin = { plugin: EFFECTS_KNEX_PLUGIN_NAME, filePath: ctx.file.path }
  const { segments, last: method } = assertNonEmptySegments(call.target, origin)
  const isHeld = VALUE_KINDS.has(ctx.owner.kind) && call.inFunction !== true && !isSent(call)
  const site: Site = { imports: ctx.file.imports, origin, isHeld }
  if (isKnexExport(call, site)) return null
  const receiver = libraryReceiverOf(call, site.imports, origin, KNEX)
  if (receiver !== null && receiver.role !== null && !isInstanceName(method)) {
    return onReceiver(call, segments, method, receiver.role, receiver, site)
  }
  const callee = libraryCalleeOf(call, site.imports, origin, KNEX)
  if (isHeld || callee?.role !== "knex" || !opensStatement(call, segments, callee)) return null
  return statementAnswer(tableOf(call), chainedOn(call), callee)
}

/**
 * Whether a call is of what the package exports, which makes an instance: `knex(config)`, and not
 * `knex(config).migrate.latest()`, a call of the instance.
 */
function isKnexExport(call: MakingCall, { imports, origin }: Site): boolean {
  if (call.localHead === true || MADE_BY.some((made) => call[made] !== undefined)) return false
  const source = packagePathOf(imports, call.target, origin)?.source
  return source !== undefined && isKnexModule(source)
}

const MADE_BY = ["receiverCall", "receiverRootCall", "calleeCall"] as const

/** Whether an instance is called for a query, `knex("users")`, as far as a name that is all says. */
function opensStatement(
  call: CallCandidate,
  segments: NonEmptySegments,
  { byName }: LibraryObject<KnexRole>,
): boolean {
  if (call.argumentCount === 0) return false
  const name = segments.at(-1) ?? ""
  const isOwn = segments.length === (segments[0] === "this" ? 2 : 1)
  // `mongo.db("app")` opens another library's database.
  if (!byName || isInstanceName(name) || (isOwn && isCalledAsInstance(name))) return true
  return (call.chainedCalls ?? []).some((member) => STATEMENT_METHODS.has(member))
}

function onReceiver(
  call: CallCandidate,
  segments: NonEmptySegments,
  method: string,
  role: KnexRole,
  object: LibraryObject<KnexRole>,
  site: Site,
): Answer {
  const does = knexCallOf(role, method)
  if (does !== null) {
    const subject = role === "schema" ? tableOf(call) : UNSPELLED
    return classified(does, subject, [], object)
  }
  if (method === RAW) return rawAnswer(call, role, object)
  if (role === "knex" && method === BATCH_INSERT) {
    const rows: Link = { method: "insert", handed: argumentsAfter(call, 1) }
    return statementAnswer(tableOf(call), [rows, ...chainedOn(call)], object)
  }
  if (!STATEMENT_METHODS.has(method) || !(role === "knex" || role === "query")) return null
  const built = site.isHeld ? null : builtOn(call, segments, object, site)
  if (built === null) return null
  const links = [{ method, handed: call }, ...chainedOn(call)]
  if (built.isCounted && !links.some((link) => startsOver(link.method))) return null
  return statementAnswer(built.table, links, object)
}

/** What of a statement was built before the call. */
interface Built {
  readonly table: string | null
  /** Set where the function the call is in holds the call that opened it, which has the effect. */
  readonly isCounted: boolean
}

const UNOPENED: Built = { table: null, isCounted: false }

/**
 * `null` for a call further down the chain of the one that has the effect, and for one on the rows
 * a query that was waited for gave.
 */
function builtOn(
  call: CallCandidate,
  segments: NonEmptySegments,
  object: LibraryObject<KnexRole>,
  site: Site,
): Built | null {
  const receiver = segments.slice(0, -1)
  const isCounted = call.localHead === true || READ_AS_PROPERTIES.has(receiver.at(-1) ?? "")
  const maker = receiverMaker(call, site.imports, site.origin)
  if (maker === null) return object.role === "knex" ? UNOPENED : { table: null, isCounted }
  const isWrittenInPlace = call.receiverCall?.target === receiver.join(".")
  if (!opensQuery(maker, object, isWrittenInPlace, site)) return UNOPENED
  if (isWrittenInPlace || call.receiverAwaitedCall !== undefined) return null
  const table = tableBuiltOn(maker, object, site)
  if (table === null && isPrepared(maker, site)) return UNOPENED
  return { table, isCounted }
}

/** Whether every call a held query is made by only sets it up. */
function isPrepared(maker: MakingCall, { origin }: Site): boolean {
  for (let at: MakingCall | undefined = maker; at !== undefined; at = at.receiverCall) {
    const makes = lastOf(at.target, origin)
    if (STATEMENT_METHODS.has(makes) && !PREPARES.has(makes)) return false
  }
  return true
}

// `knex("users").where(a).or.where(b)` goes on with the statement it starts with.
const READ_AS_PROPERTIES: ReadonlySet<string> = new Set(["and", "not", "or"])

/**
 * Whether the call a receiver is made by gives a query: a method of one, or an instance called,
 * `knex("users")`. Where nothing but the name of what is called places it, that name says which.
 */
function opensQuery(
  maker: MakingCall,
  { role, byName }: LibraryObject<KnexRole>,
  isWrittenInPlace: boolean,
  site: Site,
): boolean {
  const makes = lastOf(maker.target, site.origin)
  if (STATEMENT_METHODS.has(makes) || makes === BATCH_INSERT) return true
  if (!byName) return role === "query" && makes !== GIVES_UNOPENED
  if (isKnexExport(maker, site) || givesInstance(makes) || !isHandedAny(maker)) return false
  return isWrittenInPlace || isCalledAsInstance(makes)
}

const isHandedAny = ({ args }: MakingCall): boolean => args !== undefined && args.argumentCount > 0

/** Whether a method makes another statement of a query that is one already. */
const startsOver = (method: string): boolean =>
  WRITES.has(method) || NAMES_TABLE.has(method) || method === "clone"

/** The table a held query was opened on, as far back as its calls are followed. */
function tableBuiltOn(
  maker: MakingCall,
  object: LibraryObject<KnexRole>,
  site: Site,
): string | null {
  let at: MakingCall | undefined = maker
  while (at !== undefined) {
    const { args } = at
    if (args !== undefined && args.argumentCount > 0 && namesTable(at, object, site)) {
      return tableOf(args)
    }
    at = at.receiverCall
  }
  return null
}

/** Whether a call of a chain that gives a query is of a method that names its table, or of an instance. */
function namesTable(at: MakingCall, { byName }: LibraryObject<KnexRole>, site: Site): boolean {
  const makes = lastOf(at.target, site.origin)
  if (NAMES_TABLE.has(makes)) return true
  if (isKnexExport(at, site)) return false
  return isCalledAsInstance(makes) || (!byName && !isMemberOfInstance(makes))
}

const lastOf = (target: string, origin: PluginInputOrigin): string =>
  assertNonEmptySegments(target, origin).last

const HANDED_NOTHING: OutlinedArguments = { argumentCount: 0, literalArgs: [] }

function chainedOn({ chainedCalls = [], chainedArgs = [] }: CallCandidate): Link[] {
  return chainedCalls.map((method, index) => ({
    method,
    handed: chainedArgs[index] ?? HANDED_NOTHING,
  }))
}

function argumentsAfter(call: CallCandidate, count: number): OutlinedArguments {
  return {
    argumentCount: Math.max(call.argumentCount - count, 0),
    literalArgs: call.literalArgs.slice(count),
    ...(call.outlineArgs === undefined ? {} : { outlineArgs: call.outlineArgs.slice(count) }),
  }
}

/** One statement, by every call it is built with; `null` for a chain that opens none. */
function statementAnswer(
  opened: string | null,
  links: readonly Link[],
  object: LibraryObject<KnexRole>,
): EffectClassification | null {
  const naming = links.findLast(({ method }) => NAMES_TABLE.has(method))
  const table = naming === undefined ? opened : tableOf(naming.handed)
  const isPrepared = links.every(({ method }) => PREPARES.has(method))
  if (table === null && isPrepared) return null
  const effect = links.some(({ method }) => WRITES.has(method)) ? "db.write" : "db.read"
  return classified(effect, table ?? UNSPELLED, links.flatMap(clausesOf), object)
}

/** The table an argument names, `users` for `"users as u"` and for `{ u: "users" }`. */
function tableOf(handed: CallArguments): string {
  const [alias, ...others] = Object.keys(handed.objectArgs?.[0] ?? {})
  const written =
    alias === undefined || others.length > 0
      ? spelledArgument(handed, 0)
      : spelledMember(handed, 0, alias)
  return written?.split(ALIAS)[0]?.trim() || UNSPELLED
}

/** Read off the statement's text. */
function rawAnswer(call: CallCandidate, role: KnexRole, object: LibraryObject<KnexRole>): Answer {
  const statement = readStatementArgument(call, 0)
  if (statement === null) {
    // What an instance is handed may as well be a piece of the statement another call builds.
    const isRun = role === "schema" || isSent(call)
    return isRun && !object.byName ? UNREAD_SQL : null
  }
  const { effect, clauses } = statement
  return effect === "none" ? null : classified(effect, UNSPELLED, clauses, object)
}

const SENDS: ReadonlySet<string> = new Set(["catch", "finally", "pipe", "stream", "then"])

function isSent({ inAwait, chainInAwait, chainedCalls = [] }: CallCandidate): boolean {
  if (inAwait || chainInAwait === true) return true
  return chainedCalls.some((member) => SENDS.has(member) || member === "transacting")
}

function classified(
  effectId: DatabaseEffect,
  subject: string,
  clauses: readonly string[],
  { byName }: LibraryObject<KnexRole>,
): EffectClassification {
  return {
    effectId,
    confidence: byName ? "medium" : "high",
    derivedBy:
      effectId === "db.transaction" ? DERIVED_BY[effectId] : `${DERIVED_BY[effectId]}:${subject}`,
    ...(clauses.length === 0 ? {} : { clauses }),
  }
}
