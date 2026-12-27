---
"@aburi/effects-knex": minor
"@aburi/effects-sequelize": minor
"@aburi/effects-messaging": minor
"@aburi/plugin-registry": minor
"@aburi/types": minor
"@aburi/core": minor
"@aburi/lang-typescript": minor
"@aburi/cli": minor
---

Three plugins read a query builder, an ORM and the message brokers whose calls were names with no effect: `@aburi/effects-knex` (a statement as one effect however many calls build it, raw SQL, transactions, schema changes, migrations and seeds), `@aburi/effects-sequelize` (models, instances and their associations, `query`, `transaction`, `sync` and a migration's `queryInterface`, through `sequelize-typescript` and `@nestjs/sequelize` too) and `@aburi/effects-messaging` (KafkaJS, `@confluentinc/kafka-javascript`, `amqplib` and `amqp-connection-manager`). Each records the keys a call is handed, so an update that loses a condition and a consumer that no longer acknowledges what it takes are logic changes. `aburi init` lists each for a workspace that depends on one of those packages.

An effects plugin is told what each call of a chain is handed at the chain's first call (`chainedArgs`), the package class a workspace class extends for a call on the class itself (`inheritedFrom` for `User.findAll()` beside `class User extends Model`), and what a name holds when the call that gives it is made on what a third module holds (`ImportEdge.values`). A call of a static method a workspace class declares is marked `workspaceMember`. A model of `@aburi/plugin-registry/library-calls` may say what a class's instances are (`instances`) and which members are called as the library's own functions (`calledMember`).
