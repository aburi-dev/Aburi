import {
  exportedNamesOf,
  type ImportedReceiver,
  identifierMentions,
  importBindingOf,
  type PluginInputOrigin,
  packagePathOfReference,
} from "@aburi/plugin-registry/plugin-input"
import type { ImportEdge } from "@aburi/types"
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

/**
 * Whether a name says it holds the instance: a client's or a migrator's word. A schema module held
 * apart from its client is called `schema` whoever's it is, so no name places one.
 */
export function namesInstance(instance: KyselyReceiver, segment: string): boolean {
  if (instance === "migrator") return namesKyselyMigrator(segment)
  return instance === "client" && namesKyselyClient(segment)
}

/** The classes whose instances a statement is built on, by what each instance is. */
const INSTANCE_TYPES: Readonly<Record<KyselyReceiver, ReadonlySet<string>>> = {
  client: new Set([
    "Kysely",
    "Transaction",
    "ControlledTransaction",
    "ReadonlyKysely",
    "ReadonlyTransaction",
    "ReadonlyControlledTransaction",
  ]),
  schema: new Set(["SchemaModule"]),
  migrator: new Set(["Migrator"]),
}

/** `export const db = new Kysely<DB>(…)`, or one declared with such a type, in another module. */
export function madeByKysely(imported: ImportedReceiver | null, instance: KyselyReceiver): boolean {
  if (imported === null || imported.members.length > 0 || imported.value.type === undefined) {
    return false
  }
  const { source, path } = packagePathOfReference(imported.value.type)
  const [name, ...rest] = exportedNamesOf(path)
  return isKyselyModule(source) && rest.length === 0 && INSTANCE_TYPES[instance].has(name ?? "")
}

/**
 * The package the type a receiver is declared with comes from: the import binding it, or where that
 * import's re-exports end. `null` for a type no import binds, and for one a workspace module
 * declares.
 */
export function packageOfType(
  imports: readonly ImportEdge[],
  receiverType: string | undefined,
  origin: PluginInputOrigin,
): string | null {
  const [head] = receiverType?.split(".") ?? []
  const bound = head === undefined ? null : importBindingOf(imports, head, origin)
  if (bound === null) return null
  const reexported = bound.edge.origins?.get(bound.imported)
  if (reexported !== undefined) return reexported
  // The scan follows an edge into the workspace, and only there, so one it left is a package's.
  return bound.edge.upstream === undefined ? bound.edge.source : null
}
