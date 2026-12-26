# @aburi/effects-mongodb

MongoDB driver effect plugin for `@aburi/core`. Classifies what a call of the
`mongodb` driver's sends into the core `db.read`, `db.write`, `db.transaction`
and `db.migration` effects. A project that goes through Mongoose takes
[`@aburi/effects-mongoose`](../effects-mongoose/README.md) instead, or beside it.

```ts
const users = client.db("app").collection("users")

await users.find({ team, active: true }).sort({ name: 1 }).toArray()
// db.read `users.find`, effects-plugin:mongodb:read:users
// clauses `filter.active`, `filter.team`, `sort`
await users.updateOne({ _id: id }, { $set: { active: false } })
// db.write `users.updateOne`, effects-plugin:mongodb:write:users
// clauses `filter._id`, `update.$set.active`
```

The clauses go into the IR beside the effect, so a filter that loses a
condition is a logic change in `aburi diff`. They are keys and never values.

## Methods

| Receiver | Method | Effect |
|---|---|---|
| collection | `find`, `findOne`, `count`, `countDocuments`, `estimatedDocumentCount`, `distinct`, `aggregate`, `watch`, `indexes`, `listIndexes`, `listSearchIndexes`, `indexExists`, `indexInformation`, `isCapped`, `options` | `db.read` |
| collection | `insertOne`, `insertMany`, `updateOne`, `updateMany`, `replaceOne`, `deleteOne`, `deleteMany`, `findOneAndUpdate`, `findOneAndReplace`, `findOneAndDelete`, `bulkWrite`, version 4's `insert`, `update` and `remove` | `db.write` |
| collection | `createIndex`, `createIndexes`, `dropIndex`, `dropIndexes`, the search indexes' `create…`, `update…` and `drop…`, `drop`, `rename` | `db.migration` |
| bulk operation | `execute` | `db.write` |
| database | `aggregate`, `collections`, `listCollections`, `indexInformation`, `stats`, `watch`; `createCollection`, `createIndex`, `dropCollection`, `dropDatabase`, `renameCollection` | `db.read`; `db.migration` |
| client | `watch`; `bulkWrite` | `db.read`; `db.write` |
| session | `startTransaction`, `withTransaction` | `db.transaction` |
| `GridFSBucket` | `find`, `openDownloadStream`, `openDownloadStreamByName`; `openUploadStream`, `openUploadStreamWithId`, `delete`, `rename`; `drop` | `db.read`; `db.write`; `db.migration` |

A database's `command` and `runCursorCommand` run whatever they are handed, so
the plugin declines them, and `aburi explain` lists them as
`effects-plugin:mongodb:command`.

`derivedBy` ends in the collection's name where the source spells it, in the
file or in the module the collection is imported from, and in `*` where it does
not.

## Receivers

What the source declares places a receiver at `high`: a type
(`users: Collection<User>`, `db: Db`), a construction (`new MongoClient(url)`),
the call that gave it, awaited or not (`await MongoClient.connect(url)`), or
what an imported name holds (`import { users } from "./db"`).

Where it declares nothing, a name does, at `medium`: `db`, `database`, `client`,
`mongo` and `session` in a file that reaches the driver, if through a module it
imports, as `const db = getDb()` does; and `collection`, `coll`, `bulk` and
`bucket` only where the file, or the module the name is imported from, imports
the driver itself.

## Known limitations

- **An `aggregate` is a read**, also where its pipeline ends in `$out` or
  `$merge`.
- **What a cursor is given after the chain is not a clause.** `cursor.limit(10)`
  beside `const cursor = users.find(filter)` is not one of the `find`'s.
- **A collection a function of your own gives back is told by its name alone.**
  `const users = await usersCollection()` is not placed; `const collection =
  await usersCollection()` is, at `medium`.

## Install

```bash
pnpm add -D @aburi/effects-mongodb
```

## Usage

```ts
import { mongodbEffectsPlugin } from "@aburi/effects-mongodb"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-mongodb"] }
```

`aburi init` lists it for a workspace that depends on `mongodb`.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
