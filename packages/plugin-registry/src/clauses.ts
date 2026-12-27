import type { CallCandidate, MemberOutline, ObjectOutline } from "@aburi/types"

/** What stands for keys a call site does not spell. */
export const OPEN_CLAUSE = "*"

const PATH_SEPARATOR = "."

/** A key whose own text could read as a separator, as `*` or as an excluded one is quoted. */
const PLAIN_KEY = /^[\p{L}\p{N}_$-]+$/u

export interface ClauseOptions {
  /**
   * Keys whose members a boolean switches on or off, as a `select` does its columns: one switched
   * off asks for nothing, so it is left out.
   */
  readonly switches?: ReadonlySet<string>
  /**
   * Keys whose members `false` takes away from what is asked for by default, as Drizzle's `columns`
   * does: one is written `columns.!password`. An empty object there asks for none, so it is a path.
   */
  readonly exclusions?: ReadonlySet<string>
  /** Keys whose array holds a condition an element, as Prisma's `AND` does, each counted. */
  readonly conditions?: ReadonlySet<string>
}

/**
 * The key paths of a call's argument (`where.userId`), which say what the call asks for and nothing
 * of the values it asks with: `*` alone for an argument that is no object literal, and at the end
 * of a path for each member the literal does not spell. The objects of an array are rows of one
 * shape, so a path is given as often as the row that writes it most. None for an argument the call leaves
 * out or hands `undefined`. An empty object right under the argument asks for nothing
 * (`{ where: {} }`); one further down can (`{ where: { posts: { some: {} } } }`), so it is a path.
 */
export function argumentClauses(
  call: Pick<CallCandidate, "argumentCount" | "literalArgs" | "outlineArgs">,
  index: number,
  options: ClauseOptions = {},
): string[] {
  if (index >= call.argumentCount || call.literalArgs[index] === "undefined") return []
  const outline = call.outlineArgs?.[index] ?? null
  return outline === null ? [OPEN_CLAUSE] : [...pathsUnder(outline, [], options)]
}

/** The options of an HTTP request that say who sends it, and what beside its method, URL and body. */
const REQUEST_OPTIONS: ReadonlySet<string> = new Set([
  "auth",
  "credentials",
  "headers",
  "params",
  "query",
  "searchParams",
  "withCredentials",
])

const HEADERS_PREFIX = `headers${PATH_SEPARATOR}`

/**
 * What the options of an HTTP request at `index` ask for, as `argumentClauses` reads them: its
 * headers, by their names in lower case, since HTTP reads `Authorization` and `authorization` as
 * one, its query and its credentials.
 */
export function requestClauses(
  call: Pick<CallCandidate, "argumentCount" | "literalArgs" | "outlineArgs">,
  index: number,
): string[] {
  const clauses = argumentClauses(call, index).flatMap((clause) => {
    const [option = clause] = clause.split(PATH_SEPARATOR, 1)
    if (clause !== OPEN_CLAUSE && !REQUEST_OPTIONS.has(option)) return []
    return [clause.startsWith(HEADERS_PREFIX) ? clause.toLowerCase() : clause]
  })
  const unspelled = clauses.filter(isUnspelled)
  return [...new Set(clauses.filter((clause) => !isUnspelled(clause))), ...unspelled]
}

function isUnspelled(clause: string): boolean {
  return clause === OPEN_CLAUSE || clause.endsWith(PATH_SEPARATOR + OPEN_CLAUSE)
}

function* pathsUnder(
  { members, open = 0 }: ObjectOutline,
  path: readonly string[],
  options: ClauseOptions,
): Generator<string> {
  const entries = Object.entries(members)
  const parent = path.at(-1)
  const excludes = parent !== undefined && options.exclusions?.has(parent) === true
  for (let unlisted = 0; unlisted < open; unlisted++) yield written([...path, OPEN_CLAUSE])
  if (open === 0 && entries.length === 0 && (path.length > 1 || excludes)) yield written(path)
  for (const [key, member] of entries) {
    const segment = PLAIN_KEY.test(key) ? key : JSON.stringify(key)
    if (member === false && parent !== undefined) {
      if (options.switches?.has(parent) === true) continue
      if (excludes) {
        yield written([...path, `!${segment}`])
        continue
      }
    }
    yield* pathsOf(member, [...path, segment], options)
  }
}

function* pathsOf(
  member: MemberOutline,
  path: readonly string[],
  options: ClauseOptions,
): Generator<string> {
  if (member === null || typeof member === "boolean") yield written(path)
  else if (isList(member)) yield* pathsOfElements(member, path, options)
  else yield* pathsUnder(member, path, options)
}

function pathsOfElements(
  elements: readonly MemberOutline[],
  path: readonly string[],
  options: ClauseOptions,
): string[] {
  const conditions = options.conditions?.has(path.at(-1) ?? "") === true
  if (elements.length === 0 || (!conditions && !elements.some(holdsObject))) return [written(path)]
  const rows = elements.map((element) =>
    element === null || typeof element === "boolean"
      ? [written([...path, OPEN_CLAUSE])]
      : [...pathsOf(element, path, options)],
  )
  return conditions ? rows.flat() : asOftenAsOneRow(rows)
}

function holdsObject(member: MemberOutline): boolean {
  if (member === null || typeof member === "boolean") return false
  return isList(member) ? member.some(holdsObject) : true
}

function asOftenAsOneRow(rows: readonly (readonly string[])[]): string[] {
  const most = new Map<string, number>()
  for (const row of rows) {
    const inRow = new Map<string, number>()
    for (const path of row) inRow.set(path, (inRow.get(path) ?? 0) + 1)
    for (const [path, count] of inRow) most.set(path, Math.max(count, most.get(path) ?? 0))
  }
  return [...most].flatMap(([path, count]) => Array.from({ length: count }, () => path))
}

function isList(
  member: ObjectOutline | readonly MemberOutline[],
): member is readonly MemberOutline[] {
  return Array.isArray(member)
}

function written(path: readonly string[]): string {
  return path.join(PATH_SEPARATOR)
}
