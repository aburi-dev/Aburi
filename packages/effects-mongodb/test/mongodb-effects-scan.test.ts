import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { effectLine, readEffects } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { mongodbEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("mongodb-effects")

interface Read {
  readonly effects: readonly string[]
  readonly declined: readonly string[]
}

/** What `run` of `src/a.ts` does: each effect's id, collection, confidence and clauses. */
async function read(files: Record<string, readonly string[]>): Promise<Read> {
  const { effects, declined } = await readEffects(
    workspace,
    { languages: [langTypescriptPlugin], effects: [mongodbEffectsPlugin] },
    Object.fromEntries(Object.entries(files).map(([name, lines]) => [`src/${name}`, lines])),
    "ts:src/a.ts#run",
  )
  return { effects: effects.map(effectLine), declined }
}

const running = (header: readonly string[], ...body: string[]) => ({
  "a.ts": [...header, "export async function run(id: string, input: Input) {", ...body, "}"],
})

const CLIENT = ['import { MongoClient } from "mongodb"', "const it = new MongoClient(url)"]
const USERS = [...CLIENT, 'const people = it.db("app").collection("users")']

describe("scan — a collection of the MongoDB driver's", () => {
  it.each<[string, readonly string[], readonly string[]]>([
    [
      "a read by its filter and its cursor",
      [
        "await people.find({ team: id, $or: [{ a: 1 }, { b: 1 }] }).sort({ a: 1 }).limit(3).toArray()",
      ],
      ["db.read people.find read:users high filter.$or.a filter.$or.b filter.team limit sort"],
    ],
    [
      "a list with no filter",
      ["await people.find().toArray()"],
      ["db.read people.find read:users high"],
    ],
    [
      "a distinct by the filter after its field",
      ['await people.distinct("email", { team: id })'],
      ["db.read people.distinct read:users high filter.team"],
    ],
    [
      "an update by what it matches and what it sets",
      ["await people.updateOne({ _id: id }, { $set: { name: 1 } }, { upsert: true })"],
      ["db.write people.updateOne write:users high filter._id options.upsert update.$set.name"],
    ],
    [
      "a replacement",
      ["await people.replaceOne({ _id: id }, input)"],
      ["db.write people.replaceOne write:users high filter._id replacement.*"],
    ],
    [
      "an insert",
      ["await people.insertOne({ name: id })"],
      ["db.write people.insertOne write:users high document.name"],
    ],
    [
      "a delete of all",
      ["await people.deleteMany({})"],
      ["db.write people.deleteMany write:users high"],
    ],
    [
      "a bulk write",
      ["const bulk = people.initializeOrderedBulkOp()", "await bulk.execute()"],
      ["db.write bulk.execute write:* high"],
    ],
    [
      "an index",
      ["await people.createIndex({ email: 1 })"],
      ["db.migration people.createIndex migration:users high"],
    ],
  ])("reads %s", async (_label, body, effects) => {
    expect(await read(running(USERS, ...body))).toEqual({ effects, declined: [] })
  })

  it.each<[string, Record<string, readonly string[]>, ...string[]]>([
    [
      "written in place",
      running(CLIENT, 'await it.db("app").collection("users").countDocuments({ team: id })'),
      "db.read it.db.collection.countDocuments read:users high filter.team",
    ],
    [
      "of a client a call connects",
      running(
        ['import { MongoClient } from "mongodb"'],
        'const it = await MongoClient.connect("mongodb://localhost")',
        'const people = it.db("app").collection("users")',
        "await people.findOne({ _id: id })",
      ),
      "db.read people.findOne read:users high filter._id",
    ],
    [
      "by the type of a parameter",
      {
        "a.ts": [
          'import type { Collection } from "mongodb"',
          "export const run = (people: Collection<User>) => people.findOne({ team: 1 })",
        ],
      },
      "db.read people.findOne read:* high filter.team",
    ],
    [
      "another module opens",
      {
        "db.ts": [
          'import { MongoClient } from "mongodb"',
          "const it = new MongoClient(url)",
          'const store = it.db("app")',
          'export const people = store.collection("users")',
        ],
        "a.ts": [
          'import { people } from "./db"',
          "export const run = () => people.deleteMany({ team: 1 })",
        ],
      },
      "db.write people.deleteMany write:users high filter.team",
    ],
    [
      "by its database's name, where a function of the workspace gives it",
      {
        "db.js": [
          'const { MongoClient } = require("mongodb")',
          "let _db",
          "exports.getDb = () => _db",
        ],
        "a.ts": [
          'import { getDb } from "./db"',
          "export async function run(input) {",
          "  const db = getDb()",
          '  await db.collection("users").insertOne(input)',
          "}",
        ],
      },
      "db.write db.collection.insertOne write:users medium document.*",
    ],
    [
      "a module opens from a database it imports",
      {
        "db.ts": [
          'import { MongoClient } from "mongodb"',
          'export const store = new MongoClient(url).on("open", ready).db("app")',
        ],
        "a.ts": [
          'import { store } from "./db"',
          'const people = store.collection("users")',
          "export const run = (id) => people.deleteOne({ id })",
        ],
      },
      "db.write people.deleteOne write:users high filter.id",
    ],
    [
      "opened with its failure handled",
      running(
        CLIENT,
        'const people = await it.db("app").createCollection("users").catch(giveUp)',
        "await people.deleteOne({ id })",
      ),
      "db.migration it.db.createCollection migration:* high",
      "db.write people.deleteOne write:users high filter.id",
    ],
    [
      "a function of the workspace's gives, by its own name",
      {
        "db.ts": ['import { MongoClient } from "mongodb"', "export const getCollection = make"],
        "a.ts": [
          'import * as db from "./db"',
          "export async function run(id) {",
          '  const collection = await db.getCollection("users")',
          "  await collection.deleteOne({ id })",
          "}",
        ],
      },
      "db.write collection.deleteOne write:* medium filter.id",
    ],
  ])("reads one %s", async (_label, files, ...effects) => {
    expect(await read(files)).toEqual({ effects, declined: [] })
  })
})

describe("scan — the rest of the MongoDB driver", () => {
  it.each<[string, readonly string[], readonly string[], readonly string[]]>([
    [
      "a database's",
      [
        'const store = it.db("app")',
        "await store.listCollections().toArray()",
        'await store.createCollection("logs")',
        "await store.dropDatabase()",
        "await store.command({ ping: 1 })",
      ],
      [
        "db.read store.listCollections read:* high",
        "db.migration store.createCollection migration:* high",
        "db.migration store.dropDatabase migration:* high",
      ],
      ["store.command effects-plugin:mongodb:command"],
    ],
    [
      "a session's",
      ["const work = it.startSession()", "await work.withTransaction(async () => {})"],
      ["db.transaction work.withTransaction tx:* high"],
      [],
    ],
  ])("reads %s methods", async (_label, body, effects, declined) => {
    expect(await read(running(CLIENT, ...body))).toEqual({ effects, declined })
  })

  it("reads a GridFS bucket's", async () => {
    const { effects } = await read(
      running(
        ['import { type Db, GridFSBucket } from "mongodb"'],
        "const uploads = new GridFSBucket(input.db)",
        "uploads.openUploadStream(id)",
        "uploads.openDownloadStreamByName(id)",
        "await uploads.delete(id)",
      ),
    )
    expect(effects).toEqual([
      "db.write uploads.openUploadStream write:* high",
      "db.read uploads.openDownloadStreamByName read:* high",
      "db.write uploads.delete write:* high",
    ])
  })

  it.each<[string, Record<string, readonly string[]>]>([
    ["an array's own method", running(USERS, "return [1, 2].find((one) => one > 1)")],
    [
      "a list by a collection's name in a file that imports only what reaches the driver",
      {
        "db.ts": ['import { MongoClient } from "mongodb"', "export const connect = () => {}"],
        "a.ts": [
          'import { connect } from "./db"',
          "export const run = (collection) => collection.find((one) => one.id === connect)",
        ],
      },
    ],
    [
      "a database's command where its name alone says it is one",
      {
        "a.ts": [
          'import { ObjectId } from "mongodb"',
          "export const run = (db) => db.command({ ping: 1 })",
        ],
      },
    ],
    [
      "another package's database",
      {
        "a.ts": [
          'import { MongoClient } from "mongodb"',
          'import { type Firestore, getFirestore } from "firebase-admin/firestore"',
          "export async function run(db: Firestore) {",
          '  await db.collection("users").count()',
          '  const users = db.collection("users")',
          "  await users.count()",
          "  const store = getFirestore()",
          '  const collection = store.collection("users")',
          "  await collection.count()",
          "}",
        ],
      },
    ],
    ["a file that does not reach the driver", running([], "await db.collection(id).find({})")],
  ])("names no effect for %s", async (_label, files) => {
    expect(await read(files)).toEqual({ effects: [], declined: [] })
  })
})
