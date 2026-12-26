import type { DatabaseMethod } from "@aburi/plugin-registry/plugin-input"

/**
 * Where a method is called, and what holds it: the client (`Kysely`, `Transaction`, a
 * `QueryCreator`), its `schema` module, or a `Migrator`.
 */
export type KyselyReceiver = "client" | "schema" | "migrator"

export interface KyselyMethod extends DatabaseMethod {
  readonly receiver: KyselyReceiver
  readonly minArguments: number
  /** The first argument names the table, view, index, schema or type the statement is about. */
  readonly namesObject: boolean
  /** Another library's method of the same name takes an argument where Kysely's takes none. */
  readonly takesNoArguments: boolean
}

function method(
  effectId: KyselyMethod["effectId"],
  receiver: KyselyReceiver,
  [minArguments, maxArguments]: readonly [number, number],
  namesObject: boolean,
): KyselyMethod {
  return {
    effectId,
    receiver,
    minArguments,
    maxArguments,
    namesObject,
    takesNoArguments: maxArguments === 0 && receiver === "client",
  }
}

const NONE = [0, 0] as const
const ONE = [1, 1] as const
/** A migrator's run takes its options, `{ allowUnorderedMigrations }` and the like, or nothing. */
const OPTIONS = [0, 1] as const

const SCHEMA_CHANGES = [
  "createTable",
  "createIndex",
  "createSchema",
  "createType",
  "createView",
  "alterTable",
  "alterType",
  "dropTable",
  "dropIndex",
  "dropSchema",
  "dropType",
  "dropView",
] as const

export const KYSELY_METHODS: ReadonlyMap<string, KyselyMethod> = new Map<string, KyselyMethod>([
  ["selectFrom", method("db.read", "client", ONE, true)],
  ["selectNoFrom", method("db.read", "client", ONE, false)],
  ["insertInto", method("db.write", "client", ONE, true)],
  ["replaceInto", method("db.write", "client", ONE, true)],
  ["updateTable", method("db.write", "client", ONE, true)],
  ["deleteFrom", method("db.write", "client", ONE, true)],
  ["mergeInto", method("db.write", "client", ONE, true)],
  ["transaction", method("db.transaction", "client", NONE, false)],
  ["startTransaction", method("db.transaction", "client", NONE, false)],
  ...SCHEMA_CHANGES.map((name) => [name, method("db.migration", "schema", ONE, true)] as const),
  ["refreshMaterializedView", method("db.write", "schema", ONE, true)],
  ["migrateToLatest", method("db.migration", "migrator", OPTIONS, false)],
  ["migrateUp", method("db.migration", "migrator", OPTIONS, false)],
  ["migrateDown", method("db.migration", "migrator", OPTIONS, false)],
  ["migrateTo", method("db.migration", "migrator", [1, 2], false)],
])

/**
 * What a client hands on to the statement a call further down its chain builds: a CTE, a schema
 * prefix, a plugin, or a narrowed table set. A statement is read past them to the client.
 */
export const KYSELY_PASS_THROUGH_METHODS: ReadonlySet<string> = new Set([
  "with",
  "withRecursive",
  "withSchema",
  "withPlugin",
  "withoutPlugins",
  "withTables",
  "$extendTables",
  "$omitTables",
  "$pickTables",
])

const JOINS = [
  "innerJoin",
  "leftJoin",
  "rightJoin",
  "fullJoin",
  "crossJoin",
  "innerJoinLateral",
  "leftJoinLateral",
  "crossJoinLateral",
  "crossApply",
  "outerApply",
] as const

/**
 * What chained on a statement decides which rows and columns it reads or writes, or how: not what
 * every statement of its kind has (`set`, `values`), nor what types, prints or runs it.
 */
export const KYSELY_CLAUSES: ReadonlySet<string> = new Set([
  ...JOINS,
  "where",
  "whereRef",
  "clearWhere",
  "having",
  "havingRef",
  "using",
  "from",
  "select",
  "selectAll",
  "clearSelect",
  "distinct",
  "distinctOn",
  "groupBy",
  "clearGroupBy",
  "orderBy",
  "clearOrderBy",
  "limit",
  "clearLimit",
  "offset",
  "clearOffset",
  "top",
  "fetch",
  "union",
  "unionAll",
  "intersect",
  "intersectAll",
  "except",
  "exceptAll",
  "forUpdate",
  "forShare",
  "forKeyShare",
  "forNoKeyUpdate",
  "skipLocked",
  "noWait",
  "onConflict",
  "onDuplicateKeyUpdate",
  "ignore",
  "orIgnore",
  "orReplace",
  "orRollback",
  "orAbort",
  "orFail",
  "returning",
  "returningAll",
  "clearReturning",
  "output",
  "outputAll",
  "modifyFront",
  "modifyEnd",
  "whenMatched",
  "whenMatchedAnd",
  "whenMatchedAndRef",
  "whenNotMatched",
  "whenNotMatchedAnd",
  "whenNotMatchedAndRef",
  "whenNotMatchedBySource",
  "whenNotMatchedBySourceAnd",
  "whenNotMatchedBySourceAndRef",
  "thenDelete",
  "thenDoNothing",
  "thenInsertValues",
  "thenUpdate",
  "thenUpdateSet",
  "$if",
  "$call",
])

export const KYSELY_SCHEMA_MEMBER = "schema"

/**
 * What builds a raw statement, by the name Kysely exports it under, and the most arguments each
 * takes: the tag is handed its text and then each substitution, so it takes any number.
 */
export const KYSELY_RAW_STATEMENTS: ReadonlyMap<string, number> = new Map([
  ["sql", Number.POSITIVE_INFINITY],
  ["sql.raw", 1],
  ["CompiledQuery.raw", 2],
])

/**
 * The tag and its `raw` also build fragments of other statements, so only one run or compiled
 * whole in place is a statement of its own. `CompiledQuery.raw(text)` is one wherever it is.
 */
export const KYSELY_FRAGMENT_BUILDERS: ReadonlySet<string> = new Set(["sql", "sql.raw"])

/** Each runs the statement it is called on, or compiles it whole for `executeQuery`. */
export const KYSELY_RAW_RUNNERS: ReadonlySet<string> = new Set(["execute", "compile"])

/** What a raw statement's builder gives back the same statement from, typed or planned otherwise. */
export const KYSELY_RAW_PASS_THROUGH: ReadonlySet<string> = new Set([
  "$castTo",
  "$notNull",
  "withPlugin",
])

/** The class of what the tag and `sql.raw` give back, which a `const` may be declared with. */
export const KYSELY_RAW_BUILDER = "RawBuilder"
