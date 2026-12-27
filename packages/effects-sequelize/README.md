# @aburi/effects-sequelize

Sequelize effect plugin for `@aburi/core`. Classifies what a call of a model,
an instance, a connection or a query interface sends into the core `db.read`,
`db.write`, `db.transaction` and `db.migration` effects. It reads `sequelize`,
`@sequelize/core`, `sequelize-typescript` and `@nestjs/sequelize`.

```ts
class User extends Model {}

await User.findAll({ where: { team, active: true }, limit: 10 })
// db.read `User.findAll`, effects-plugin:sequelize:read
// clauses `limit`, `where.active`, `where.team`
await User.update({ active: false }, { where: { id } })
// db.write `User.update`, effects-plugin:sequelize:write
// clauses `values.active`, `where.id`
```

The clauses go into the IR beside the effect, so an update that loses a
condition is a logic change in `aburi diff`. They are keys and never values.

## Methods

| Receiver | Method | Effect |
|---|---|---|
| model | `findAll`, `findOne`, `findByPk`, `findAndCountAll`, `findOrBuild`, `count`, `max`, `min`, `sum`, `aggregate`, `describe` | `db.read` |
| model | `create`, `bulkCreate`, `update`, `upsert`, `destroy`, `restore`, `truncate`, `increment`, `decrement`, `findOrCreate`, `findCreateFind` | `db.write` |
| model | `sync`, `drop`, `dropSchema` | `db.migration` |
| instance | `reload` | `db.read` |
| instance | `save`, `update`, `destroy`, `restore`, `increment`, `decrement` | `db.write` |
| instance | an association's `getOrders`, `countOrders`, `hasOrder`, and sequelize-typescript's `$get`, `$count`, `$has` | `db.read` |
| instance | an association's `setOrders`, `addOrder`, `createOrder`, `removeOrder`, and `$set`, `$add`, `$create`, `$remove` | `db.write` |
| connection | `query`, `queryRaw` | what its statement does |
| connection | `transaction`, `startUnmanagedTransaction` | `db.transaction` |
| connection | `databaseVersion`, `fetchDatabaseVersion`, `showAllSchemas`; `truncate`, `destroyAll` | `db.read`; `db.write` |
| connection | `sync`, `drop`, `createSchema`, `dropSchema`, `dropAllSchemas` | `db.migration` |
| query interface | `createTable`, `addColumn`, `addIndex`, `renameTable` and every other change of the schema | `db.migration` |
| query interface | `bulkInsert`, `bulkUpdate`, `bulkDelete`, `insert`, `update`, `upsert`, `delete`, `truncate`, `increment`, `decrement` | `db.write` |
| query interface | `select`, `rawSelect`, `describeTable`, `tableExists`, `showIndex`, `showConstraint`, `showConstraints`, `showAllTables`, `showAllSchemas`, `listTables`, `listSchemas`, `listDatabases`, `getForeignKeysForTables`, `getForeignKeyReferencesForTable`, `databaseVersion`, `fetchDatabaseVersion` | `db.read` |
| query interface | `startTransaction` | `db.transaction` |

`derivedBy` ends in the table's name for a method of the query interface that
is handed one (`effects-plugin:sequelize:migration:users`), and in `*` where the
source does not spell it.

`sequelize.query(…)` is read off its text, by the statement's own clauses: a
string, a template, `{ query: "…" }`, `` sql`…` `` or `literal("…")`. Where the
source does not spell the text the plugin declines the call, and `aburi explain`
lists it as `effects-plugin:sequelize:raw-sql`.

## Receivers

What the source declares places a receiver at `high`:

- a class that extends `Model`, through a class of your own too, and its
  instances: `User.findAll()`, `this.findAll()` and `super.findAll()` in a static
  method, `user.save()` beside `user: User` or `const user = new User(input)`.
- what `sequelize.define(…)` gives, in the file or in the module it is imported
  from, whichever module makes the connection.
- a type: `ModelStatic<User>`, `QueryInterface`, `Sequelize`, and
  `HasManyGetAssociationsMixin<Order>` for a method a class declares.

Where it declares nothing, a name does, at `medium`:

- a class's name, `User` or `db.User`, where the file or the module it is
  imported from imports Sequelize; a method no other library is likely to have
  (`findAll`, `findByPk`, `findOrCreate`, `bulkCreate`, …) is read wherever the
  file reaches Sequelize.
- a name that ends in `Model`, `models`, `sequelize`, `db`, `database` or
  `connection`, and one that ends in `Repository` for the same few methods.
- what `User.findByPk(id)` gives, and a name that ends in an imported model's:
  `req.user.save()` beside `import { User } from "./models"`. An association's
  method is then read only where something waits for it, and never where the
  model's own class declares it (`user.createToken()`).
- `queryInterface`, in any file: a migration is handed it with no import.

## Known limitations

- **The rows of a list are not placed.** `row.destroy()` in
  `for (const row of await User.findAll())` has no effect, unless `row` is named
  after its model.
- **A field declared `typeof User` goes by its name.** `userModel` is read,
  `users` is not.
- **A row written in a list is not spelled.** `bulkCreate([{ name }])` has the
  clause `values.*`.
- **A condition under an operator is not spelled.** `{ [Op.or]: […] }` is
  `where.*`.

## Install

```bash
pnpm add -D @aburi/effects-sequelize
```

## Usage

```ts
import { sequelizeEffectsPlugin } from "@aburi/effects-sequelize"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-sequelize"] }
```

`aburi init` lists it for a workspace that depends on one of the packages above.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
