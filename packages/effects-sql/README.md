# @aburi/effects-sql

SQL driver effect plugin for `@aburi/core`. Reads what a statement does off its
text, where the code hands it to a database driver with no ORM between, as the
core `db.read`, `db.write`, `db.transaction` and `db.migration` effects.

```ts
const client = await pool.connect()
await client.query("BEGIN")
// db.transaction `client.query`
await client.query("UPDATE accounts SET balance = balance - $1 WHERE id = $2", [amount, from])
// db.write `client.query`, clauses `update` and `where`
await client.query("COMMIT")
// what ends a transaction is no effect of its own
```

The clauses go into the IR beside the effect, so a `DELETE` that loses its
`WHERE` is a logic change in `aburi diff`. The statement itself is never in the
report.

## Drivers

| Package | Statements |
|---|---|
| `pg`, `pg-pool`, `@neondatabase/serverless` | a pool's or a client's `query`, handed a text or `{ text, values }` |
| `mysql2`, `mysql2/promise`, `mysql` | a pool's or a connection's `query` and `execute`, handed a text or `{ sql }`; `beginTransaction` |
| `postgres`, Neon's `neon(url)` | the template the tag is written on; `query`, `unsafe`, `file`; `begin`, `savepoint` and `transaction` |
| `better-sqlite3`, `sqlite3`, `sqlite`, Node.js's `node:sqlite` | a database's `exec`, `run`, `get`, `all`, `each`; `transaction` |
| a prepared statement of any | `run`, `get`, `all`, `each`, `iterate` and `execute`, by the text `prepare` was handed |

The text is a string, a template, or the `const` of the same file that holds
either, and `` SQL`…` `` of `sql-template-strings`, `sql-template-tag` and
`@nearform/sql` in a driver's `query`.

| First keyword | Effect |
|---|---|
| `select`, `values`, `table`, `show` | `db.read` |
| `insert`, `update`, `delete`, `merge`, `replace`, `upsert`, `truncate` | `db.write` |
| `create`, `alter`, `drop`, `rename` | `db.migration` |
| `begin`, `start transaction` | `db.transaction` |

`with`, `explain`, `call`, `copy`, `select … into`, a second statement in the
text, and a text the call does not spell say nothing certain. The plugin
declines such a call, and `aburi explain` lists it as
`effects-plugin:sql:statement`.

## Receivers

What the source declares places a receiver at `high`: a type
(`client: PoolClient`), a construction (`new Pool()`), the call that gave it,
awaited or not (`await pool.connect()`, `await mysql.createConnection(…)`), or
what an imported name holds (`import { pool } from "./db"`).

Where it declares nothing, a name does, at `medium`: `pool`, `client`, `conn`,
`connection`, `db`, `database`, `tx`, `trx`, `sql`, `sqlite`, a function named
for what it gives (`getPool().query(…)`), and one called `query` or `execute`
for one of your own around a driver's. That takes a file that reaches a driver,
if through a module it imports, and a text that reads as a statement. Nothing
placed by its name alone is declined, and nor is a `postgres` template that
nothing awaits, which may be a part of another.

## Known limitations

- **A statement is read where the call spells it.** One held by a `let`, a
  field or another module's `const`, or built by a function, is declined.
- **The table is not in the effect.** `Effect.target` is the callee, as for
  every plugin.
- **`pg-query-stream`, `pg-cursor` and `COPY` streams are not read.**

## Install

```bash
pnpm add -D @aburi/effects-sql
```

## Usage

```ts
import { sqlEffectsPlugin } from "@aburi/effects-sql"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-sql"] }
```

`aburi init` lists it for a workspace that depends on one of the packages above.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
