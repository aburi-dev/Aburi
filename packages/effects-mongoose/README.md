# @aburi/effects-mongoose

Mongoose effect plugin for `@aburi/core`. Classifies what a Mongoose 6 to 9 call
sends to MongoDB into the core `db.read`, `db.write`, `db.transaction` and
`db.migration` effects, so a NestJS service that writes through an injected
model, or an Express route that saves a document, shows it, and its callers get
the effect by propagation. Models and documents Typegoose (`@typegoose/typegoose`)
makes and types are read as Mongoose's.

## Receivers

A receiver is placed by what the source says it is, read in this order. Its
declared type, what an import binds and what an imported name holds decide
alone; the call it is the result of places it where Mongoose makes it, and its
name only where nothing before it does.

| Placed by | Example |
|---|---|
| a type `mongoose` or Typegoose exports | `this.catModel.find()` beside `@InjectModel(Cat.name) private catModel: Model<Cat>`; `HydratedDocument`, `Query`, `Aggregate`, `Connection`, `ClientSession`, …; Typegoose's `ReturnModelType` and `DocumentType` |
| a class of your own that extends one | `this.find()` in `class CatModel extends Model` |
| the model a name it is constructed from holds | `user.save()` beside `const user = new User(input)`, where `./models` writes `export const User = mongoose.model("User", schema)`; `kitty.save()` beside `const kitty = new Cat({ name })` and `const Cat = mongoose.model("Cat", schema)` in the same file |
| the module itself | `mongoose.connection.transaction(…)`, `mongoose.models.Cat.find()`, `syncIndexes()` imported from `mongoose`, the `mongoose` Typegoose passes on |
| the call it is the result of | `mongoose.model("Cat").find()`, `conn.transaction(…)` beside `const conn = mongoose.createConnection(uri)`, Typegoose's `getModelForClass(User)` |
| what an imported name holds | `User.findById(id)` beside `import { User } from "./models"`; `UserModel.findOne(…)` beside an import of `UserModel`, whose module writes `export const UserModel = getModelForClass(User)` |
| its name | `catModel`, `this.model`, `session`, `connection`, `doc`, `document`, in a file that imports Mongoose itself, or imported from a module that does; `createdCat` or `cat` beside an import of `Cat` from a schema or model module that imports Mongoose (`./schemas/cat.schema`, `../models`), or of `CatDocument`, `CatSchema` or `CatSchemaClass` from any module that does; that `Cat` itself, where no value is read for it; a type such a module declares, named the same way (`CatDocument`) |

A name places the receiver at `medium`; everything else is `high`, and `medium`
through a computed member or with more arguments than the method takes in any
of Mongoose 6 to 9. A name also places an instance of a model whose value the
scan cannot read: `doc.save()` beside `let doc = new Cat(input)`, where `Cat` is
a `var`, `mongoose.models.Cat || mongoose.model("Cat", schema)`, a model a
connection of the file's makes, or what a CommonJS module assigns its exports.

A call that gives back another receiver carries the role on, along the chain and
along the `const` that holds its result: a model's `find`, `where` and the other
query statics give a query, each of a query's builders (`sort`, `limit`, `lean`,
`populate`, …) gives it back, `aggregate` gives an aggregation, a connection's
`model` and `models` give a model. A query changed to another operation further
down its chain runs that one instead, so only that one is classified.

```ts
return this.catModel.find({ owner }).sort({ name: 1 }).exec()
// db.read `this.catModel.find`, effects-plugin:mongoose:read; `sort` and `exec` stay in calls[]
const total = await this.catModel.find({ owner }).countDocuments()
// db.read `this.catModel.find.countDocuments`; `find` stays in calls[]
```

A receiver its type places as anything else is left alone, whatever it is
called: `this.cache.delete(key)` beside `cache: Map<…>` is not a document, and
neither is `doc` beside `let doc = new Report()` and a class `Report` of your own
or another package's. A
`session` imported from another package is not a Mongoose session, a plural
(`cats.find((cat) => …)`) is an array, not a `Cat` document, and
`catsService.remove(id)` beside an import of `CatsService` is a service's. A file
that reaches Mongoose only through a schema module it imports places nothing by
the names Mongoose gives: `doc.save()` beside `PDFDocument.create()` from
`pdf-lib` and `vm.update(…)` beside `vm: ViewModel` of your own are left alone. A
name read two ways is what has the method: `createdSession.save()` beside an
import of a `Session` schema saves a document.

## Methods

| Receiver | Method | Effect |
|---|---|---|
| model | `find`, `findOne`, `findById`, `countDocuments`, `estimatedDocumentCount`, `distinct`, `exists`, `$where`, `findAndCount`, `aggregate`, `populate`, `watch`, `listIndexes`, `listSearchIndexes`, `diffIndexes`, Mongoose 6's and 7's `count` | `db.read` |
| model | `create`, `insertMany`, `insertOne`, `bulkWrite`, `bulkSave`, `updateOne`, `updateMany`, `replaceOne`, `findOneAndUpdate`, `findByIdAndUpdate`, `findOneAndReplace`, `findOneAndDelete`, `findByIdAndDelete`, `deleteOne`, `deleteMany`, Mongoose 6's `update` and `remove`, 6's and 7's `findOneAndRemove` and `findByIdAndRemove` | `db.write` |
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
- **A query a `const` holds and changes later is counted twice.**
  `const q = User.find(filter)` and then `q.countDocuments()` report the read at
  `find` and at `countDocuments`: what the plugin reads of a chain ends at the
  `const`.
- **An entity's name is a document wherever nothing says otherwise.**
  `job.remove()` over a BullMQ job, in a file that imports a `Job` model from its
  schema module, reads as a document's write.
- **A type the file declares itself places nothing.** `cat.save()` beside
  `cat: CatDocument` and a `type CatDocument = HydratedDocument<Cat>` of the same
  file stays in `calls[]`; imported from the schema module, the type is placed.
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

`aburi init` lists it for a workspace that depends on `mongoose`,
`@nestjs/mongoose` or `@typegoose/typegoose`.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
