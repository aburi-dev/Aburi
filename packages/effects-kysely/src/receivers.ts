import {
  exportedNamesOf,
  type ImportedReceiver,
  identifierMentions,
  packagePathOfReference,
} from "@aburi/plugin-registry/plugin-input"
import { isKyselyModule } from "./imports"
import type { KyselyReceiver } from "./methods"

const KYSELY_CLIENT_WORDS_LIST = [
  "kysely",
  "db",
  "database",
  "trx",
  "tx",
  "conn",
  "connection",
] as const

export type KyselyClientWord = (typeof KYSELY_CLIENT_WORDS_LIST)[number]

export const KYSELY_CLIENT_WORDS: ReadonlySet<KyselyClientWord> = new Set(KYSELY_CLIENT_WORDS_LIST)

const MIGRATOR_WORDS: ReadonlySet<string> = new Set(["migrator"])

export function namesKyselyClient(segment: string): boolean {
  return identifierMentions(segment, KYSELY_CLIENT_WORDS as ReadonlySet<string>)
}

export function namesKyselyMigrator(segment: string): boolean {
  return identifierMentions(segment, MIGRATOR_WORDS)
}

export function namerFor(receiver: KyselyReceiver): (segment: string) => boolean {
  return receiver === "migrator" ? namesKyselyMigrator : namesKyselyClient
}

const CLIENT_TYPES: ReadonlySet<string> = new Set([
  "Kysely",
  "Transaction",
  "ControlledTransaction",
])

/** The classes whose instances run a statement: the client, a transaction's, and the migrator. */
const INSTANCE_TYPES: Readonly<Record<KyselyReceiver, ReadonlySet<string>>> = {
  client: CLIENT_TYPES,
  schema: CLIENT_TYPES,
  migrator: new Set(["Migrator"]),
}

/** `export const db = new Kysely<DB>(…)`, or one declared with such a type, in another module. */
export function madeByKysely(imported: ImportedReceiver | null, receiver: KyselyReceiver): boolean {
  if (imported === null || imported.members.length > 0 || imported.value.type === undefined) {
    return false
  }
  const { source, path } = packagePathOfReference(imported.value.type)
  const [name, ...rest] = exportedNamesOf(path)
  return isKyselyModule(source) && rest.length === 0 && INSTANCE_TYPES[receiver].has(name ?? "")
}
