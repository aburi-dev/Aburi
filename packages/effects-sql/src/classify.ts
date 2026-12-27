import {
  type LibraryObject,
  libraryCalleeOf,
  libraryReceiverOf,
  type MakingCall,
  receiverMaker,
} from "@aburi/plugin-registry/library-calls"
import {
  assertNonEmptySegments,
  databaseDerivedBy,
  exportedNamesOf,
  type PackagePath,
  type PluginInputOrigin,
  packagePathOf,
} from "@aburi/plugin-registry/plugin-input"
import {
  readStatement,
  readStatementArgument,
  type Statement,
} from "@aburi/plugin-registry/statements"
import type {
  CallArguments,
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  ImportEdge,
} from "@aburi/types"
import { EFFECTS_SQL_DERIVED_BY_PREFIX, EFFECTS_SQL_PLUGIN_NAME } from "./constants"
import {
  QUERY_METHODS,
  SQL_DRIVERS,
  type SqlCall,
  type SqlRole,
  STATEMENT_BUILDERS,
  STATEMENT_TAGS,
  sqlCallOf,
} from "./drivers"

type Answer = EffectClassification | EffectDecline | null

const DERIVED_BY = databaseDerivedBy(EFFECTS_SQL_DERIVED_BY_PREFIX)

const UNREAD_STATEMENT: EffectDecline = { declined: `${EFFECTS_SQL_DERIVED_BY_PREFIX}:statement` }

export function classifySqlCall(call: CallCandidate, ctx: ClassifyContext): Answer {
  if (call.inNew) return null
  const origin: PluginInputOrigin = { plugin: EFFECTS_SQL_PLUGIN_NAME, filePath: ctx.file.path }
  const { segments, last: method } = assertNonEmptySegments(call.target, origin)
  const { imports } = ctx.file
  if (segments.length > 1) {
    const receiver = libraryReceiverOf(call, imports, origin, SQL_DRIVERS)
    if (receiver !== null) {
      const does = receiver.role === null ? null : sqlCallOf(receiver.role, method)
      return does === null ? null : answerOf(does, receiver, call, imports, origin)
    }
  }
  if (builderPath(call.target, imports, origin) !== null) return null
  const callee = libraryCalleeOf(call, imports, origin, SQL_DRIVERS)
  if (callee === null || !(callee.role === "tag" || callee.role === "handle")) return null
  return answerOf("fragment", callee, call, imports, origin)
}

function answerOf(
  does: SqlCall,
  object: LibraryObject<SqlRole>,
  call: CallCandidate,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): Answer {
  if (does === "transaction") return classified({ effect: "db.transaction", clauses: [] }, object)
  const statement =
    does === "prepared"
      ? preparedStatement(call, imports, origin)
      : does === "fragment"
        ? readStatementArgument(call, 0)
        : handedStatement(call, imports, origin)
  if (statement !== null) return classified(statement, object)
  // A decline says the call is a driver's, which a receiver placed by its name alone does not.
  return object.byName || (does === "fragment" && !isSent(call)) ? null : UNREAD_STATEMENT
}

// A template nothing awaits, or reads the rows of, may be a part of the statement another one sends.
function isSent({ inAwait, chainedCalls = [] }: CallCandidate): boolean {
  return inAwait || chainedCalls.some((member) => QUERY_METHODS.has(member))
}

function classified(
  { effect, clauses }: Statement,
  { byName }: LibraryObject<SqlRole>,
): EffectClassification | null {
  if (effect === "none") return null
  return {
    effectId: effect,
    confidence: byName ? "medium" : "high",
    derivedBy: DERIVED_BY[effect],
    ...(clauses.length === 0 ? {} : { clauses }),
  }
}

/** The members a statement is handed under in an object: pg's `text` and MySQL's `sql`. */
const STATEMENT_MEMBERS = ["text", "sql"] as const

function handedStatement(
  call: CallArguments & Pick<CallCandidate, "textCallArgs">,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): Statement | null {
  for (const member of STATEMENT_MEMBERS) {
    const literal = call.objectArgs?.[0]?.[member] ?? null
    const pieces = call.objectTemplateArgs?.[0]?.[member] ?? (literal === null ? null : [literal])
    if (pieces !== null) return readStatement(pieces)
  }
  return readStatementArgument(call, 0, (callee) => {
    const built = builderPath(callee, imports, origin)
    return built !== null && STATEMENT_TAGS.has(exportedNamesOf(built.path).join("."))
  })
}

function builderPath(
  callee: string,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): PackagePath | null {
  const path = packagePathOf(imports, callee, origin)
  return path !== null && STATEMENT_BUILDERS.has(path.source) ? path : null
}

const PREPARES = ".prepare"

/** What the statement a call runs was prepared from, in the file or in the module it is imported from. */
function preparedStatement(
  call: CallCandidate,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): Statement | null {
  let made: MakingCall | null | undefined = receiverMaker(call, imports, origin)
  // `db.prepare(text).pluck().get()` runs what the call before its settings was handed.
  while (made && !made.target.endsWith(PREPARES)) made = made.receiverCall
  return made?.args === undefined ? null : handedStatement(made.args, imports, origin)
}
