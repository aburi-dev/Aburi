import {
  assertNonEmptySegments,
  declaredByTypeorm,
  hasLiteralFirstArgument,
  importGate,
  isReceiverOfAnother,
  isTypeOfAnother,
  type LibraryNaming,
  namedForTypeorm,
  type PluginInputOrigin,
  receiverTypeFromMatchingModule,
  typedReceiverConfidence,
} from "@aburi/plugin-registry/plugin-input"
import {
  type CallCandidate,
  type ClassifyContext,
  COMPUTED_TARGET_SEGMENT,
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
  if (isReceiverOfAnother(ctx.file.imports, call, origin, library)) return null
  // A receiver declared with the library's own type is its client whatever it is called.
  const typed = receiverTypeFromMatchingModule(ctx.file.imports, call.receiverType, origin, matches)
  // A module the file imports from using Prisma is a weaker sign than the file's own import, and an
  // object of another API's no sign at all, so there the client must be one its type or its name
  // places: `fastify.prisma.user.create(…)`, not `stripe.customers.create(…)`.
  const placesAny =
    gate === "direct" && !isTypeOfAnother(ctx.file.imports, call.receiverRootType, origin, library)
  const placed = (clientSegment: string | undefined): boolean =>
    placesAny || typed || (clientSegment !== undefined && namesPrismaClient(clientSegment))

  if (isPrismaTransactionMethod(method)) {
    // A bare `$transaction()` is not a Prisma call; the API is a method on the client.
    if (segments.length < 2) return null
    if (hasLiteralFirstArgument(call)) return null
    if (!placed(segments.at(-2))) return null
    return {
      effectId: "db.transaction",
      confidence: typed
        ? typedReceiverConfidence(call, PRISMA_TRANSACTION_MAX_ARGUMENTS)
        : classificationConfidence(segments.at(-2), call, PRISMA_TRANSACTION_MAX_ARGUMENTS),
      derivedBy: `${EFFECTS_PRISMA_DERIVED_BY_PREFIX}:tx`,
    }
  }

  // Whether a raw query reads or writes is in the query, which no call site spells.
  if (isPrismaRawQueryMethod(method) && segments.length >= 2) {
    if (!placed(segments.at(-2))) return null
    return { declined: `${EFFECTS_PRISMA_DERIVED_BY_PREFIX}:raw-query` }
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
    (isClientBindingWord(modelSegment) || namedForTypeorm(ctx.file.imports, call, segments, origin))
  ) {
    return null
  }

  // A computed model says nothing about the shape, so the receiver alone must name a client.
  if (clientSegment !== undefined && modelSegment === COMPUTED_TARGET_SEGMENT) {
    if (!namesPrismaClient(clientSegment)) return null
  }

  if (!placed(clientSegment)) return null

  // The receiver here is the model's delegate, so only one declared as such carries a type.
  const confidence = typed
    ? typedReceiverConfidence(call, PRISMA_DELEGATE_MAX_ARGUMENTS)
    : classificationConfidence(clientSegment, call, PRISMA_DELEGATE_MAX_ARGUMENTS)

  if (isPrismaReadMethod(method)) {
    return {
      effectId: "db.read",
      confidence,
      derivedBy: `${EFFECTS_PRISMA_DERIVED_BY_PREFIX}:read`,
    }
  }

  if (isPrismaWriteMethod(method)) {
    return {
      effectId: "db.write",
      confidence,
      derivedBy: `${EFFECTS_PRISMA_DERIVED_BY_PREFIX}:write`,
    }
  }

  if (isPrismaModelRawQueryMethod(method)) {
    return { declined: `${EFFECTS_PRISMA_DERIVED_BY_PREFIX}:raw-query` }
  }

  return null
}
