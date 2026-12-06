# @aburi/effects-mongoose

Mongoose effect plugin for `@aburi/core`. Classifies what a Mongoose 6 to 9 call
sends to MongoDB into the core `db.read`, `db.write`, `db.transaction` and
`db.migration` effects, so a NestJS service that writes through an injected
model, or an Express route that saves a document, shows it, and its callers get
the effect by propagation.

## Receivers

A receiver is placed by what the source says it is, read in this order. Its
declared type, what an import binds and what an imported name holds decide
alone; the call it is the result of places it where Mongoose makes it, and its
name only where nothing before it does.

| Placed by | Example |
|---|---|
| a type `mongoose` exports | `this.catModel.find()` beside `@InjectModel(Cat.name) private catModel: Model<Cat>`; `HydratedDocument`, `Query`, `Aggregate`, `Connection`, `ClientSession`, … |
| a class of your own that extends one | `this.find()` in `class CatModel extends Model` |
| the model a name it is constructed from holds | `user.save()` beside `const user = new User(input)`, where `./models` writes `export const User = mongoose.model("User", schema)` |
| the module itself | `mongoose.connection.transaction(…)`, `mongoose.models.Cat.find()`, `syncIndexes()` imported from `mongoose` |
| the call it is the result of | `mongoose.model("Cat").find()`, `conn.transaction(…)` beside `const conn = mongoose.createConnection(uri)` |
| what an imported name holds | `User.findById(id)` beside `import { User } from "./models"` |
| its name, where the file reaches Mongoose | `catModel`, `this.model`, `session`, `connection`, `doc`, `document`; `createdCat` or `cat` beside an import of `Cat` from a schema or model module that imports Mongoose (`./schemas/cat.schema`, `../models`), or of `CatDocument`, `CatSchema` or `CatSchemaClass` from any module that does; that `Cat` itself, where no value is read for it; a type of your own named the same way (`CatDocument`) |

A name places the receiver at `medium`; everything else is `high`, and `medium`
through a computed member or with more arguments than the method takes in any
of Mongoose 6 to 9.

A call that gives back another receiver carries the role on, along the chain and
along the `const` that holds its result: a model's `find`, `where` and the other
query statics give a query, each of a query's builders (`sort`, `limit`, `lean`,
`populate`, …) gives it back, `aggregate` gives an aggregation, a connection's
`model` and `models` give a model.

```ts
return this.catModel.find({ owner }).sort({ name: 1 }).exec()
// db.read `this.catModel.find`, effects-plugin:mongoose:read; `sort` and `exec` stay in calls[]
```

A receiver its type places as anything else is left alone, whatever it is
called: `this.cache.delete(key)` beside `cache: Map<…>` is not a document. A
`session` imported from another package is not a Mongoose session, a plural
(`cats.find((cat) => …)`) is an array, not a `Cat` document, and
`catsService.remove(id)` beside an import of `CatsService` is a service's. A name
read two ways is what has the method: `createdSession.save()` beside an import of a
`Session` schema saves a document.

## Methods

| Receiver | Method | Effect |
|---|---|---|
| model | `find`, `findOne`, `findById`, `countDocuments`, `estimatedDocumentCount`, `distinct`, `exists`, `$where`, `findAndCount`, `aggregate`, `populate`, `watch`, `listIndexes`, `listSearchIndexes`, `diffIndexes`, Mongoose 6's `count` | `db.read` |
| model | `create`, `insertMany`, `insertOne`, `bulkWrite`, `bulkSave`, `updateOne`, `updateMany`, `replaceOne`, `findOneAndUpdate`, `findByIdAndUpdate`, `findOneAndReplace`, `findOneAndDelete`, `findByIdAndDelete`, `deleteOne`, `deleteMany`, Mongoose 6's `update`, `remove`, `findOneAndRemove`, `findByIdAndRemove` | `db.write` |
| model | `init`, `createCollection`, `createIndexes`, `ensureIndexes`, `syncIndexes`, `cleanIndexes`, the search indexes' `create…`, `update…` and `drop…` | `db.migration` |
| query | the operation it is changed to (`User.where("age").gte(21).deleteMany()`); `findAndCount` | as the model's; `db.read` |
| aggregation | `out` | `db.write` |
| document | `save`, `$save`, `deleteOne`, `updateOne`, `replaceOne`, Mongoose 6's `remove` and `update`; `populate` | `db.write`; `db.read` |
| connection | `transaction`; `listCollections`, `listDatabases`, `watch`, `aggregate`; `bulkWrite`; `createCollection(s)`, `dropCollection`, `dropDatabase`, `syncIndexes` | `db.transaction`; `db.read`; `db.write`; `db.migration` |
| session | `withTransaction`, `startTransaction` | `db.transaction` |
| `mongoose` | `syncIndexes` | `db.migration` |

`derivedBy` is `effects-plugin:mongoose:read`, `:write`, `:tx` or `:migration`.
`commitTransaction`, `abortTransaction`, `startSession`, `connect`, a document's
`set`, `markModified` and `validate`, and a query's own `exec` and `then` send
nothing of their own and are left in `calls[]`, as are a `transaction` or
`withTransaction` with no callback and a model's `findAndCount` with no options.

## Known limitations

- **An operation is read where the source names it.** `User.where({ active: true })`
  alone runs a find once it is awaited, with no call that says so, and stays in
  `calls[]`; a query's `exists` is the `$exists` condition, not a read.
- **The collection is not in the effect.** `Effect.target` is the callee
  (`this.catModel.find`), as for every plugin; the name a model is made with
  (`mongoose.model("Cat", schema)`, `@InjectModel(Cat.name)`) reaches the plugin
  nowhere.
- **A document an awaited call gives back is placed by its name alone.**
  `const user = await User.findOne(…)` followed by `user.save()` is `medium`,
  through the import of `User`; a name that matches no model the file imports,
  such as `const found = await User.findOne(…)`, is not placed.
- **`this` in a schema's statics and methods is not placed.**
  `schema.statics.findByEmail = function (email) { return this.findOne({ email }) }`
  is a function no class declares, so nothing says what `this` is.
- **A model a CommonJS barrel passes on is not followed.**
  `const { User } = require("../models")`, where `models/index.js` writes
  `module.exports.User = require("./user.model")`, is not read as the model: the
  barrel's assignment is no re-export the scan follows. A model required from
  its own module (`require("../models/user.model")`) is.
- **The MongoDB driver underneath is not read:** `Model.collection`,
  `connection.db` and `connection.collection(…)`.

## Install

```bash
pnpm add -D @aburi/effects-mongoose
```

## Usage

```ts
import { mongooseEffectsPlugin } from "@aburi/effects-mongoose"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-mongoose"] }
```

`aburi init` lists it for a workspace that depends on `mongoose` or
`@nestjs/mongoose`.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
