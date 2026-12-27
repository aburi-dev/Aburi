import type { DatabaseEffect } from "@aburi/plugin-registry/plugin-input"
import type { SequelizeRole } from "./sequelize"

/**
 * What an argument says of a call:
 * - `options`: how it is asked, `{ where, attributes, limit }`.
 * - `values`: the columns it writes, by name.
 * - `where`: the condition alone.
 * - `field`: a column, by its name, or the columns of an object.
 * - `table`: the table it is about, by its name.
 * - `null`: nothing.
 */
export type Argument = "options" | "values" | "where" | "field" | "table" | null

/** What a call sends, and what each of its arguments says. */
export interface SequelizeCall {
  readonly effectId: DatabaseEffect
  readonly asks: readonly Argument[]
}

type Calls = Readonly<Record<string, SequelizeCall>>

function calls(effectId: DatabaseEffect, names: string, ...asks: Argument[]): Calls {
  return Object.fromEntries(names.split(" ").map((name) => [name, { effectId, asks }]))
}

export const MODEL_CALLS: Calls = {
  ...calls("db.read", "count findAll findAndCountAll findOne findOrBuild", "options"),
  ...calls("db.read", "findByPk", null, "options"),
  ...calls("db.read", "max min sum", "field", "options"),
  ...calls("db.read", "aggregate", "field", null, "options"),
  ...calls("db.read", "describe"),
  ...calls("db.write", "bulkCreate create update upsert", "values", "options"),
  ...calls("db.write", "decrement increment", "field", "options"),
  ...calls("db.write", "destroy findCreateFind findOrCreate restore truncate", "options"),
  ...calls("db.migration", "drop sync", "options"),
  ...calls("db.migration", "dropSchema"),
}

export const INSTANCE_CALLS: Calls = {
  ...calls("db.read", "reload", "options"),
  ...calls("db.write", "destroy restore save", "options"),
  ...calls("db.write", "update", "values", "options"),
  ...calls("db.write", "decrement increment", "field", "options"),
}

/** What a connection sends the statement it is handed by. */
export const RAW_CALLS: ReadonlySet<string> = new Set(["query", "queryRaw"])

export const CONNECTION_CALLS: Calls = {
  ...calls("db.read", "databaseVersion fetchDatabaseVersion showAllSchemas"),
  ...calls("db.write", "destroyAll truncate", "options"),
  ...calls("db.migration", "drop sync", "options"),
  ...calls("db.migration", "createSchema dropAllSchemas dropSchema"),
  ...calls("db.transaction", "startUnmanagedTransaction transaction"),
}

export const QUERY_INTERFACE_CALLS: Calls = {
  ...calls(
    "db.read",
    "describeTable getForeignKeyReferencesForTable showConstraint showConstraints showIndex " +
      "tableExists",
    "table",
  ),
  ...calls("db.read", "rawSelect", "table", "options"),
  ...calls("db.read", "select", null, "table", "options"),
  ...calls(
    "db.read",
    "databaseVersion fetchDatabaseVersion getForeignKeysForTables listDatabases listSchemas " +
      "listTables showAllSchemas showAllTables",
  ),
  ...calls("db.write", "truncate", "table", "options"),
  ...calls("db.write", "bulkInsert", "table", "values"),
  ...calls("db.write", "bulkUpdate", "table", "values", "where"),
  ...calls("db.write", "bulkDelete", "table", "where"),
  ...calls("db.write", "decrement increment", null, "table", "where", "field"),
  ...calls("db.write", "delete", null, "table", "where"),
  ...calls("db.write", "insert", null, "table", "values"),
  ...calls("db.write", "update", null, "table", "values", "where"),
  ...calls("db.write", "upsert", "table", "values", null, "where"),
  ...calls(
    "db.migration",
    "addColumn addConstraint addIndex changeColumn createTable createTrigger dropTable " +
      "dropTrigger removeColumn removeConstraint removeIndex renameColumn renameTable renameTrigger",
    "table",
  ),
  ...calls(
    "db.migration",
    "createDatabase createFunction createSchema dropAllEnums dropAllSchemas dropAllTables " +
      "dropDatabase dropFunction dropSchema renameFunction",
  ),
  ...calls("db.transaction", "startTransaction"),
}

const CALLS: Readonly<Partial<Record<SequelizeRole, Calls>>> = {
  connection: CONNECTION_CALLS,
  model: MODEL_CALLS,
  instance: INSTANCE_CALLS,
  queryInterface: QUERY_INTERFACE_CALLS,
}

export function sequelizeCallOf(role: SequelizeRole, method: string): SequelizeCall | null {
  const own = CALLS[role]
  return own !== undefined && Object.hasOwn(own, method) ? (own[method] ?? null) : null
}

type AssociationVerb = "add" | "count" | "create" | "get" | "has" | "remove" | "set"

const ASSOCIATION_CALLS: Readonly<Record<AssociationVerb, SequelizeCall>> = {
  add: { effectId: "db.write", asks: [] },
  count: { effectId: "db.read", asks: ["options"] },
  create: { effectId: "db.write", asks: ["values", "options"] },
  get: { effectId: "db.read", asks: ["options"] },
  has: { effectId: "db.read", asks: [] },
  remove: { effectId: "db.write", asks: [] },
  set: { effectId: "db.write", asks: [] },
}

const isAssociationVerb = (word: string): word is AssociationVerb =>
  Object.hasOwn(ASSOCIATION_CALLS, word)

const VERB = "(add|count|create|get|has|remove|set)"

/** A method an association gives a model's instances: `user.getOrders()`. */
const NAMED_FOR_ASSOCIATION = new RegExp(`^${VERB}\\p{Lu}`, "u")

/** The same of sequelize-typescript, handed the association's name: `user.$get("orders")`. */
const HANDED_ASSOCIATION = new RegExp(`^\\$${VERB}$`)

/** The type of such a method, for a class that declares it: `HasManyGetAssociationsMixin`. */
const ASSOCIATION_TYPE =
  /^(?:BelongsTo|BelongsToMany|HasMany|HasOne)(Add|Count|Create|Get|Has|Remove|Set)Associations?Mixin$/

/** What an instance has of its own under a name an association could give. */
const NO_ASSOCIATIONS: ReadonlySet<string> = new Set([
  "getDataValue",
  "setAttributes",
  "setDataValue",
])

export function associationCallOf(method: string): SequelizeCall | null {
  if (NO_ASSOCIATIONS.has(method)) return null
  const handed = HANDED_ASSOCIATION.exec(method)?.[1]
  if (handed !== undefined) {
    const { effectId, asks } = associationCall(handed) ?? { effectId: "db.read", asks: [] }
    return { effectId, asks: [null, ...asks] }
  }
  return associationCall(NAMED_FOR_ASSOCIATION.exec(method)?.[1])
}

export const associationCallOfType = (exported: string): SequelizeCall | null =>
  associationCall(ASSOCIATION_TYPE.exec(exported)?.[1]?.toLowerCase())

function associationCall(verb: string | undefined): SequelizeCall | null {
  return verb !== undefined && isAssociationVerb(verb) ? ASSOCIATION_CALLS[verb] : null
}
