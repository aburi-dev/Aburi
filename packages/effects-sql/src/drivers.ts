import type { LibraryModel } from "@aburi/plugin-registry/library-calls"
import { type ImportGate, identifierWords } from "@aburi/plugin-registry/plugin-input"

/**
 * What an object of a driver is:
 * - `driver`: the module, whose members make the rest.
 * - `connection`: a pool, a client or a connection of a server's, whose `query` sends a statement.
 * - `database`: an open SQLite file, whose methods run one or prepare it.
 * - `prepared`: a statement already handed over, which its `run` or `get` runs.
 * - `tag`: a function that sends the template it is tagged on.
 * - `handle`: any of them, as far as a name such as `db` says.
 */
export type SqlRole = "driver" | "connection" | "database" | "prepared" | "tag" | "handle"

/** What a method of a driver's object does with the database. */
export type SqlCall =
  /** Sends the statement it is handed. */
  | "statement"
  /** The same, where the text may as well be a fragment of the statement another call sends. */
  | "fragment"
  /** Runs the statement its receiver was prepared from. */
  | "prepared"
  /** Opens a transaction, or runs a function in one. */
  | "transaction"

const CONNECTION_CALLS = {
  query: "statement",
  execute: "statement",
  beginTransaction: "transaction",
} as const satisfies Record<string, SqlCall>

const DATABASE_CALLS = {
  exec: "statement",
  run: "statement",
  get: "statement",
  all: "statement",
  each: "statement",
  transaction: "transaction",
} as const satisfies Record<string, SqlCall>

const TAG_CALLS = {
  query: "statement",
  file: "statement",
  unsafe: "fragment",
  begin: "transaction",
  savepoint: "transaction",
  transaction: "transaction",
} as const satisfies Record<string, SqlCall>

const CALLS: Readonly<Record<SqlRole, Readonly<Record<string, SqlCall>>>> = {
  driver: {},
  connection: CONNECTION_CALLS,
  database: DATABASE_CALLS,
  prepared: {
    run: "prepared",
    get: "prepared",
    all: "prepared",
    each: "prepared",
    iterate: "prepared",
    execute: "prepared",
  },
  tag: TAG_CALLS,
  handle: { ...DATABASE_CALLS, ...TAG_CALLS, ...CONNECTION_CALLS },
}

export function sqlCallOf(role: SqlRole, method: string): SqlCall | null {
  const calls = CALLS[role]
  return Object.hasOwn(calls, method) ? (calls[method] ?? null) : null
}

/** The methods a prepared statement is set up with, each giving the statement back. */
const PREPARED_SETTINGS = ["bind", "expand", "pluck", "raw", "safeIntegers"] as const

/** What each object's members hold or give back, beside the calls above. */
const GIVES: Readonly<Record<SqlRole, Readonly<Record<string, SqlRole>>>> = {
  driver: {
    default: "driver",
    // sqlite3's `verbose()` and pg's `native` are the module over again.
    verbose: "driver",
    cached: "driver",
    native: "driver",
    Client: "connection",
    ClientBase: "connection",
    Connection: "connection",
    Pool: "connection",
    PoolClient: "connection",
    PoolCluster: "connection",
    PoolConnection: "connection",
    PoolNamespace: "connection",
    createConnection: "connection",
    createPool: "connection",
    createPoolCluster: "connection",
    Database: "database",
    DatabaseSync: "database",
    open: "database",
    Statement: "prepared",
    StatementSync: "prepared",
    PreparedStatementInfo: "prepared",
    NeonQueryFunction: "tag",
    neon: "tag",
  },
  connection: {
    connect: "connection",
    getConnection: "connection",
    of: "connection",
    promise: "connection",
    prepare: "prepared",
  },
  // better-sqlite3's module is its `Database` class, which carries the types as members.
  database: {
    default: "database",
    Database: "database",
    Statement: "prepared",
    prepare: "prepared",
  },
  prepared: Object.fromEntries(PREPARED_SETTINGS.map((name) => [name, "prepared"])),
  // postgres's module is the function that makes a tag.
  tag: {
    default: "tag",
    Sql: "tag",
    TransactionSql: "tag",
    ReservedSql: "tag",
    reserve: "tag",
  },
  handle: {
    connect: "connection",
    getConnection: "connection",
    prepare: "prepared",
    reserve: "tag",
  },
}

const ROLES = ["driver", "connection", "database", "prepared", "tag", "handle"] as const

function membersOf(role: SqlRole): Readonly<Record<string, SqlRole | null>> {
  const calls = Object.keys(CALLS[role]).map((method): [string, null] => [method, null])
  return { ...Object.fromEntries(calls), ...GIVES[role] }
}

const MODULES: ReadonlyMap<string, SqlRole> = new Map([
  ["pg", "driver"],
  ["pg-pool", "connection"],
  ["@neondatabase/serverless", "driver"],
  ["postgres", "tag"],
  ["mysql2", "driver"],
  ["mysql2/promise", "driver"],
  ["mysql", "driver"],
  ["better-sqlite3", "database"],
  ["sqlite3", "driver"],
  ["sqlite", "driver"],
  ["node:sqlite", "driver"],
])

/** The npm packages the plugin reads statements through, beside the runtime's own `node:sqlite`. */
export const SQL_DRIVER_PACKAGES_LIST: readonly string[] = [...MODULES.keys()].filter(
  (name) => name !== "mysql2/promise" && !name.startsWith("node:"),
)

const NAMED: ReadonlyMap<string, SqlRole> = new Map([
  ["client", "connection"],
  ["conn", "connection"],
  ["connection", "connection"],
  ["mysql", "connection"],
  ["pg", "connection"],
  ["pool", "connection"],
  ["postgres", "connection"],
  ["database", "handle"],
  // A function of the workspace's own around a driver's, `query("select 1")`.
  ["execute", "handle"],
  ["query", "handle"],
  ["db", "handle"],
  ["sqlite", "handle"],
  ["trx", "handle"],
  ["tx", "handle"],
  ["sql", "tag"],
])

// A name is taken for a driver's object only together with a statement it is handed, or a
// transaction, so any file that reaches a driver will do.
const ANY_GATE: ReadonlySet<ImportGate> = new Set<ImportGate>(["direct", "bound", "reached"])

export const SQL_DRIVERS: LibraryModel<SqlRole> = {
  module: (source) => MODULES.get(source) ?? null,
  members: Object.fromEntries(ROLES.map((role) => [role, membersOf(role)])) as {
    [R in SqlRole]: Readonly<Record<string, SqlRole | null>>
  },
  named: (name) => NAMED.get(identifierWords(name).at(-1) ?? "") ?? null,
  gates: () => ANY_GATE,
}

/** The packages whose tag builds a statement for a driver's `query`: `` pool.query(SQL`…`) ``. */
export const STATEMENT_BUILDERS: ReadonlySet<string> = new Set([
  "@nearform/sql",
  "sql-template-strings",
  "sql-template-tag",
])
