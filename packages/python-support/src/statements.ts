import { Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { entriesOf, type PythonFile } from "./reading"

/** A statement a block runs itself, and what each loop around it reads its name from. */
export interface RunStatement {
  readonly statement: Node
  /** By the name a `for` binds, what it binds it to in turn, where the source lists them. */
  readonly each: ReadonlyMap<string, readonly Node[]>
}

const NOTHING_LOOPED: ReadonlyMap<string, readonly Node[]> = new Map()

/**
 * The statements a module or a function's body runs itself, in the order written: those an `if`, a
 * `try`, a `with` or a loop holds with them, and a definition as one, its body unread.
 */
export function* statementsRunBy(block: Node, file: PythonFile): Generator<RunStatement> {
  const unread = new Unread<RunStatement>([{ statement: block, each: NOTHING_LOOPED }])
  for (const { statement, each } of unread) {
    if (!HOLDS_STATEMENTS.has(statement.type)) {
      yield { statement, each }
      continue
    }
    const inner = statement.type === "for_statement" ? loopedOver(statement, each, file) : each
    unread.add(
      writtenChildren(statement)
        .filter(({ type }) => type.endsWith("_statement") || HELD.has(type))
        .map((held) => ({ statement: held, each: inner })),
    )
  }
}

const HELD: ReadonlySet<string> = new Set([
  "block",
  "elif_clause",
  "else_clause",
  "except_clause",
  "except_group_clause",
  "finally_clause",
  "case_clause",
  "decorated_definition",
  "function_definition",
  "class_definition",
])

const HOLDS_STATEMENTS: ReadonlySet<string> = new Set([
  "module",
  "block",
  "if_statement",
  "elif_clause",
  "else_clause",
  "try_statement",
  "except_clause",
  "except_group_clause",
  "finally_clause",
  "with_statement",
  "for_statement",
  "while_statement",
  "match_statement",
  "case_clause",
])

function loopedOver(
  loop: Node,
  outer: ReadonlyMap<string, readonly Node[]>,
  file: PythonFile,
): ReadonlyMap<string, readonly Node[]> {
  const name = loop.childForFieldName("left")
  const over = loop.childForFieldName("right")
  if (name?.type !== "identifier" || over === null) return outer
  const entries = entriesOf(over, file)
  const inner = new Map(outer)
  if (entries === null) inner.delete(name.text)
  else inner.set(name.text, entries)
  return inner
}
