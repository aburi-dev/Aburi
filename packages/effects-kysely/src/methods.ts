import type { DatabaseMethod } from "@aburi/plugin-registry/plugin-input"

/**
 * Where a method is called: on the client (`Kysely`, `Transaction`, a `QueryCreator`), on its
 * `schema`, or on a `Migrator`.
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
  arguments_: number,
  namesObject: boolean,
): KyselyMethod {
  return {
    effectId,
    receiver,
    minArguments: arguments_,
    maxArguments: arguments_,
    namesObject,
    takesNoArguments: arguments_ === 0 && receiver === "client",
  }
}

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
  ["selectFrom", method("db.read", "client", 1, true)],
  ["selectNoFrom", method("db.read", "client", 1, false)],
  ["insertInto", method("db.write", "client", 1, true)],
  ["replaceInto", method("db.write", "client", 1, true)],
  ["updateTable", method("db.write", "client", 1, true)],
  ["deleteFrom", method("db.write", "client", 1, true)],
  ["mergeInto", method("db.write", "client", 1, true)],
  ["transaction", method("db.transaction", "client", 0, false)],
  ["startTransaction", method("db.transaction", "client", 0, false)],
  ...SCHEMA_CHANGES.map((name) => [name, method("db.migration", "schema", 1, true)] as const),
  ["refreshMaterializedView", method("db.write", "schema", 1, true)],
  ["migrateToLatest", method("db.migration", "migrator", 0, false)],
  ["migrateUp", method("db.migration", "migrator", 0, false)],
  ["migrateDown", method("db.migration", "migrator", 0, false)],
  ["migrateTo", method("db.migration", "migrator", 1, false)],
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

export const KYSELY_RUN = "execute"
