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

const LEADING_TRIVIA = /^(?:\s+|\()/

const LEADING_WORDS = /^([A-Za-z_]+)(?:\s+([A-Za-z_]+))?/

/** `SELECT … INTO` makes a table or writes a variable or a file. */
const SELECT_INTO = /\binto\b/i

/** The pieces of a template around its substitutions, or a string's text as the one piece. */
export function statementEffectOf(pieces: readonly string[]): StatementEffect {
  const code = withoutQuotedText(pieces.join(SUBSTITUTION))
  if (code === null) return null
  const statement = withoutLeadingTrivia(code)
  if (holdsAnotherStatement(statement)) return null
  const words = LEADING_WORDS.exec(statement)
  const keyword = words?.[1]?.toLowerCase()
  if (keyword === undefined) return null
  if (keyword === "start")
    return words?.[2]?.toLowerCase() === "transaction" ? "db.transaction" : null
  if (keyword === "select" && SELECT_INTO.test(statement)) return null
  return KEYWORD_EFFECTS.get(keyword) ?? null
}

function withoutLeadingTrivia(text: string): string {
  let rest = text
  for (let found = LEADING_TRIVIA.exec(rest); found !== null; found = LEADING_TRIVIA.exec(rest)) {
    rest = rest.slice(found[0].length)
  }
  return rest
}

/** A `;` ends the statement, and anything but another `;` or whitespace after it is a second one. */
function holdsAnotherStatement(statement: string): boolean {
  const end = statement.indexOf(";")
  return end >= 0 && /[^\s;]/.test(statement.slice(end + 1))
}

const QUOTES: ReadonlySet<string> = new Set(["'", '"', "`"])

/** `$$` or `$name$`, which opens Postgres's dollar-quoted text and closes it again. */
const DOLLAR_TAG = /\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/y

const IDENTIFIER_CHARACTER = /[A-Za-z0-9_$]/

/**
 * The text with each quoted string and identifier emptied, a dollar-quoted body among them, and
 * each comment a space, so neither a `;` nor an `into` inside one counts. `null` where the dialects
 * Kysely runs on read the text apart, or where it ends inside a quote or a comment:
 * - a backslash inside quotes, an escape to MySQL and itself to Postgres;
 * - `--` with no whitespace after it, a comment to Postgres and two minus signs to MySQL;
 * - `/*` inside a comment, which Postgres nests and MySQL does not;
 * - MySQL's `/*! … *\/`, which runs what it holds.
 */
function withoutQuotedText(text: string): string | null {
  let code = ""
  let at = 0
  while (at < text.length) {
    const character = text[at] ?? ""
    const tag = character === "$" ? dollarTagAt(text, at) : null
    if (QUOTES.has(character)) {
      // A quote written twice inside reads as two quoted texts, which hide what the one does.
      const end = text.indexOf(character, at + 1)
      if (end < 0 || text.slice(at + 1, end).includes("\\")) return null
      code += character + character
      at = end + 1
    } else if (tag !== null) {
      const end = text.indexOf(tag, at + tag.length)
      if (end < 0) return null
      code += "$$"
      at = end + tag.length
    } else if (text.startsWith("/*", at)) {
      const end = text.indexOf("*/", at + 2)
      const body = end < 0 ? null : text.slice(at + 2, end)
      if (body === null || body.startsWith("!") || body.includes("/*")) return null
      code += " "
      at = end + 2
    } else if (text.startsWith("--", at)) {
      const after = text[at + 2]
      if (after !== undefined && !/\s/.test(after)) return null
      const end = text.indexOf("\n", at)
      code += " "
      at = end < 0 ? text.length : end
    } else {
      code += character
      at += 1
    }
  }
  return code
}

/** The dollar quote opening at `at`, where no name it would end runs into it. */
function dollarTagAt(text: string, at: number): string | null {
  if (IDENTIFIER_CHARACTER.test(text[at - 1] ?? "")) return null
  DOLLAR_TAG.lastIndex = at
  return DOLLAR_TAG.exec(text)?.[0] ?? null
}
