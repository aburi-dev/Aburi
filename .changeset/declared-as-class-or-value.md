---
"@aburi/core": minor
"@aburi/types": minor
"@aburi/effects-mongoose": patch
"@aburi/effects-trpc": patch
---

An effect plugin is told what the workspace declares a receiver's type as. `CallCandidate.receiverTypeDeclaration`, and `receiverRootTypeDeclaration` for the type of what the receiver is a member of, is `class`, `type` or `value`, set by the scan, and `@aburi/types` exports it as `TypeDeclaration`.

- `effects-mongoose` places `doc.save()` beside `let doc = new Cat(input)` by its name, at `medium`, where `Cat` names a value the scan cannot read: a `var` holding `mongoose.model(…)`, `mongoose.models.Cat || mongoose.model(…)`, a model a connection of the file's makes, or one a CommonJS module assigns its exports. An instance of a class, your own or another package's, is left alone.
- `effects-trpc` no longer takes a class of your own for the client because its module imports a tRPC package: `this.session.user$.subscribe(…)` beside `session: Session`, whose module imports `TRPCClientError`, is not a `network.rpc`. A client the class holds under a name with a word `trpc` or `client` still is.
- A call of a member a class gives a value that is no method (`insert = raw.insert.bind(raw)`) is handed to the effect plugins where the class extends another, as it was where it extends none.
