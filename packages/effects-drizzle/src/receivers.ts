import {
  identifierMentions,
  identifierWords,
  matchesModuleOrSubpath,
  type PluginInputOrigin,
  receiverConfidence,
  receiverTypeFromMatchingModule,
} from "@aburi/plugin-registry/plugin-input"
import type { CallCandidate, Confidence, ImportEdge } from "@aburi/types"

const DRIZZLE_CLIENT_WORDS_LIST = [
  "drizzle",
  "db",
  "database",
  "conn",
  "connection",
  "orm",
  "tx",
  "trx",
] as const

export type DrizzleClientWord = (typeof DRIZZLE_CLIENT_WORDS_LIST)[number]

export const DRIZZLE_CLIENT_WORDS: ReadonlySet<DrizzleClientWord> = new Set(
  DRIZZLE_CLIENT_WORDS_LIST,
)

export function namesDrizzleClient(segment: string): boolean {
  return identifierMentions(segment, DRIZZLE_CLIENT_WORDS as ReadonlySet<string>)
}

// Another ORM's client words too, since it is that ORM's `<client>.<model>.<verb>` the delegate
// gate keeps out.
const ORM_CLIENT_WORDS: ReadonlySet<string> = new Set([...DRIZZLE_CLIENT_WORDS_LIST, "prisma"])

export function namesOrmClient(segment: string): boolean {
  return identifierMentions(segment, ORM_CLIENT_WORDS)
}

const isTypeormModule = matchesModuleOrSubpath("typeorm")

/**
 * A receiver declared with a TypeORM class, or with a workspace class that inherits the member
 * called from one, is TypeORM's: `this.users.delete(id)` beside `users: Repository<User>`.
 */
export function declaredByTypeorm(
  imports: readonly ImportEdge[],
  call: Pick<CallCandidate, "receiverType" | "inheritedFrom">,
  origin: PluginInputOrigin,
): boolean {
  if (receiverTypeFromMatchingModule(imports, call.receiverType, origin, isTypeormModule))
    return true
  return call.inheritedFrom !== undefined && isTypeormModule(call.inheritedFrom.source)
}

/**
 * The names TypeORM's documentation gives the receivers whose `insert`, `update`, `delete`,
 * `transaction` and `query` are its own: `this.usersRepository.delete(id)`, `manager.update(…)`.
 */
export function namesTypeormReceiver(segment: string): boolean {
  if (segment === "em") return true
  const words = identifierWords(segment)
  const last = words.at(-1)
  const before = words.at(-2)
  if (last === "repository" || last === "repo") return true
  if (last === "manager") return before === undefined || before === "entity"
  return (last === "source" && before === "data") || (last === "runner" && before === "query")
}

export function classificationConfidence(
  clientSegment: string | undefined,
  call: CallCandidate,
  maxArguments: number,
): Confidence {
  return receiverConfidence(clientSegment, call, maxArguments, namesDrizzleClient)
}
