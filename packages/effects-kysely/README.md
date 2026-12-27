# @aburi/effects-kysely

Kysely effect plugin for `@aburi/core`. Classifies the statements Kysely builds
into core effect vocabulary, so the IR tells "reads the database" from
"writes the database" without rendering every builder call.

| Source shape | Effect |
|---|---|
| `<client>.selectFrom(…)` / `selectNoFrom(…)` | `db.read` |
| `<client>.insertInto(…)` / `updateTable(…)` / `deleteFrom(…)` / `replaceInto(…)` / `mergeInto(…)` | `db.write` |
| `<client>.transaction()` / `startTransaction()` | `db.transaction` |
| `<client>.schema.createTable(…)`, `alterTable`, `dropTable`, indexes, schemas, types and views, on a `schema` held apart too | `db.migration` |
| `<client>.schema.refreshMaterializedView(…)` | `db.write` |
| `migrator.migrateToLatest()` / `migrateUp()` / `migrateDown()` / `migrateTo(…)` | `db.migration` |
| `` sql`…`.execute(db) ``, `sql.raw(…).execute(db)`, `CompiledQuery.raw(…)` | by the statement's first keyword |

## One effect per statement

A statement is classified at the call that opens its builder:
`db.selectFrom("person").selectAll().where(…).executeTakeFirst()` is one
`db.read`, at `db.selectFrom`. A statement built on a CTE, a schema prefix or a
plugin (`db.with(…).selectFrom(…)`, `db.withSchema("s").selectFrom(…)`, or a
`const` holding `db.withSchema("s")`) is read past those calls to the client,
and the statement a CTE's callback builds is one of its own:
`db.with("gone", (qb) => qb.deleteFrom("person").returningAll())` writes.

`derivedBy` keeps what the statement is about:
`effects-plugin:kysely:write:person` for `db.insertInto("person as p")`, the
alias dropped, and `*` where the table is not a string or a template.
`Effect.target` stays the callee, so an edit to the table alone changes no
effect.

`clauses` names the methods chained on the statement that decide which rows and
columns it reads or writes, each as often as it is chained, so the diff reports a
statement that lost its `where` as a change of its effect:
`db.deleteFrom("person").where("id", "=", id)` names `where`, and a raw statement
its keywords. Which column a `where` compares is not in the callee, so an edit
inside one moves `syntax` alone.

## Which receivers

A client is placed by a type `kysely` exports (`Kysely<DB>`, `Transaction<DB>`,
`ReadonlyKysely<DB>`, `SchemaModule`, `Migrator`), by what the module it is
imported from makes (`export const db = new Kysely<DB>(…)`, whatever the name),
or by its name (`db`, `trx`, `kysely`, …) in a file whose imports reach Kysely.
Any other receiver is classified at `medium`: in a file that imports Kysely
itself, and in one that reaches it through a module it imports, a parameter, a
local or `this.<field>`.

Kysely's `transaction()` and `startTransaction()` take no argument, so a
`transaction(callback)` is Drizzle's, Knex's or TypeORM's. Knex's, Sequelize's,
TypeORM's `QueryRunner` and MongoDB's `ClientSession` open one with no argument
too, so a transaction needs a type, a value or a name to be Kysely's, and one
whose receiver another package's type declares is left alone.

## Raw SQL

The `sql` tag builds whole statements and fragments alike, so only one run or
compiled in place is classified, by its first keyword: `select` reads,
`insert` / `update` / `delete` / `merge` / `truncate` … write, `create` /
`alter` / `drop` change the schema, and `begin` opens a transaction. A
statement the text does not settle (`with`, `explain`, a second statement, one a
substitution opens, a `sql.raw` handed a name no `const` of the file binds to a text, one run off a
`const`) is
declined; quoted text and `$$` bodies are skipped first. The call stays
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
