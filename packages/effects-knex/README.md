# @aburi/effects-knex

Knex effect plugin for `@aburi/core`. Classifies each statement built with Knex
into the core `db.read`, `db.write`, `db.transaction` and `db.migration` effects.

```ts
const db = knex({ client: "pg" })

await db("users").where({ team, active: true }).select("id", "email")
// db.read `db`, effects-plugin:knex:read:users
// clauses `select.email`, `select.id`, `where.active`, `where.team`
await db("users").where({ id }).update({ active: false })
// db.write `db`, effects-plugin:knex:write:users
// clauses `update.active`, `where.id`
```

The clauses go into the IR beside the effect, so an update that loses its
`where` is a logic change in `aburi diff`. They are the methods the statement is
built with and the columns each names, never values: a comparison by anything but
equality names its operator (`where.age.>=`), and a condition or a column the
source does not spell is `*`.

## Methods

A statement is one effect however many calls build it, on the first call of its
chain.

| Call | Effect |
|---|---|
| a chain with `insert`, `update`, `upsert`, `del`, `delete`, `truncate`, `increment` or `decrement`; `batchInsert` | `db.write` |
| any other chain that opens a table, `db("users")` or `db.select("id").from("users")` | `db.read` |
| `db.raw(…)`, `db.schema.raw(…)` | what its statement does |
| `db.transaction(…)`, `db.transactionProvider(…)`, `trx.savepoint(…)` | `db.transaction` |
| `db.schema.createTable(…)`, `alterTable`, `dropTable`, `renameTable`, `createView` and every other change of the schema, each its own | `db.migration` |
| `db.schema.hasTable(…)`, `hasColumn`; `refreshMaterializedView` | `db.read`; `db.write` |
| `db.migrate.latest(…)`, `up`, `down`, `rollback`; `status`, `list`, `currentVersion` | `db.migration`; `db.read` |
| `db.seed.run(…)` | `db.write` |

A chain that ends in `toSQL`, `toQuery` or `toString` spells its statement and
sends nothing, so it has no effect. Neither has one that only sets a statement
up, `db.withSchema("audit")` or `db.debug(true)`.

`derivedBy` ends in the table's name where the source spells it, without its
alias, and in `*` where it does not.

A statement of raw SQL is read off its text, by the statement's own clauses.
Where the source does not spell the text and the call is sent, the plugin
declines it, and `aburi explain` lists it as `effects-plugin:knex:raw-sql`.

A query held in a `const` has the effect where it is opened. What is chained on
the `const` afterwards is an effect of its own only where it makes another
statement of it: a write, another table or a `clone()`. A query that a module or
a class holds is run by the functions that go on with it, in the file or in one
that imports it, and has the effect there.

## Receivers

What the source declares places an instance at `high`: a type (`Knex`,
`Knex.Transaction`, `Knex.QueryBuilder`), the call that makes it (`knex(config)`),
in the file or in the module it is imported from, and what `await db.transaction()`
gives. What such an instance is called for is a query whatever either is named:
`q.update(row)` beside `const q = store("users")`.

A statement on a choice is read on each side of it, `(trx ?? db)("users")` and
`conn("users")` beside `const conn = trx ?? db`.

Where it declares nothing, a name does, at `medium`: `knex`, last in a name
(`readKnex`) or before a word for an instance (`knexClient`), in any file, since
frameworks hand an instance over with no import (`fastify.knex("users")`), and
`db`, `database`, `connection`, `conn`, `trx`, `tx`, `transaction`, `qb` and
`queryBuilder` in a file that reaches Knex.

## Known limitations

- **A query a function of your own opens is not placed.**
  `users().insert(user)` beside `const users = () => db("users")` has no effect
  there; opening the table has one in `users`.
- **A query a module or a class holds and a function sends as it is has no
  effect.** `await admins` beside `export const admins = db("users")` calls
  nothing; `await admins.select("id")` is read.
- **What a transaction hands its callback goes by its name.** `trx` and `tx` are
  read, `t` is not.
- **A list of columns is not spelled.** `select(["id", "email"])` has the clause
  `select.*`.
- **What follows `.or` or `.not` read as a property is no clause.** The table and
  the clauses before it are kept: `db("users").where(a).or.where(b)`.

## Install

```bash
pnpm add -D @aburi/effects-knex
```

## Usage

```ts
import { knexEffectsPlugin } from "@aburi/effects-knex"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-knex"] }
```

`aburi init` lists it for a workspace that depends on `knex`.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
