import { throughParentheses, Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { definitionOf, dottedName } from "./ast"
import {
  argumentsOf,
  assignmentOf,
  type Declared,
  declaredBy,
  entriesOf,
  type PythonFile,
  referredName,
  withinBlock,
} from "./reading"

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

/** One value the statements of a module give a name. */
export interface Given {
  readonly value: Node
  /** Whether it is added to the list the name holds, `first` for one put ahead of the others. */
  readonly adds: "first" | "last" | null
}

const given = new WeakMap<PythonFile, ReadonlyMap<string, readonly Given[]>>()

/** By each name, every value the statements of a module give it, each branch of a choice as one. */
export function givenIn(file: PythonFile): ReadonlyMap<string, readonly Given[]> {
  const known = given.get(file)
  if (known !== undefined) return known
  const values = new Map<string, Given[]>()
  for (const { statement } of statementsRunBy(file.module, file)) {
    const assigned = assignmentOf(statement)
    const added = assigned === null ? additionOf(statement) : null
    const gives = assigned ?? added
    if (gives === null) continue
    const { target, value } = gives
    const adds = added?.adds ?? null
    const listed = values.get(target) ?? []
    values.set(target, listed)
    listed.push(...branchesOf(value).map((branch) => ({ value: branch, adds })))
  }
  given.set(file, values)
  return values
}

/** Every value a name is given, in the module or in the one it is imported from; null for neither. */
export function valuesOf(name: string, file: PythonFile): Declared<readonly Given[]> | null {
  return declaredBy(name, file, givenIn)
}

interface Addition extends Given {
  readonly target: string
}

/** What `name += value`, `name.append(value)`, `name.extend(value)` or `name.insert(0, value)` adds. */
function additionOf(statement: Node): Addition | null {
  if (statement.type !== "expression_statement") return null
  const [written] = writtenChildren(statement)
  const target = augmentedName(statement)
  if (target !== null) {
    const value = written?.childForFieldName("right") ?? null
    return value === null ? null : { target, value: throughParentheses(value), adds: "last" }
  }
  const called = written?.type === "call" ? referredName(written) : null
  if (written === undefined || called === null) return null
  const member = called.lastIndexOf(".")
  const list = called.slice(0, Math.max(member, 0))
  const { positional } = argumentsOf(written)
  switch (member < 0 ? null : called.slice(member + 1)) {
    case "append":
    case "extend": {
      const [value] = positional
      return value === undefined ? null : { target: list, value, adds: "last" }
    }
    case "insert": {
      const [at, value] = positional
      if (value === undefined) return null
      return { target: list, value, adds: at?.text === "0" ? "first" : "last" }
    }
    default:
      return null
  }
}

/** Each value an expression may give: both of `a if debug else b`, or the one it is. */
export function branchesOf(written: Node): Node[] {
  const branches: Node[] = []
  const unread = new Unread([written])
  for (const next of unread) {
    const node = throughParentheses(next)
    if (node.type !== "conditional_expression") branches.push(node)
    else {
      const [taken, , otherwise] = writtenChildren(node)
      unread.add([taken, otherwise].filter((branch) => branch !== undefined))
    }
  }
  return branches
}

/** `file` as the body of a function reads it, whose parameters and own names hide the module's. */
export function withinFunction(
  definition: Node,
  parameters: readonly string[],
  file: PythonFile,
): PythonFile {
  const body = definition.childForFieldName("body")
  if (body === null) return file
  const hidden = new Set(parameters)
  const own = new Map<string, Node | null>(parameters.map((name) => [name, null]))
  for (const { statement, each } of statementsRunBy(body, file)) {
    for (const name of each.keys()) hidden.add(name)
    const defined = definitionOf(statement)
    const name = DEFINITIONS.has(defined.type) ? defined.childForFieldName("name") : null
    if (name !== null) hidden.add(name.text)
    const gives = assignmentOf(statement)
    const target = gives?.target ?? augmentedName(statement)
    if (target === null) continue
    if (!target.includes(".")) hidden.add(target)
    own.set(target, own.has(target) ? null : (gives?.value ?? null))
  }
  return withinBlock(file, hidden, { get: (name) => own.get(name) ?? undefined })
}

function augmentedName(statement: Node): string | null {
  if (statement.type !== "expression_statement") return null
  const [written] = writtenChildren(statement)
  const left = written?.type === "augmented_assignment" ? written.childForFieldName("left") : null
  return left === null ? null : dottedName(left)
}

const DEFINITIONS: ReadonlySet<string> = new Set(["function_definition", "class_definition"])
