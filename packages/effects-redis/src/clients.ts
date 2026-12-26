import {
  exportedNamesOf,
  matchesModuleOrSubpath,
  type PackagePath,
} from "@aburi/plugin-registry/plugin-input"

export const IOREDIS_MODULE = "ioredis"

/** Valkey's fork of ioredis, with its API. */
export const IOVALKEY_MODULE = "iovalkey"

export const NODE_REDIS_MODULE = "redis"

/** node-redis's client alone, which `redis` re-exports with the Redis Stack modules. */
export const NODE_REDIS_CLIENT_MODULE = "@redis/client"

export const UPSTASH_REDIS_MODULE = "@upstash/redis"

/** The packages whose clients the plugin reads commands through. */
export const REDIS_MODULES_LIST: readonly string[] = [
  IOREDIS_MODULE,
  IOVALKEY_MODULE,
  NODE_REDIS_MODULE,
  NODE_REDIS_CLIENT_MODULE,
  UPSTASH_REDIS_MODULE,
]

export const isRedisModule: (source: string) => boolean = matchesModuleOrSubpath(
  ...REDIS_MODULES_LIST,
)

/**
 * What a receiver is to Redis: a `client` sends each command as it is called, and a `pipeline`
 * (a `MULTI` transaction or a batch) queues it until `exec`.
 */
export type RedisRole = "client" | "pipeline"

/**
 * What a name a client package exports is: a `class` or a `type` of a client or a pipeline, or a
 * `factory`, a function that makes a client.
 */
export interface RedisExport {
  readonly role: RedisRole
  readonly made: "class" | "type" | "factory"
}

const CLIENT_CLASS: RedisExport = { role: "client", made: "class" }
const CLIENT_TYPE: RedisExport = { role: "client", made: "type" }
const CLIENT_FACTORY: RedisExport = { role: "client", made: "factory" }
const PIPELINE_CLASS: RedisExport = { role: "pipeline", made: "class" }
const PIPELINE_TYPE: RedisExport = { role: "pipeline", made: "type" }

// The module itself, `""`, is what a default import and CommonJS's `require` bind: ioredis's
// `Redis`, which carries `Cluster` as a static member too.
const IOREDIS_EXPORTS: ReadonlyMap<string, RedisExport> = new Map([
  ["", CLIENT_CLASS],
  ["Redis", CLIENT_CLASS],
  ["Cluster", CLIENT_CLASS],
  ["Redis.Cluster", CLIENT_CLASS],
  ["RedisCommander", CLIENT_CLASS],
  ["Pipeline", PIPELINE_CLASS],
  ["ChainableCommander", PIPELINE_TYPE],
])

// iovalkey names the same class `Valkey` as well.
const IOVALKEY_EXPORTS: ReadonlyMap<string, RedisExport> = new Map([
  ...IOREDIS_EXPORTS,
  ["Valkey", CLIENT_CLASS],
  ["Valkey.Cluster", CLIENT_CLASS],
])

const NODE_REDIS_EXPORTS: ReadonlyMap<string, RedisExport> = new Map([
  ...[
    "createClient",
    "createClientPool",
    "createCluster",
    "createSentinel",
    "createMultiDbClient",
    "createMultiDbClientPool",
    "createMultiDbCluster",
    "createMultiDbSentinel",
    "RedisClient.create",
    "RedisClientPool.create",
    "RedisCluster.create",
    "RedisSentinel.create",
  ].map((name): [string, RedisExport] => [name, CLIENT_FACTORY]),
  ...["RedisClient", "RedisClientPool", "RedisCluster", "RedisSentinel", "RedisSentinelClient"].map(
    (name): [string, RedisExport] => [name, CLIENT_CLASS],
  ),
  ...[
    "RedisClientType",
    "RedisClientPoolType",
    "RedisClusterType",
    "RedisSentinelType",
    "RedisSentinelClientType",
  ].map((name): [string, RedisExport] => [name, CLIENT_TYPE]),
  // `MULTI`'s types, which only the package's own modules export, as
  // `@redis/client/dist/lib/client/multi-command` does.
  ...[
    "RedisClientMultiCommandType",
    "RedisClusterMultiCommandType",
    "RedisSentinelMultiCommandType",
  ].map((name): [string, RedisExport] => [name, PIPELINE_TYPE]),
])

const UPSTASH_EXPORTS: ReadonlyMap<string, RedisExport> = new Map([
  ["Redis", CLIENT_CLASS],
  ["Redis.fromEnv", CLIENT_FACTORY],
  ["Pipeline", PIPELINE_CLASS],
])

const FAMILIES: readonly [(source: string) => boolean, ReadonlyMap<string, RedisExport>][] = [
  [matchesModuleOrSubpath(IOREDIS_MODULE), IOREDIS_EXPORTS],
  [matchesModuleOrSubpath(IOVALKEY_MODULE), IOVALKEY_EXPORTS],
  [matchesModuleOrSubpath(NODE_REDIS_MODULE, NODE_REDIS_CLIENT_MODULE), NODE_REDIS_EXPORTS],
  [matchesModuleOrSubpath(UPSTASH_REDIS_MODULE), UPSTASH_EXPORTS],
]

/** A name read off a client package's export: the export, and the members read off it after. */
export interface ExportedName {
  readonly exported: RedisExport
  readonly members: readonly string[]
}

/**
 * The longest run of a name's path, past CommonJS's module object, that names one of a client
 * package's exports, `null` where none does.
 */
export function redisExportOf({ source, path }: PackagePath): ExportedName | null {
  const exports = FAMILIES.find(([matches]) => matches(source))?.[1]
  if (exports === undefined) return null
  const names = exportedNamesOf(path)
  for (let end = names.length; end >= 0; end--) {
    const exported = exports.get(names.slice(0, end).join("."))
    if (exported !== undefined) return { exported, members: names.slice(end) }
  }
  return null
}

/** The role of a value a type, or a class, a client package exports is declared with. */
export function declaredRedisRole(path: PackagePath): RedisRole | null {
  const name = redisExportOf(path)
  if (name === null || name.members.length > 0 || name.exported.made === "factory") return null
  return name.exported.role
}
