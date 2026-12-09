---
"@aburi/effects-mongoose": minor
"@aburi/types": minor
"@aburi/core": minor
"@aburi/lang-typescript": minor
"@aburi/plugin-registry": minor
"@aburi/effects-typeorm": patch
"@aburi/cli": minor
---

New package `@aburi/effects-mongoose` classifies what Mongoose 6 to 9 sends to MongoDB as `db.read`, `db.write`, `db.transaction` and `db.migration`: a model's queries, writes and index syncs, a query changed to another operation along its chain, a document's `save`, `deleteOne` and `updateOne`, a connection's `transaction` and a session's `withTransaction`. A receiver is placed by the type it is declared with (`Model<Cat>` injected by `@nestjs/mongoose`, `HydratedDocument`, `Connection`, `ClientSession`, Typegoose's `ReturnModelType` and `DocumentType`), the module (`mongoose.connection`, `mongoose.models.Cat`), the call that made it (`mongoose.model("Cat")`, `mongoose.createConnection(uri)`, Typegoose's `getModelForClass(User)`), or what a name imported from a workspace module holds (`export const User = mongoose.model("User", schema)`), and an instance by the model it is constructed from (`new User(input)`), whether that model is imported or made in the same file. Failing those, a receiver is placed at `medium` by a name that says what it is: `catModel`, `session` or `doc` in a file that imports Mongoose, or imported from a module that does, and `createdCat` beside an import of `Cat` from a module that imports Mongoose. A query changed to another operation further down its chain (`User.find(filter).countDocuments()`) is classified at that operation alone. `aburi init` now writes it for a workspace that depends on `mongoose`, `@nestjs/mongoose` or `@typegoose/typegoose`.

The scan now sets `ImportEdge.values` for the name a call's receiver is declared with (`CallCandidate.receiverType`), so `user.save()` beside `const user = new User(input)` sees what the module `User` is imported from holds in it. A receiver declared with a variable of the file's own gets what that variable holds as `CallCandidate.receiverTypeValue`, which the scan writes and a language plugin's own is dropped from.

`@aburi/lang-typescript` sets `CallCandidate.chainedCalls`, the members called in place on what a call gives back, one after another down its chain, read through parentheses, type assertions, non-null assertions and optional calls.

`@aburi/plugin-registry/plugin-input` exports `importBindingsOf`, the names a named or default import binds beside the names its module exports them under, which gives nothing for a dynamic import, and `DatabaseEffect`, `DatabaseMethod` and `databaseDerivedBy`, which `@aburi/effects-typeorm` and `@aburi/effects-mongoose` now share for their method tables and their `derivedBy` tags.
