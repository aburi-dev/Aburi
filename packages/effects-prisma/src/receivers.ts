import {
  identifierMentions,
  identifierWords,
  matchesModuleOrSubpath,
  type PluginInputOrigin,
  receiverConfidence,
  receiverTypeFromMatchingModule,
} from "@aburi/plugin-registry/plugin-input"
import type { CallCandidate, Confidence, ImportEdge } from "@aburi/types"

const PRISMA_CLIENT_WORDS_LIST = ["prisma", "db", "database", "orm", "tx", "trx"] as const

export type PrismaClientWord = (typeof PRISMA_CLIENT_WORDS_LIST)[number]

export const PRISMA_CLIENT_WORDS: ReadonlySet<PrismaClientWord> = new Set(PRISMA_CLIENT_WORDS_LIST)

export function namesPrismaClient(segment: string): boolean {
  return identifierMentions(segment, PRISMA_CLIENT_WORDS as ReadonlySet<string>)
}

// Another ORM's client words too, since it is that ORM's `<client>.<verb>` the model gate keeps out.
const CLIENT_BINDING_WORDS: ReadonlySet<string> = new Set([
  ...PRISMA_CLIENT_WORDS_LIST,
  "drizzle",
  "conn",
  "connection",
])

export function isClientBindingWord(segment: string): boolean {
  return CLIENT_BINDING_WORDS.has(segment)
}

const isTypeormModule = matchesModuleOrSubpath("typeorm")

/**
 * A receiver declared with a TypeORM class, or with a workspace class that inherits the member
 * called from one, is TypeORM's: `this.users.update(…)` beside `users: Repository<User>`.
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
 * The names TypeORM's documentation gives its receivers, which have a delegate's shape in front of
 * a verb: `this.usersRepository.update(…)`, `this.dataSource.manager.delete(…)`.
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

export const PRISMA_DELEGATE_MAX_ARGUMENTS = 1
export const PRISMA_TRANSACTION_MAX_ARGUMENTS = 2

export function classificationConfidence(
  clientSegment: string | undefined,
  call: CallCandidate,
  maxArguments: number,
): Confidence {
  return receiverConfidence(clientSegment, call, maxArguments, namesPrismaClient)
}
