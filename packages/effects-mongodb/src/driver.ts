import type { LibraryModel } from "@aburi/plugin-registry/library-calls"
import {
  type DatabaseEffect,
  EMITTER_METHODS,
  type ImportGate,
  identifierWords,
  membersOfRole,
} from "@aburi/plugin-registry/plugin-input"

/** What an object of the driver is; `files` is a GridFS bucket, and `driver` the module. */
export type MongodbRole =
  "driver" | "client" | "database" | "collection" | "bulk" | "files" | "session"

export interface MongodbCall {
  readonly effectId: DatabaseEffect
  /** What each argument that says what the call asks for is, in order; `null` for one that does not. */
  readonly asks?: readonly (string | null)[]
}

type Calls = Readonly<Record<string, MongodbCall>>

function calls(effectId: DatabaseEffect, names: string, asks?: MongodbCall["asks"]): Calls {
  const call = asks === undefined ? { effectId } : { effectId, asks }
  return Object.fromEntries(names.split(" ").map((name) => [name, call]))
}

const CALLS: Readonly<Record<MongodbRole, Calls>> = {
  driver: {},
  client: { ...calls("db.read", "watch"), ...calls("db.write", "bulkWrite") },
  database: {
    ...calls("db.read", "aggregate collections indexInformation listCollections stats watch"),
    ...calls(
      "db.migration",
      "createCollection createIndex dropCollection dropDatabase renameCollection",
    ),
  },
  // `insert`, `update` and `remove` are gone since version 5 of the driver, and `count` is on its way.
  collection: {
    ...calls("db.read", "find findOne count countDocuments", ["filter", "options"]),
    ...calls("db.read", "distinct", [null, "filter", "options"]),
    ...calls(
      "db.read",
      "aggregate estimatedDocumentCount indexes indexExists indexInformation isCapped listIndexes " +
        "listSearchIndexes options watch",
    ),
    ...calls("db.write", "deleteMany deleteOne findOneAndDelete remove", ["filter", "options"]),
    ...calls("db.write", "findOneAndUpdate update updateMany updateOne", [
      "filter",
      "update",
      "options",
    ]),
    ...calls("db.write", "findOneAndReplace replaceOne", ["filter", "replacement", "options"]),
    ...calls("db.write", "insert insertMany insertOne", ["document", "options"]),
    ...calls("db.write", "bulkWrite"),
    ...calls(
      "db.migration",
      "createIndex createIndexes createSearchIndex createSearchIndexes drop dropIndex dropIndexes " +
        "dropSearchIndex rename updateSearchIndex",
    ),
  },
  bulk: calls("db.write", "execute"),
  files: {
    ...calls("db.read", "find openDownloadStream openDownloadStreamByName"),
    ...calls("db.write", "delete openUploadStream openUploadStreamWithId rename"),
    ...calls("db.migration", "drop"),
  },
  session: calls("db.transaction", "startTransaction withTransaction"),
}

export function mongodbCallOf(role: MongodbRole, method: string): MongodbCall | null {
  const own = CALLS[role]
  return Object.hasOwn(own, method) ? (own[method] ?? null) : null
}

/** The methods that run whatever command they are handed. */
export const COMMAND_RUNNERS: ReadonlySet<string> = new Set(["command", "runCursorCommand"])

/** What a query is narrowed or shaped by after `find`, before it runs. */
export const CURSOR_CLAUSES: ReadonlySet<string> = new Set([
  "filter",
  "limit",
  "project",
  "skip",
  "sort",
])

/** What each object's members hold or give back, beside the calls above. */
const GIVES: Readonly<Record<MongodbRole, Readonly<Record<string, MongodbRole | null>>>> = {
  driver: {
    default: "driver",
    MongoClient: "client",
    Db: "database",
    Collection: "collection",
    ClientSession: "session",
    GridFSBucket: "files",
    OrderedBulkOperation: "bulk",
    UnorderedBulkOperation: "bulk",
  },
  client: {
    ...membersOfRole("client", EMITTER_METHODS),
    connect: "client",
    db: "database",
    startSession: "session",
  },
  database: {
    collection: "collection",
    createCollection: "collection",
    ...Object.fromEntries([...COMMAND_RUNNERS].map((name) => [name, null])),
  },
  collection: { initializeOrderedBulkOp: "bulk", initializeUnorderedBulkOp: "bulk" },
  bulk: {},
  files: {},
  session: {},
}

function membersOf(role: MongodbRole): Readonly<Record<string, MongodbRole | null>> {
  const own = Object.keys(CALLS[role]).map((method): [string, null] => [method, null])
  return { ...Object.fromEntries(own), ...GIVES[role] }
}

const NAMED: ReadonlyMap<string, MongodbRole> = new Map([
  ["client", "client"],
  ["mongo", "client"],
  ["database", "database"],
  ["db", "database"],
  ["coll", "collection"],
  ["collection", "collection"],
  ["bulk", "bulk"],
  ["bucket", "files"],
  ["session", "session"],
])

const REACHED: ReadonlySet<ImportGate> = new Set<ImportGate>(["direct", "bound", "reached"])

// A list called `collection` has a `find` of its own, and a bucket another store's has a `delete`,
// so those names say it only where the file, or the module they are imported from, imports the driver.
const IMPORTED: ReadonlySet<ImportGate> = new Set<ImportGate>(["direct", "bound"])

const roleNamed = (name: string): MongodbRole | null =>
  NAMED.get(identifierWords(name).at(-1) ?? "") ?? null

export const MONGODB_MODULE = "mongodb"

export const MONGODB_DRIVER: LibraryModel<MongodbRole> = {
  module: (source) => (source === MONGODB_MODULE ? "driver" : null),
  members: {
    driver: membersOf("driver"),
    client: membersOf("client"),
    database: membersOf("database"),
    collection: membersOf("collection"),
    bulk: membersOf("bulk"),
    files: membersOf("files"),
    session: membersOf("session"),
  },
  named: roleNamed,
  gates: (name) => {
    const role = roleNamed(name)
    return role === "client" || role === "database" || role === "session" ? REACHED : IMPORTED
  },
}
