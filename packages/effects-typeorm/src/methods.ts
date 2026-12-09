import type {
  DatabaseMethod,
  DatabaseEffect as RegistryDatabaseEffect,
} from "@aburi/plugin-registry/plugin-input"
import type { QueryBuilderRole } from "./receivers"

export type DatabaseEffect = RegistryDatabaseEffect

/** What a method does to the database, and how many arguments it takes at most. */
export type MethodEffect = DatabaseMethod

const read = (maxArguments: number): MethodEffect => ({ effectId: "db.read", maxArguments })
const write = (maxArguments: number): MethodEffect => ({ effectId: "db.write", maxArguments })
const transaction = (maxArguments: number): MethodEffect => ({
  effectId: "db.transaction",
  maxArguments,
})
const migration = (maxArguments: number): MethodEffect => ({
  effectId: "db.migration",
  maxArguments,
})

/**
 * A repository's methods that reach the database, with the most arguments any of 0.2, 0.3 and 1.0
 * take: `findOne(id, options)` was 0.2's, `update(criteria, partial, { returning })` is 1.0's.
 * `create`, `merge`, `hasId`, `getId` and `createQueryBuilder` reach none.
 */
export const REPOSITORY_METHODS: ReadonlyMap<string, MethodEffect> = new Map([
  ["find", read(1)],
  ["findBy", read(1)],
  ["findAndCount", read(1)],
  ["findAndCountBy", read(1)],
  ["findOne", read(2)],
  ["findOneBy", read(1)],
  ["findOneOrFail", read(2)],
  ["findOneByOrFail", read(1)],
  ["findByIds", read(2)],
  ["count", read(1)],
  ["countBy", read(1)],
  ["exist", read(1)],
  ["exists", read(1)],
  ["existsBy", read(1)],
  ["sum", read(2)],
  ["average", read(2)],
  ["minimum", read(2)],
  ["maximum", read(2)],
  ["preload", read(1)],
  ["findTrees", read(1)],
  ["findRoots", read(1)],
  ["findDescendants", read(2)],
  ["findDescendantsTree", read(2)],
  ["countDescendants", read(1)],
  ["findAncestors", read(2)],
  ["findAncestorsTree", read(2)],
  ["countAncestors", read(1)],
  ["save", write(2)],
  ["insert", write(1)],
  ["update", write(3)],
  ["updateAll", write(2)],
  ["upsert", write(2)],
  ["delete", write(1)],
  ["deleteAll", write(1)],
  ["remove", write(2)],
  ["softDelete", write(1)],
  ["softRemove", write(2)],
  ["restore", write(1)],
  ["recover", write(2)],
  ["increment", write(3)],
  ["decrement", write(3)],
  ["clear", write(1)],
])

/** A manager's methods take the entity first: `manager.find(User, options)`. */
export const MANAGER_METHODS: ReadonlyMap<string, MethodEffect> = new Map([
  ...[...REPOSITORY_METHODS].map(([name, effect]): [string, MethodEffect] => [
    name,
    { ...effect, maxArguments: effect.maxArguments + 1 },
  ]),
  ["transaction", transaction(2)],
])

export const DATA_SOURCE_METHODS: ReadonlyMap<string, MethodEffect> = new Map([
  ["transaction", transaction(2)],
  ["showMigrations", read(0)],
  ["runMigrations", migration(1)],
  ["undoLastMigration", migration(1)],
  ["synchronize", migration(1)],
  ["dropDatabase", migration(0)],
])

// Each of these takes the table and what it changes, then at most two flags.
const QUERY_RUNNER_SCHEMA_METHODS = [
  "createDatabase",
  "dropDatabase",
  "createSchema",
  "dropSchema",
  "createTable",
  "dropTable",
  "renameTable",
  "createView",
  "dropView",
  "addColumn",
  "addColumns",
  "renameColumn",
  "changeColumn",
  "changeColumns",
  "dropColumn",
  "dropColumns",
  "createPrimaryKey",
  "updatePrimaryKeys",
  "dropPrimaryKey",
  "createUniqueConstraint",
  "createUniqueConstraints",
  "dropUniqueConstraint",
  "dropUniqueConstraints",
  "createCheckConstraint",
  "createCheckConstraints",
  "dropCheckConstraint",
  "dropCheckConstraints",
  "createExclusionConstraint",
  "createExclusionConstraints",
  "dropExclusionConstraint",
  "dropExclusionConstraints",
  "createForeignKey",
  "createForeignKeys",
  "dropForeignKey",
  "dropForeignKeys",
  "createIndex",
  "createIndices",
  "dropIndex",
  "dropIndices",
] as const

const QUERY_RUNNER_CATALOG_READS = [
  "getDatabases",
  "getSchemas",
  "getTable",
  "getTables",
  "hasDatabase",
  "hasSchema",
  "hasTable",
  "hasColumn",
] as const

/**
 * A query runner's: the schema a migration's `up` and `down` change, the catalog they read, and the
 * transaction `startTransaction` opens, which `commitTransaction` and `rollbackTransaction` end.
 */
export const QUERY_RUNNER_METHODS: ReadonlyMap<string, MethodEffect> = new Map([
  ["startTransaction", transaction(1)],
  ["clearTable", write(2)],
  ...QUERY_RUNNER_SCHEMA_METHODS.map((name): [string, MethodEffect] => [name, migration(4)]),
  ...QUERY_RUNNER_CATALOG_READS.map((name): [string, MethodEffect] => [name, read(2)]),
])

/** An Active Record entity's own: `user.save()` beside `class User extends BaseEntity`. */
export const ENTITY_METHODS: ReadonlyMap<string, MethodEffect> = new Map([
  ["save", write(1)],
  ["remove", write(1)],
  ["softRemove", write(1)],
  ["recover", write(1)],
  ["reload", read(0)],
])

/** Raw SQL, which reads or writes as the statement says: `query(sql)` and the `sql` tag. */
export const RAW_QUERY_METHODS: ReadonlySet<string> = new Set(["query", "sql"])

/** What runs a select builder's query. */
const SELECT_METHODS: ReadonlyMap<string, MethodEffect> = new Map([
  ["getMany", read(0)],
  ["getOne", read(0)],
  ["getOneOrFail", read(0)],
  ["getRawMany", read(0)],
  ["getRawOne", read(0)],
  ["getManyAndCount", read(0)],
  ["getRawAndEntities", read(0)],
  ["getCount", read(0)],
  ["getExists", read(0)],
  ["stream", read(0)],
])

export const EXECUTE = "execute"

/** What each builder runs its query with. `query` is a builder `execute` alone cannot place. */
export const QUERY_BUILDER_METHODS: Readonly<
  Record<QueryBuilderRole, ReadonlyMap<string, MethodEffect>>
> = {
  select: new Map([...SELECT_METHODS, [EXECUTE, read(0)]]),
  write: new Map([[EXECUTE, write(0)]]),
  relation: new Map([
    ["add", write(1)],
    ["remove", write(1)],
    ["set", write(1)],
    ["addAndRemove", write(2)],
    ["loadOne", read(0)],
    ["loadMany", read(0)],
  ]),
  query: SELECT_METHODS,
}
