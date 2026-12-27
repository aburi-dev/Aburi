import type { CallArguments, CallCandidate } from "@aburi/types"
import { OPEN_CLAUSE } from "./clauses"
import type { DatabaseEffect } from "./plugin-input"

/** What a raw SQL statement does, as far as its text says. */
export interface Statement {
  /** Read off its leading keyword; `"none"` for one that ends or marks a transaction. */
  readonly effect: DatabaseEffect | "none"
  /**
   * Its leading keyword and each clause that narrows or widens it, in lower case, and `*` for each
   * substitution that stands where a clause or a whole condition can; repeats kept.
   */
  readonly clauses: readonly string[]
}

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

// What comes right after a keyword tells it from a text that only starts alike: `update:42`.
const LEADING_WORDS = /^([A-Za-z_]+)(?![^\s("'`;])(?:\s+([A-Za-z_]+))?/

/** The keywords that are a statement with nothing after them. */
const WHOLE_STATEMENTS: ReadonlySet<string> = new Set(["begin", "commit", "rollback"])

/** `SELECT … INTO` makes a table or writes a variable or a file. */
const SELECT_INTO = /\binto\b/i

const CLAUSE_KEYWORDS = /(?<![\w$.])(?:where|having|limit|join|union|returning)(?![\w$])/gi

/**
 * Reads the pieces of a template around its substitutions, or a string's text as the one piece;
 * `null` where the text does not say what the statement does.
 */
export function readStatement(pieces: readonly string[]): Statement | null {
  const code = withoutQuotedText(pieces.join(SUBSTITUTION))
  if (code === null) return null
  const statement = withoutLeadingTrivia(code)
  if (holdsAnotherStatement(statement)) return null
  const words = LEADING_WORDS.exec(statement)
  const keyword = words?.[1]?.toLowerCase()
  if (keyword === undefined) return null
  const isAlone = /^[\s;]*$/.test(statement.slice(keyword.length))
  if (isAlone && !WHOLE_STATEMENTS.has(keyword)) return null
  if (keyword === "select" && SELECT_INTO.test(statement)) return null
  const startsTransaction = keyword === "start" && words?.[2]?.toLowerCase() === "transaction"
  const effect = startsTransaction ? "db.transaction" : KEYWORD_EFFECTS.get(keyword)
  if (effect === undefined) return null
  const clauses = statement.match(CLAUSE_KEYWORDS) ?? []
  return {
    effect,
    clauses: [
      keyword,
      ...clauses.map((clause) => clause.toLowerCase()),
      ...Array.from({ length: countFragments(statement) }, () => OPEN_CLAUSE),
    ],
  }
}

/** The words a value, a name or a list of either follows. */
const TAKES_OPERAND: ReadonlySet<string> = new Set(
  [
    "select distinct all any some from into update table only join lateral using set value values",
    "limit offset fetch first next top union intersect except like ilike in is between escape by",
    "as when then else case returning interval collate to add drop alter rename create replace",
    "truncate exists column index view schema type sequence function database constraint",
    "references default show savepoint",
  ].flatMap((words) => words.split(" ")),
)

/** The words a condition follows. */
const TAKES_CONDITION: ReadonlySet<string> = new Set(["where", "and", "or", "not", "on", "having"])

const ENDS_IN_OPERATOR = /[=<>!+\-*/%|&^~#:,([.@?]$/

/** What makes a substitution before it one side of a condition rather than the whole. */
const GOES_ON =
  /^\s*(?:[=<>!+\-*/%|&^~:.,([]|(?:is|in|not|like|ilike|between|similar|regexp|rlike|collate)\b)/i

/** How many substitutions stand where a clause or a whole condition can, not a value or a name. */
function countFragments(statement: string): number {
  const pieces = statement.split(SUBSTITUTION)
  return pieces.slice(1).filter((after, index) => isFragment(pieces[index] ?? "", after)).length
}

function isFragment(before: string, after: string): boolean {
  // `orders_${year}` is a part of a name, and `$${position}` a placeholder.
  if (/[_$]$/.test(before) || /^[\w$.]/.test(after)) return false
  const text = before.trimEnd()
  if (ENDS_IN_OPERATOR.test(text)) return false
  const word = /[\w$]+$/.exec(text)?.[0].toLowerCase() ?? ""
  if (TAKES_CONDITION.has(word)) return !GOES_ON.test(after)
  return !TAKES_OPERAND.has(word)
}

/**
 * Reads the statement an argument spells: a string, a template, a name that holds either
 * (`CallCandidate.heldTextArgs`), or what a call that `builds` one is handed in place, as an ORM's
 * `sql` tag and `sql.raw` are. `null` for any other argument.
 */
export function readStatementArgument(
  call: Pick<CallCandidate, "literalArgs" | "templateArgs" | "heldTextArgs" | "textCallArgs">,
  index: number,
  builds: (callee: string) => boolean = () => false,
): Statement | null {
  const built = call.textCallArgs?.[index] ?? null
  if (built !== null) return builds(built.target) ? readStatementArgument(built, 0) : null
  const literal = call.literalArgs[index] ?? null
  const pieces =
    call.templateArgs?.[index] ??
    (literal === null ? (call.heldTextArgs?.[index] ?? null) : [literal])
  return pieces === null ? null : readStatement(pieces)
}

/**
 * Reads the statement an object argument spells in the first of `names` it holds text under:
 * `{ text: "select 1", values: [] }`. `null` where it spells none.
 */
export function readStatementMember(
  call: Pick<CallArguments, "objectArgs" | "objectTemplateArgs">,
  index: number,
  names: readonly string[],
): Statement | null {
  for (const name of names) {
    const literal = call.objectArgs?.[index]?.[name] ?? null
    const pieces = call.objectTemplateArgs?.[index]?.[name] ?? (literal === null ? null : [literal])
    if (pieces !== null) return readStatement(pieces)
  }
  return null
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
 * each comment a space, so neither a `;` nor a keyword inside one counts. `null` where Postgres and
 * MySQL read the text apart, or where it ends inside a quote or a comment:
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
