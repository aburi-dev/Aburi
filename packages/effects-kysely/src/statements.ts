import type { DatabaseEffect } from "@aburi/plugin-registry/plugin-input"

/**
 * What a raw statement does, read off its leading keyword: an effect, `"none"` for a statement
 * that ends or marks a transaction, or `null` where the text does not say.
 */
export type StatementEffect = DatabaseEffect | "none" | null

const KEYWORD_EFFECTS: ReadonlyMap<string, DatabaseEffect | "none"> = new Map([
  ["select", "db.read"],
  ["values", "db.read"],
  ["table", "db.read"],
  ["show", "db.read"],
  ["insert", "db.write"],
  ["update", "db.write"],
  ["delete", "db.write"],
  ["merge", "db.write"],
  ["replace", "db.write"],
  ["upsert", "db.write"],
  ["truncate", "db.write"],
  ["create", "db.migration"],
  ["alter", "db.migration"],
  ["drop", "db.migration"],
  ["rename", "db.migration"],
  ["begin", "db.transaction"],
  ["commit", "none"],
  ["rollback", "none"],
  ["savepoint", "none"],
  ["release", "none"],
])

// A substitution is a value the statement is handed, or a fragment it is built from, so it can
// stand for any text.
const SUBSTITUTION = "\u0000"

const LEADING_TRIVIA = /^(?:\s+|--[^\n]*|\/\*[\s\S]*?\*\/|\()/

const TRAILING_TRIVIA = /^(?:\s+|;|--[^\n]*|\/\*[\s\S]*?\*\/)/

const LEADING_WORDS = /^([A-Za-z_]+)(?:\s+([A-Za-z_]+))?/

/** `SELECT … INTO` makes a table or writes a variable or a file. */
const SELECT_INTO = /\binto\b/i

/** The pieces of a template around its substitutions, or a string's text as the one piece. */
export function statementEffectOf(pieces: readonly string[]): StatementEffect {
  const statement = withoutTrivia(pieces.join(SUBSTITUTION))
  if (holdsAnotherStatement(statement)) return null
  const words = LEADING_WORDS.exec(statement)
  const keyword = words?.[1]?.toLowerCase()
  if (keyword === undefined) return null
  if (keyword === "start")
    return words?.[2]?.toLowerCase() === "transaction" ? "db.transaction" : null
  if (keyword === "select" && SELECT_INTO.test(statement)) return null
  return KEYWORD_EFFECTS.get(keyword) ?? null
}

function withoutTrivia(text: string, trivia: RegExp = LEADING_TRIVIA): string {
  let rest = text
  for (let found = trivia.exec(rest); found !== null; found = trivia.exec(rest)) {
    rest = rest.slice(found[0].length)
  }
  return rest
}

/** A `;` ends the statement, and anything but another `;` or a comment after it is a second one. */
function holdsAnotherStatement(statement: string): boolean {
  const end = statement.indexOf(";")
  return end >= 0 && withoutTrivia(statement.slice(end + 1), TRAILING_TRIVIA).length > 0
}
