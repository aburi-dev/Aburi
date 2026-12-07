import {
  namesPrismaClient,
  PRISMA_CLIENT_WORDS,
  receiverConfidence,
} from "@aburi/plugin-registry/plugin-input"
import type { CallCandidate, Confidence } from "@aburi/types"

export {
  namesPrismaClient,
  PRISMA_CLIENT_WORDS,
  type PrismaClientWord,
} from "@aburi/plugin-registry/plugin-input"

// Another ORM's client words too, since it is that ORM's `<client>.<verb>` the model gate keeps out.
const CLIENT_BINDING_WORDS: ReadonlySet<string> = new Set<string>([
  ...PRISMA_CLIENT_WORDS,
  "drizzle",
  "conn",
  "connection",
])

export function isClientBindingWord(segment: string): boolean {
  return CLIENT_BINDING_WORDS.has(segment)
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
