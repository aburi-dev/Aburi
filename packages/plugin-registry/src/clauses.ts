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
   * does: one is written `columns.!password`.
   */
  readonly exclusions?: ReadonlySet<string>
}

/**
 * The key paths of a call's argument, each once (`where.userId`), which say what the call asks for
 * and nothing of the values it asks with: `*` alone for an argument that is no object literal, and
 * at the end of a path for keys the literal does not spell. None for an argument the call leaves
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
  return outline === null ? [OPEN_CLAUSE] : [...new Set(pathsUnder(outline, [], options))]
}

/** The options of an HTTP request that say who sends it, and what beside its method, URL and body. */
const REQUEST_OPTIONS: ReadonlySet<string> = new Set([
  "auth",
  "credentials",
  "headers",
  "params",
  "query",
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
  return [...new Set(clauses)]
}

function* pathsUnder(
  { members, open }: ObjectOutline,
  path: readonly string[],
  options: ClauseOptions,
): Generator<string> {
  const entries = Object.entries(members)
  const parent = path.at(-1)
  if (open === true) yield written([...path, OPEN_CLAUSE])
  else if (entries.length === 0 && path.length > 1) yield written(path)
  for (const [key, member] of entries) {
    const segment = PLAIN_KEY.test(key) ? key : JSON.stringify(key)
    if (member === false && parent !== undefined) {
      if (options.switches?.has(parent) === true) continue
      if (options.exclusions?.has(parent) === true) {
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
  else if (!isList(member)) yield* pathsUnder(member, path, options)
  else {
    for (const element of member) {
      if (element === null || typeof element === "boolean") yield written([...path, OPEN_CLAUSE])
      else yield* pathsOf(element, path, options)
    }
  }
}

function isList(
  member: ObjectOutline | readonly MemberOutline[],
): member is readonly MemberOutline[] {
  return Array.isArray(member)
}

function written(path: readonly string[]): string {
  return path.join(PATH_SEPARATOR)
}
