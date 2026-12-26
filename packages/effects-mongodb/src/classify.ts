import { argumentClauses } from "@aburi/plugin-registry/clauses"
import { libraryReceiverOf, receiverMaker } from "@aburi/plugin-registry/library-calls"
import {
  assertNonEmptySegments,
  databaseDerivedBy,
  type PluginInputOrigin,
  spelledArgument,
  UNSPELLED,
} from "@aburi/plugin-registry/plugin-input"
import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  ImportEdge,
} from "@aburi/types"
import { EFFECTS_MONGODB_DERIVED_BY_PREFIX, EFFECTS_MONGODB_PLUGIN_NAME } from "./constants"
import {
  COMMAND_RUNNERS,
  CURSOR_CLAUSES,
  MONGODB_DRIVER,
  type MongodbCall,
  mongodbCallOf,
} from "./driver"

const DERIVED_BY = databaseDerivedBy(EFFECTS_MONGODB_DERIVED_BY_PREFIX)

const UNREAD_COMMAND: EffectDecline = { declined: `${EFFECTS_MONGODB_DERIVED_BY_PREFIX}:command` }

export function classifyMongodbCall(
  call: CallCandidate,
  ctx: ClassifyContext,
): EffectClassification | EffectDecline | null {
  if (call.inNew) return null
  const origin: PluginInputOrigin = { plugin: EFFECTS_MONGODB_PLUGIN_NAME, filePath: ctx.file.path }
  const { last: method } = assertNonEmptySegments(call.target, origin)
  const { imports } = ctx.file
  const receiver = libraryReceiverOf(call, imports, origin, MONGODB_DRIVER)
  if (receiver === null || receiver.role === null) return null
  const { role, byName } = receiver
  if (role === "database" && COMMAND_RUNNERS.has(method)) return byName ? null : UNREAD_COMMAND
  const does = mongodbCallOf(role, method)
  if (does === null) return null
  const clauses = clausesOf(does, call)
  const on = role === "collection" ? collectionOpened(call, imports, origin) : UNSPELLED
  return {
    effectId: does.effectId,
    confidence: byName ? "medium" : "high",
    derivedBy: `${DERIVED_BY[does.effectId]}:${on}`,
    ...(clauses.length === 0 ? {} : { clauses }),
  }
}

const OPENS_COLLECTION = /\.(?:collection|createCollection)$/

/** The name of the collection a call is made on, where the call that opened it spells one. */
function collectionOpened(
  call: CallCandidate,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): string {
  const maker = receiverMaker(call, imports, origin)
  if (maker?.args === undefined || !OPENS_COLLECTION.test(maker.target)) return UNSPELLED
  return spelledArgument(maker.args, 0) ?? UNSPELLED
}

/** The keys whose list holds a condition an element. */
const CONDITIONS: ReadonlySet<string> = new Set(["$and", "$nor", "$or"])

/** What a call asks for, by the argument that asks it: `filter.userId`, `update.$set.name`. */
function clausesOf({ asks = [] }: MongodbCall, call: CallCandidate): string[] {
  const asked = asks.flatMap((argument, index) =>
    argument === null
      ? []
      : argumentClauses(call, index, { conditions: CONDITIONS }).map(
          (clause) => `${argument}.${clause}`,
        ),
  )
  return [...asked, ...(call.chainedCalls ?? []).filter((member) => CURSOR_CLAUSES.has(member))]
}
