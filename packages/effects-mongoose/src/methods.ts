import type { DatabaseEffect, DatabaseMethod } from "@aburi/plugin-registry/plugin-input"
import type { MongooseRole, QueryStatic } from "./roles"

/**
 * What a call of a method sends. `maxArguments` is the most it takes in Mongoose 6 to 9, a
 * callback included where 6 took one; a call that passes more is `medium`. `minArguments` is
 * what it cannot run without.
 */
export interface MethodEffect extends DatabaseMethod {
  readonly minArguments: number
}

type MethodTable = ReadonlyMap<string, MethodEffect>

function table(
  effectId: DatabaseEffect,
  methods: Readonly<Record<string, number | readonly [min: number, max: number]>>,
): [string, MethodEffect][] {
  return Object.entries(methods).map(([name, count]) => {
    const [minArguments, maxArguments] = typeof count === "number" ? [0, count] : count
    return [name, { effectId, maxArguments, minArguments }]
  })
}

// `Model.create(a, b, …)` takes each document as an argument of its own.
const ANY_COUNT = Number.POSITIVE_INFINITY

// The operations a query runs, each a static that builds the query and a method that changes a
// query to it. `update` and `remove` are Mongoose 6's, `count` and the `…AndRemove` pair 6's and 7's.
const QUERY_READS = {
  find: 4,
  findOne: 4,
  findById: 4,
  countDocuments: 3,
  estimatedDocumentCount: 2,
  count: 2,
  distinct: 4,
} as const satisfies Partial<Record<QueryStatic, number>>

const QUERY_WRITES = {
  updateOne: 4,
  updateMany: 4,
  replaceOne: 4,
  update: 4,
  findOneAndUpdate: 4,
  findByIdAndUpdate: 4,
  findOneAndReplace: 4,
  findOneAndDelete: 3,
  findByIdAndDelete: 3,
  findOneAndRemove: 3,
  findByIdAndRemove: 3,
  deleteOne: 3,
  deleteMany: 3,
  remove: 2,
} as const satisfies Partial<Record<QueryStatic, number>>

/** The operations a query runs, any of which a query changed to it runs instead of its own. */
export const QUERY_OPERATIONS: ReadonlySet<string> = new Set([
  ...Object.keys(QUERY_READS),
  ...Object.keys(QUERY_WRITES),
])

export const MODEL_METHODS: MethodTable = new Map([
  ...table("db.read", {
    ...QUERY_READS,
    $where: 1,
    exists: 2,
    findAndCount: [3, 3],
    aggregate: 3,
    populate: 3,
    watch: 2,
    listIndexes: 1,
    listSearchIndexes: 1,
    diffIndexes: 2,
  }),
  ...table("db.write", {
    ...QUERY_WRITES,
    create: ANY_COUNT,
    insertMany: 3,
    insertOne: 2,
    bulkWrite: 3,
    bulkSave: 2,
  }),
  ...table("db.migration", {
    init: 1,
    createCollection: 2,
    createIndexes: 2,
    ensureIndexes: 2,
    syncIndexes: 2,
    cleanIndexes: 2,
    createSearchIndex: 1,
    createSearchIndexes: 1,
    dropSearchIndex: 1,
    updateSearchIndex: 2,
  }),
])

/**
 * A query changed to another operation runs that one instead: `User.where("age").gte(21).find()`.
 * Its `exists` is `$exists`, a condition. `findAndCount` runs the query it is called on and a count.
 */
export const QUERY_METHODS: MethodTable = new Map([
  ...table("db.read", { ...QUERY_READS, findAndCount: 0 }),
  ...table("db.write", QUERY_WRITES),
])

/** `$out` writes the pipeline's result to a collection. */
export const AGGREGATE_METHODS: MethodTable = new Map(table("db.write", { out: 1 }))

/** `remove` and `update` are Mongoose 6's. */
export const DOCUMENT_METHODS: MethodTable = new Map([
  ...table("db.write", {
    save: 2,
    $save: 2,
    deleteOne: 2,
    updateOne: 3,
    replaceOne: 3,
    remove: 2,
    update: 3,
  }),
  ...table("db.read", { populate: 6 }),
])

export const CONNECTION_METHODS: MethodTable = new Map([
  ...table("db.transaction", { transaction: [1, 2] }),
  ...table("db.read", { listCollections: 0, listDatabases: 0, watch: 2, aggregate: 2 }),
  ...table("db.write", { bulkWrite: 2 }),
  ...table("db.migration", {
    createCollection: 3,
    createCollections: 1,
    dropCollection: 2,
    dropDatabase: 1,
    syncIndexes: 1,
  }),
])

/** `commitTransaction` and `abortTransaction` end the transaction `startTransaction` opened. */
export const SESSION_METHODS: MethodTable = new Map(
  table("db.transaction", { withTransaction: [1, 2], startTransaction: 1 }),
)

export const MONGOOSE_METHODS: MethodTable = new Map(table("db.migration", { syncIndexes: 1 }))

export const METHODS: Readonly<Record<MongooseRole, MethodTable>> = {
  mongoose: MONGOOSE_METHODS,
  models: new Map(),
  model: MODEL_METHODS,
  document: DOCUMENT_METHODS,
  query: QUERY_METHODS,
  aggregate: AGGREGATE_METHODS,
  connection: CONNECTION_METHODS,
  session: SESSION_METHODS,
}
