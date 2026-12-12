# @aburi/effects-kysely

Kysely effect plugin for `@aburi/core`. Classifies the statements Kysely builds
into core effect vocabulary, so the IR tells "reads the database" from
"writes the database" without rendering every builder call.

| Source shape | Effect |
|---|---|
| `<client>.selectFrom(…)` / `selectNoFrom(…)` | `db.read` |
| `<client>.insertInto(…)` / `updateTable(…)` / `deleteFrom(…)` / `replaceInto(…)` / `mergeInto(…)` | `db.write` |
| `<client>.transaction()` / `startTransaction()` | `db.transaction` |
| `<client>.schema.createTable(…)`, `alterTable`, `dropTable`, indexes, schemas, types and views | `db.migration` |
| `<client>.schema.refreshMaterializedView(…)` | `db.write` |
| `migrator.migrateToLatest()` / `migrateUp()` / `migrateDown()` / `migrateTo(…)` | `db.migration` |
| `` sql`…`.execute(db) ``, `sql.raw(…).execute(db)`, `CompiledQuery.raw(…)` | by the statement's first keyword |

## One effect per statement

A statement is classified at the call that opens its builder:
`db.selectFrom("person").selectAll().where(…).executeTakeFirst()` is one
`db.read`, at `db.selectFrom`. A statement built on a CTE, a schema prefix or a
plugin (`db.with(…).selectFrom(…)`, `db.withSchema("s").selectFrom(…)`) is read
past those calls to the client.

`derivedBy` keeps what the statement is about:
`effects-plugin:kysely:write:person` for `db.insertInto("person as p")`, the
alias dropped, and `*` where the table is not a string or a template.
`Effect.target` stays the callee, so an edit to the table alone changes no
effect.

## Which receivers

A client is placed by a type `kysely` exports (`Kysely<DB>`, `Transaction<DB>`,
`Migrator`), by what the module it is imported from makes
(`export const db = new Kysely<DB>(…)`, whatever the name), or by its name
(`db`, `trx`, `kysely`, …) in a file whose imports reach Kysely. In a file that
imports Kysely itself, any other receiver of these methods is classified at
`medium`.

Kysely's `transaction()` takes no argument. A `transaction(callback)` is
Drizzle's, Knex's or TypeORM's, and is left to them.

## Raw SQL

The `sql` tag builds whole statements and fragments alike, so only one run or
compiled in place is classified, by its first keyword: `select` reads,
`insert` / `update` / `delete` / `merge` / `truncate` … write, `create` /
`alter` / `drop` change the schema, and `begin` opens a transaction. A
statement the text does not settle (`with`, `explain`, a second statement, one a
substitution opens, a `sql.raw` handed a variable) is declined: the call stays
in `calls[]` and the IR's `stats.declinedCalls` lists it under
`effects-plugin:kysely:raw-sql`, which `aburi explain` shows under the Symbol's
`## Declined effects`.

## Install

```bash
pnpm add -D @aburi/effects-kysely
```

## Usage

```ts
import { kyselyEffectsPlugin } from "@aburi/effects-kysely"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-kysely"] }
```

`aburi init` lists it for a workspace that depends on `kysely`.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
