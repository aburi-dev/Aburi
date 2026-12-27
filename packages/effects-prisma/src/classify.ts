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
import {
  type CallCandidate,
  type ClassifyContext,
  COMPUTED_TARGET_SEGMENT,
  type Confidence,
  type EffectClassification,
  type EffectDecline,
} from "@aburi/types"
import { EFFECTS_PRISMA_DERIVED_BY_PREFIX, EFFECTS_PRISMA_PLUGIN_NAME } from "./constants"
import {
  isPrismaModelRawQueryMethod,
  isPrismaRawQueryMethod,
  isPrismaReadMethod,
  isPrismaTransactionMethod,
  isPrismaWriteMethod,
} from "./methods"
import { clientModuleMatcherFor } from "./options"
import {
  classificationConfidence,
  isClientBindingWord,
  namesPrismaClient,
  PRISMA_DELEGATE_MAX_ARGUMENTS,
  PRISMA_TRANSACTION_MAX_ARGUMENTS,
} from "./receivers"

const DERIVED_BY = databaseDerivedBy(EFFECTS_PRISMA_DERIVED_BY_PREFIX)

const RAW_QUERY_DECLINE: EffectDecline = {
  declined: `${EFFECTS_PRISMA_DERIVED_BY_PREFIX}:raw-query`,
}

/** What Prisma's client module exports that builds the statement a raw query is handed. */
const SQL_BUILDERS: ReadonlySet<string> = new Set(["Prisma.sql", "Prisma.raw"])

const DELEGATE_CLAUSES: ClauseOptions = {
  switches: new Set(["select", "include"]),
  // `false` turns off what the client itself was made to omit.
  exclusions: new Set(["omit"]),
  conditions: new Set(["AND", "OR", "NOT"]),
}

export function classifyPrismaCall(
  call: CallCandidate,
  ctx: ClassifyContext,
): EffectClassification | EffectDecline | null {
  const origin: PluginInputOrigin = { plugin: EFFECTS_PRISMA_PLUGIN_NAME, filePath: ctx.file.path }

  const { segments, last: method } = assertNonEmptySegments(call.target, origin)

  const matches = clientModuleMatcherFor(ctx.config)
  const gate = importGate(ctx.file.imports, segments[0], origin, matches)
  if (gate === null) return null
  if (declaredByTypeorm(ctx.file.imports, call, origin)) return null
  const library: LibraryNaming = { matches, word: "prisma" }
  const otherApi = otherApiOfReceiver(ctx.file, call, origin, library)
  if (otherApi === "platform") return null
  // A receiver declared with the library's own type is its client whatever it is called.
  const typed = receiverTypeFromMatchingModule(ctx.file.imports, call.receiverType, origin, matches)
  // A module the file imports from using Prisma is a weaker sign than the file's own import, and an
  // object of another API's no sign at all, so there the client must be one its type or its name
  // places: `fastify.prisma.user.create(…)`, not `stripe.customers.create(…)`.
  const placesAny =
    gate === "direct" &&
    otherApi === null &&
    otherApiOfType(ctx.file, call.receiverRootType, origin, library) === null
  const placed = (clientSegment: string | undefined): boolean =>
    placesAny || typed || (clientSegment !== undefined && namesPrismaClient(clientSegment))
  const confidence = (clientSegment: string | undefined, maxArguments: number): Confidence => {
    // The name says a client and the type another package's object, as a private package's client is.
    if (otherApi !== null) return "medium"
    return typed
      ? typedReceiverConfidence(call, maxArguments)
      : classificationConfidence(clientSegment, call, maxArguments)
  }

  if (isPrismaTransactionMethod(method)) {
    // A bare `$transaction()` is not a Prisma call; the API is a method on the client.
    if (segments.length < 2) return null
    if (hasLiteralFirstArgument(call)) return null
    if (!placed(segments.at(-2))) return null
    return {
      effectId: "db.transaction",
      confidence: confidence(segments.at(-2), PRISMA_TRANSACTION_MAX_ARGUMENTS),
      derivedBy: DERIVED_BY["db.transaction"],
    }
  }

  // Whether a raw query reads or writes is in the query, so only one the call site spells says.
  if (isPrismaRawQueryMethod(method) && segments.length >= 2) {
    const client = segments.at(-2)
    if (!placed(client)) return null
    const statement = readStatementArgument(call, 0, (callee) => {
      const path = packagePathOf(ctx.file.imports, callee, origin)
      return (
        path !== null &&
        matches(path.source) &&
        SQL_BUILDERS.has(exportedNamesOf(path.path).join("."))
      )
    })
    if (statement === null) return RAW_QUERY_DECLINE
    if (statement.effect === "none") return null
    return {
      effectId: statement.effect,
      confidence: confidence(client, Number.POSITIVE_INFINITY),
      derivedBy: DERIVED_BY[statement.effect],
      clauses: statement.clauses,
    }
  }

  // `<client>.<model>.<verb>`: two-segment calls are `router.create(...)` and friends.
  if (segments.length < 3) return null

  // A delegate takes an options object or nothing, so `map.delete("id")` is another API.
  if (hasLiteralFirstArgument(call)) return null

  const modelSegment = segments.at(-2)
  // The client sits immediately before the model, whatever precedes it.
  const clientSegment = segments.at(-3)

  // A model is named after a table, so `this.db.delete(table)` is another ORM's `<client>.<verb>`
  // and `this.usersRepository.update(id, dto)` TypeORM's, unless a client stands in front of it:
  // `prisma.tx.create` writes to a `Tx` model and `prisma.manager.update` to a `Manager` one.
  if (
    !typed &&
    modelSegment !== undefined &&
    !(clientSegment !== undefined && namesPrismaClient(clientSegment)) &&
    (isClientBindingWord(modelSegment) || namedForTypeorm(ctx.file.imports, segments, origin))
  ) {
    return null
  }

  // The value a React ref holds is no model, whatever the ref is named after.
  if (!typed && receiverHeldByRef(segments, call)) return null

  // A computed model says nothing about the shape, so the receiver alone must name a client.
  if (clientSegment !== undefined && modelSegment === COMPUTED_TARGET_SEGMENT) {
    if (!namesPrismaClient(clientSegment)) return null
  }

  if (!placed(clientSegment)) return null

  // The receiver here is the model's delegate, so only one declared as such carries a type.
  const delegateConfidence = confidence(clientSegment, PRISMA_DELEGATE_MAX_ARGUMENTS)
  const effectId = isPrismaReadMethod(method)
    ? "db.read"
    : isPrismaWriteMethod(method)
      ? "db.write"
      : null
  if (effectId !== null) {
    return {
      effectId,
      confidence: delegateConfidence,
      derivedBy: DERIVED_BY[effectId],
      clauses: argumentClauses(call, 0, DELEGATE_CLAUSES),
    }
  }

  return isPrismaModelRawQueryMethod(method) ? RAW_QUERY_DECLINE : null
}
