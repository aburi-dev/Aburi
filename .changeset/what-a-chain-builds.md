---
"@aburi/effects-knex": minor
"@aburi/effects-sequelize": minor
"@aburi/effects-messaging": minor
"@aburi/effects-sql": patch
"@aburi/plugin-registry": minor
"@aburi/types": minor
"@aburi/core": minor
"@aburi/lang-typescript": minor
"@aburi/cli": minor
---

Three plugins read a query builder, an ORM and the message brokers whose calls were names with no effect: `@aburi/effects-knex` (a statement as one effect however many calls build it, raw SQL, transactions, schema changes, migrations and seeds), `@aburi/effects-sequelize` (models, instances and their associations, `query`, `transaction`, `sync` and a migration's `queryInterface`, through `sequelize-typescript` and `@nestjs/sequelize` too) and `@aburi/effects-messaging` (KafkaJS, `@confluentinc/kafka-javascript`, `amqplib` and `amqp-connection-manager`). Each records the keys a call is handed, so an update that loses a condition and a consumer that no longer acknowledges what it takes are logic changes. `aburi init` lists each for a workspace that depends on one of those packages.

An effects plugin is told what each call of a chain is handed at the chain's first call (`chainedArgs`), the package class a workspace class extends for a call on the class itself (`inheritedFrom` for `User.findAll()` beside `class User extends Model`), and what a name holds when the call that gives it is made on what a third module holds (`ImportEdge.values`). It is told as well whether a function encloses a call (`inFunction`), whether an `await` waits on the end of its chain (`chainInAwait`), what the call that made a receiver is itself a call of (`calleeType`, `calleeCall` and `calleeAwaitedCall` of a `CallSiteRef`), what an imported name holds when calling a value of the workspace's gave it (`ImportEdge.results`), and which workspace classes in reach have an instance method of the name called (`methodOf`). A call of a static method a workspace class declares or inherits is marked `workspaceMember`, and one of a method only its instances have no longer is. Marked too are calls of a function a CommonJS module assigns to its exports, of one an object literal holds by its name (`export const billing = { charge }`) and of a class's static field.

A call made on a choice between two values, `(trx ?? db)("users")` or `conn("users")` beside `const conn = trx ?? db`, is put to the effects plugins on each side of the choice in turn, so a function that joins a transaction it may be handed keeps its effects, whatever the library. A language plugin says what each side is in `CallCandidate.choices`, what an object literal gives its members in `SymbolCandidate.valueMembers`, and what a class gives itself in `staticMembers`.

What is made on a module `require` loads is read as on one `import` brings in: `connection` beside `const mongoose = require("mongoose")` and `const connection = mongoose.createConnection(uri)` is Mongoose's by what makes it, no longer by its name alone.

A model of `@aburi/plugin-registry/library-calls` may say what a class's instances are (`instances`), what calling one of the library's objects gives (`results`) and which members are called as the library's own functions (`calledMember`). `readStatementMember` of `@aburi/plugin-registry/statements` reads the raw SQL an object argument holds, and `namesInstanceOf` of `@aburi/plugin-registry/plugin-input` tells a name for an instance of a library (`readKnex`, `knexClient`) from one that only mentions it (`knexLogger`).
