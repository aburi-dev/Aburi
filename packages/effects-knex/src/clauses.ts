import { argumentClauses, OPEN_CLAUSE } from "@aburi/plugin-registry/clauses"
import { spelledArgument } from "@aburi/plugin-registry/plugin-input"
import type { OutlinedArguments } from "@aburi/types"
import { clauseNamed, STATEMENT_METHODS } from "./statement-methods"

/** A call a statement is built with. */
export interface Link {
  readonly method: string
  readonly handed: OutlinedArguments
}

/** `users.email as contact` reads `users.email`. */
export const ALIAS: RegExp = /\s+as\s+/i

/** A column or a table, a schema's or another table's among them, and `*` for every column. */
const NAME = /^(?:[\p{L}\p{N}_$-]+\.)*(?:[\p{L}\p{N}_$-]+|\*)$/u

/** What a call of the statement asks for: `where.team_id`, `select.email`, `limit`. */
export function clausesOf({ method, handed }: Link): string[] {
  const clause = clauseNamed(method)
  switch (STATEMENT_METHODS.get(method)) {
    case "call":
      return [clause]
    case "first":
      return under(clause, handed.argumentCount === 0 ? [] : namesAt(handed, 0))
    case "condition":
      return under(clause, conditionOn(handed))
    case "each":
      return under(
        clause,
        Array.from({ length: handed.argumentCount }, (_, index) => namesAt(handed, index)).flat(),
      )
    default:
      return []
  }
}

function under(clause: string, asked: readonly string[]): string[] {
  return asked.length === 0 ? [clause] : asked.map((name) => `${clause}.${name}`)
}

// `where("age", ">", 21)` compares by what it says; one of two arguments compares for equality.
function conditionOn(handed: OutlinedArguments): string[] {
  const names = namesAt(handed, 0)
  const operator = handed.argumentCount === 3 ? spelledArgument(handed, 1) : null
  if (operator === null || operator === "=") return names
  return names.map((name) => `${name}.${operator.toLowerCase()}`)
}

/** The columns an argument names: a string's, or an object's keys. */
function namesAt(handed: OutlinedArguments, index: number): string[] {
  const written = handed.literalArgs[index] ?? null
  if (written === null) return argumentClauses(handed, index)
  const name = written.split(ALIAS)[0]?.trim() ?? ""
  return [NAME.test(name) ? name : OPEN_CLAUSE]
}
