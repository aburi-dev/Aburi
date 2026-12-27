import { EMITTER_METHODS } from "@aburi/plugin-registry/plugin-input"

/** What a method's arguments say of what its statement asks for. */
export type Asks =
  /** The first names a column or a table, or holds columns as its keys. */
  | "first"
  /** The same, with an operator between the column and what it is held against. */
  | "condition"
  /** Each names a column. */
  | "each"
  /** The call alone is what is asked. */
  | "call"
  /** Nothing: the method names the table, or changes neither the rows nor the columns. */
  | "nothing"

function methods(asks: Asks, names: string): [string, Asks][] {
  return names.split(" ").map((name) => [name, asks])
}

/** Without `or…` and `and…`, which each has. */
const CONDITIONS =
  "having havingBetween havingIn havingNotBetween havingNotIn havingNotNull havingNull where " +
  "whereBetween whereColumn whereILike whereIn whereJsonHasNone whereJsonNotSubsetOf " +
  "whereJsonNotSupersetOf whereJsonObject whereJsonPath whereJsonSubsetOf whereJsonSupersetOf " +
  "whereLike whereNot whereNotBetween whereNotColumn whereNotIn whereNotJsonObject whereNotNull " +
  "whereNull"

/** Conditions that name no column: a statement's text, or a query of their own. */
const WHOLE_CONDITIONS =
  "havingExists havingNotExists havingRaw havingWrapped whereExists whereNotExists whereRaw whereWrapped"

function joined(names: string): string {
  const capitalized = (name: string) => `${name.charAt(0).toUpperCase()}${name.slice(1)}`
  return names
    .split(" ")
    .flatMap((name) => [name, `and${capitalized(name)}`, `or${capitalized(name)}`])
    .join(" ")
}

/** Every method a statement is built with, on an instance or on the query one before it gave. */
export const STATEMENT_METHODS: ReadonlyMap<string, Asks> = new Map([
  ...methods("condition", joined(CONDITIONS)),
  ...methods("call", joined(WHOLE_CONDITIONS)),
  ...methods(
    "each",
    "avg avgDistinct column columns count countDistinct distinct distinctOn first groupBy max min " +
      "pluck returning select sum sumDistinct",
  ),
  ...methods(
    "first",
    "crossJoin decrement fullOuterJoin increment innerJoin insert join leftJoin leftOuterJoin merge " +
      "onConflict orderBy outerJoin rightJoin rightOuterJoin update upsert withSchema",
  ),
  ...methods(
    "call",
    "clear clearCounters clearGroup clearHaving clearOrder clearSelect clearWhere columnInfo del " +
      "delete denseRank except forKeyShare forNoKeyUpdate forShare forUpdate groupByRaw ignore " +
      "intersect joinRaw jsonExtract jsonInsert jsonRemove jsonSet limit modify noWait offset " +
      "orderByRaw rank rowNumber skipLocked transacting truncate union unionAll using with " +
      "withMaterialized withNotMaterialized withRecursive",
  ),
  ...methods(
    "nothing",
    "as clone comment connection debug from fromJS fromRaw hintComment into options queryContext " +
      "table timeout",
  ),
])

/** The methods whose first argument is the table the statement is about. */
export const NAMES_TABLE: ReadonlySet<string> = new Set(["from", "into", "table"])

export const WRITES: ReadonlySet<string> = new Set([
  "decrement",
  "del",
  "delete",
  "increment",
  "insert",
  "truncate",
  "update",
  "upsert",
])

/** Set up a statement another call goes on to open: `const audit = knex.withSchema("audit")`. */
export const PREPARES: ReadonlySet<string> = new Set([
  ...EMITTER_METHODS,
  "as",
  "clone",
  "comment",
  "connection",
  "debug",
  "hintComment",
  "options",
  "queryContext",
  "timeout",
  "transacting",
  "with",
  "withMaterialized",
  "withNotMaterialized",
  "withRecursive",
  "withSchema",
])

const OTHER_SPELLINGS: ReadonlyMap<string, string> = new Map([
  ["column", "select"],
  ["columns", "select"],
  ["del", "delete"],
])

/** The name a clause goes by: `andWhere` narrows as `where` does, and `del` is `delete`. */
export function clauseNamed(method: string): string {
  const other = OTHER_SPELLINGS.get(method)
  if (other !== undefined) return other
  return method.replace(/^and([A-Z])/, (_and, initial: string) => initial.toLowerCase())
}
