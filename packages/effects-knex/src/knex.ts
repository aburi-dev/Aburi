import type { LibraryModel } from "@aburi/plugin-registry/library-calls"
import {
  type DatabaseEffect,
  EMITTER_METHODS,
  type ImportGate,
  identifierWords,
  matchesModuleOrSubpath,
  membersOfRole,
  namesInstanceOf,
} from "@aburi/plugin-registry/plugin-input"
import { STATEMENT_METHODS } from "./statement-methods"

/**
 * What an object of Knex's is:
 * - `knex`: the module, the instance it makes, called with a table or read as one, or a transaction.
 * - `query`: a statement being built, which runs when it is awaited.
 * - `raw`: a piece of SQL, or a whole statement of it.
 * - `schema`, `migrator`, `seeder`: an instance's `schema`, `migrate` and `seed`.
 */
export type KnexRole = "knex" | "query" | "raw" | "schema" | "migrator" | "seeder"

type Calls = Readonly<Record<string, DatabaseEffect>>

function calls(effectId: DatabaseEffect, names: string): Calls {
  return Object.fromEntries(names.split(" ").map((name) => [name, effectId]))
}

/** Each a statement of its own, whose first argument names what it is about. */
const SCHEMA_CALLS: Calls = {
  ...calls(
    "db.migration",
    "alterTable alterView createExtension createExtensionIfNotExists createMaterializedView " +
      "createSchema createSchemaIfNotExists createTable createTableIfNotExists createTableLike " +
      "createView createViewOrReplace dropExtension dropExtensionIfExists dropMaterializedView " +
      "dropMaterializedViewIfExists dropSchema dropSchemaIfExists dropTable dropTableIfExists " +
      "dropView dropViewIfExists renameTable renameView table view",
  ),
  ...calls("db.write", "refreshMaterializedView"),
  ...calls("db.read", "hasColumn hasTable"),
}

const MIGRATOR_CALLS: Calls = {
  ...calls("db.migration", "before down forceFreeMigrationsLock latest rollback to up"),
  ...calls("db.read", "currentVersion list status"),
}

const INSTANCE_CALLS: Calls = calls("db.transaction", "savepoint transaction transactionProvider")

const CALLS: Readonly<Partial<Record<KnexRole, Calls>>> = {
  knex: INSTANCE_CALLS,
  schema: SCHEMA_CALLS,
  migrator: MIGRATOR_CALLS,
  seeder: calls("db.write", "run"),
}

/** What a call does alone, whatever is chained on it; `null` for one that builds or runs a query. */
export function knexCallOf(role: KnexRole, method: string): DatabaseEffect | null {
  const own = CALLS[role]
  return own !== undefined && Object.hasOwn(own, method) ? (own[method] ?? null) : null
}

/** Handed a statement's text, by an instance as a piece of another's or by its `schema` to run. */
export const RAW = "raw"

/** Writes the rows it is handed some at a time, each insert a query of its own. */
export const BATCH_INSERT = "batchInsert"

/** Gives a query with no table yet. */
export const GIVES_UNOPENED = "queryBuilder"

/** What the module exports its instances and their types as. */
const INSTANCE_EXPORTS = ["Knex", "Transaction", "default", "knex"] as const

const MEMBERS: LibraryModel<KnexRole>["members"] = {
  knex: {
    ...membersOfRole("query", [...STATEMENT_METHODS.keys(), BATCH_INSERT, GIVES_UNOPENED]),
    ...membersOfRole("knex", [
      ...EMITTER_METHODS,
      ...INSTANCE_EXPORTS,
      ...Object.keys(INSTANCE_CALLS),
      "withUserParams",
    ]),
    QueryBuilder: "query",
    QueryInterface: "query",
    Raw: "raw",
    [RAW]: "raw",
    SchemaBuilder: "schema",
    schema: "schema",
    Migrator: "migrator",
    migrate: "migrator",
    Seeder: "seeder",
    seed: "seeder",
    client: null,
    destroy: null,
    fn: null,
    initialize: null,
    ref: null,
  },
  query: {
    ...membersOfRole("query", [...STATEMENT_METHODS.keys(), ...EMITTER_METHODS]),
    // Knex reads these as properties, for the condition after them.
    and: "query",
    not: "query",
    or: "query",
  },
  raw: {},
  schema: {
    ...membersOfRole("schema", Object.keys(SCHEMA_CALLS)),
    withSchema: "schema",
    raw: null,
  },
  migrator: membersOfRole("migrator", Object.keys(MIGRATOR_CALLS)),
  seeder: { run: null },
}

const INSTANCE_NAMES: ReadonlySet<string> = new Set([
  "conn",
  "connection",
  "database",
  "db",
  "transaction",
  "trx",
  "tx",
])

const namesKnex = (name: string): boolean => namesInstanceOf("knex", name)

function roleNamed(name: string): KnexRole | null {
  if (namesKnex(name)) return "knex"
  const words = identifierWords(name)
  const last = words.at(-1) ?? ""
  if (INSTANCE_NAMES.has(last)) return "knex"
  return last === "qb" || (last === "builder" && words.at(-2) === "query") ? "query" : null
}

const REACHED: ReadonlySet<ImportGate> = new Set<ImportGate>(["direct", "bound", "reached"])
// A framework hands a route its instance with no import in sight, `fastify.knex`, and the name is
// nothing else's.
const ANYWHERE: ReadonlySet<ImportGate> = new Set<ImportGate>([...REACHED, null])

export const KNEX_MODULE = "knex"

export const isKnexModule: (source: string) => boolean = matchesModuleOrSubpath(KNEX_MODULE)

export const KNEX: LibraryModel<KnexRole> = {
  module: (source) => (isKnexModule(source) ? "knex" : null),
  members: MEMBERS,
  named: roleNamed,
  gates: (name) => (namesKnex(name) ? ANYWHERE : REACHED),
  called: roleNamed,
  calledMember: roleNamed,
  results: { knex: "query" },
}

/** Whether something holds an instance under this name, `ctx.knex`, and has no such method. */
export const isInstanceName = (member: string): boolean =>
  INSTANCE_EXPORTS.some((exported) => exported === member)

/** Spell a statement for a reader, and send nothing. */
export const SPELLS: ReadonlySet<string> = new Set(["toQuery", "toSQL", "toString"])

/** Whether an instance has a member of this name. */
export const isMemberOfInstance = (member: string): boolean =>
  Object.hasOwn(MEMBERS.knex, member) && !isInstanceName(member)

/** Whether a method of an instance gives an instance back. */
export const givesInstance = (method: string): boolean =>
  isMemberOfInstance(method) && MEMBERS.knex[method] === "knex"

const CALLED_NAMES: ReadonlySet<string> = new Set(["db", "knex", "trx", "tx"])

/**
 * Whether what is called by this name is an instance, handed a table: `trx("users")`, where
 * `getDb("users")` may as well be handed anything.
 */
export const isCalledAsInstance = (name: string): boolean => CALLED_NAMES.has(name)
