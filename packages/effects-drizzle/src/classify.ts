import { argumentClauses, type ClauseOptions } from "@aburi/plugin-registry/clauses"
import {
  assertNonEmptySegments,
  databaseDerivedBy,
  declaredByTypeorm,
  exportedNamesOf,
  hasLiteralFirstArgument,
  importGate,
  type LibraryNaming,
  namedForTypeorm,
  otherApiOfReceiver,
  otherApiOfType,
  type PluginInputOrigin,
  packagePathOf,
  receiverHeldByRef,
  receiverTypeFromMatchingModule,
  typedReceiverConfidence,
} from "@aburi/plugin-registry/plugin-input"
import { readStatementArgument } from "@aburi/plugin-registry/statements"
import type {
  CallCandidate,
  ClassifyContext,
  Confidence,
  EffectClassification,
  EffectDecline,
} from "@aburi/types"
import { EFFECTS_DRIZZLE_DERIVED_BY_PREFIX, EFFECTS_DRIZZLE_PLUGIN_NAME } from "./constants"
import { isDrizzleModule } from "./imports"
import {
  DRIZZLE_CLAUSES,
  DRIZZLE_CTE_METHODS,
  DRIZZLE_FLUENT_ROOT_METHODS,
  DRIZZLE_SQL_BUILDERS,
  isDrizzleQueryMethod,
  isDrizzleRawSqlMethod,
  isDrizzleReadMethod,
  isDrizzleTransactionMethod,
  isDrizzleWriteMethod,
  maxArgumentsFor,
  minArgumentsFor,
} from "./methods"
import { classificationConfidence, namesDrizzleClient, namesOrmClient } from "./receivers"

const DRIZZLE: LibraryNaming = { matches: isDrizzleModule, word: "drizzle" }

const DERIVED_BY = databaseDerivedBy(EFFECTS_DRIZZLE_DERIVED_BY_PREFIX)

const QUERY_CLAUSES: ClauseOptions = {
  switches: new Set(["with"]),
  exclusions: new Set(["columns"]),
  conditions: new Set(["AND", "OR", "NOT"]),
}

export function classifyDrizzleCall(
  call: CallCandidate,
  ctx: ClassifyContext,
): EffectClassification | EffectDecline | null {
  const origin: PluginInputOrigin = { plugin: EFFECTS_DRIZZLE_PLUGIN_NAME, filePath: ctx.file.path }

  const { segments, last: method } = assertNonEmptySegments(call.target, origin)

  const gate = importGate(ctx.file.imports, segments[0], origin, isDrizzleModule)
  if (gate === null) return null
  if (declaredByTypeorm(ctx.file.imports, call, origin)) return null
  const otherApi = otherApiOfReceiver(ctx.file, call, origin, DRIZZLE)
  if (otherApi === "platform") return null

  // A bare `select()` has no client receiver and is not Drizzle.
  if (segments.length < 2) return null

  // Chain-collapse: a fluent-root verb in an internal segment marks a downstream link.
  const fluentRoots = DRIZZLE_FLUENT_ROOT_METHODS as ReadonlySet<string>
  for (const segment of segments.slice(1, -1)) {
    if (fluentRoots.has(segment)) return null
  }

  // Every Drizzle write and transaction takes an argument, so a bare call is another API's.
  if (call.argumentCount < minArgumentsFor(method)) return null

  // A receiver declared with the library's own type is its client whatever it is called.
  const typed = receiverTypeFromMatchingModule(
    ctx.file.imports,
    call.receiverType,
    origin,
    isDrizzleModule,
  )
  // A module the file imports from using Drizzle is a weaker sign than the file's own import, and an
  // object of another API's no sign at all, so there the client must be one its type or its name
  // places: `fastify.db.insert(…)`, not `app.store.insert(…)`. Nor is what a React ref holds one.
  const placesAny =
    gate === "direct" &&
    otherApi === null &&
    !receiverHeldByRef(segments, call) &&
    otherApiOfType(ctx.file, call.receiverRootType, origin, DRIZZLE) === null
  const placed = (clientSegment: string | undefined): boolean =>
    placesAny || typed || (clientSegment !== undefined && namesDrizzleClient(clientSegment))

  if (segments.length >= 4 && segments.at(-3) === "query" && isDrizzleQueryMethod(method)) {
    if (hasLiteralFirstArgument(call)) return null
    if (!placed(segments.at(-4))) return null
    return {
      effectId: "db.read",
      confidence: classificationConfidence(segments.at(-4), call, maxArgumentsFor(method)),
      derivedBy: DERIVED_BY["db.read"],
      clauses: argumentClauses(call, 0, QUERY_CLAUSES),
    }
  }

  // Every remaining shape is a call directly on the client, so the client is at -2, or at -3
  // behind the CTE a root verb is built on.
  const behindCte = fluentRoots.has(method) && DRIZZLE_CTE_METHODS.has(segments.at(-2) ?? "")
  const clientIndex = behindCte ? -3 : -2
  const clientSegment = segments.at(clientIndex)
  if (!placed(clientSegment)) return null
  // `this.usersRepository.delete(id)` and `manager.update(User, id, dto)` are TypeORM's.
  if (!typed && namedForTypeorm(ctx.file.imports, segments, origin)) return null

  // `prisma.user.delete` and `tx.user.update` are another ORM's `<client>.<model>.<verb>`. Plugins
  // are asked in config order and the first claim wins, so a `medium` claim here would hide its `high`.
  const inFront = segments.at(clientIndex - 1)
  if (
    !typed &&
    clientSegment !== undefined &&
    !namesDrizzleClient(clientSegment) &&
    inFront !== undefined &&
    namesOrmClient(inFront)
  ) {
    return null
  }

  // `db.with(sq).select()` is read off the CTE's own call, which is no less the client's.
  const tiered =
    behindCte && call.receiverCall?.target === segments.slice(0, -1).join(".")
      ? { ...call, dynamicReceiver: false }
      : call
  const confidence = (maxArguments: number): Confidence => {
    // The name says a client and the type another package's object: a private package's client type
    // or an unrelated `dbCache: LRUCache`.
    if (otherApi !== null) return "medium"
    return typed
      ? typedReceiverConfidence(tiered, maxArguments)
      : classificationConfidence(clientSegment, tiered, maxArguments)
  }

  const chained = (call.chainedCalls ?? []).filter((member) => DRIZZLE_CLAUSES.has(member))

  if (isDrizzleReadMethod(method)) {
    if (hasLiteralFirstArgument(call)) return null
    // `selectDistinctOn` is handed the columns that tell rows apart, then the ones to read.
    const selection = maxArgumentsFor(method) - 1
    return {
      effectId: "db.read",
      confidence: confidence(maxArgumentsFor(method)),
      derivedBy: DERIVED_BY["db.read"],
      clauses: [...argumentClauses(call, selection), ...chained],
    }
  }

  if (isDrizzleWriteMethod(method)) {
    if (hasLiteralFirstArgument(call)) return null
    return {
      effectId: "db.write",
      confidence: confidence(maxArgumentsFor(method)),
      derivedBy: DERIVED_BY["db.write"],
      clauses: chained,
    }
  }

  if (isDrizzleTransactionMethod(method)) {
    // A transaction takes a callback or a statement array, never a literal.
    if (hasLiteralFirstArgument(call)) return null
    return {
      effectId: "db.transaction",
      confidence: confidence(maxArgumentsFor(method)),
      derivedBy: DERIVED_BY["db.transaction"],
    }
  }

  // Whether raw SQL reads or writes is in the SQL, so only one the call site spells says. Every
  // driver's connection has these methods, so another package's object says nothing by having one.
  if (
    otherApi === null &&
    isDrizzleRawSqlMethod(method) &&
    call.argumentCount > 0 &&
    clientSegment !== undefined &&
    namesDrizzleClient(clientSegment)
  ) {
    const statement = readStatementArgument(call, 0, (callee) => {
      const path = packagePathOf(ctx.file.imports, callee, origin)
      return (
        path !== null &&
        isDrizzleModule(path.source) &&
        DRIZZLE_SQL_BUILDERS.has(exportedNamesOf(path.path).join("."))
      )
    })
    if (statement === null) return { declined: `${EFFECTS_DRIZZLE_DERIVED_BY_PREFIX}:raw-sql` }
    if (statement.effect === "none") return null
    return {
      effectId: statement.effect,
      confidence: confidence(maxArgumentsFor(method)),
      derivedBy: DERIVED_BY[statement.effect],
      clauses: statement.clauses,
    }
  }

  return null
}
