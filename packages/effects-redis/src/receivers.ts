import { identifierWords } from "@aburi/plugin-registry/plugin-input"
import type { RedisRole } from "./clients"
import { methodCommand } from "./commands"

/**
 * The methods that give back the client they are called on, or one like it: an event emitter's
 * `on`, `once` and `off`, a `duplicate`, and node-redis's clients with other options or a pool of
 * them.
 */
const CLIENT_METHODS: ReadonlySet<string> = new Set([
  "on",
  "once",
  "off",
  "duplicate",
  "withTypeMapping",
  "withCommandOptions",
  "withAbortSignal",
  "asap",
  "legacy",
  "createPool",
])

/** The methods that open a pipeline: `MULTI` and ioredis's and Upstash's batch. */
const PIPELINE_OPENERS: ReadonlySet<string> = new Set(["multi", "pipeline"])

/** node-redis queues a command it has no method for through `addCommand`. */
const ADD_COMMAND = "addCommand"

export function opensPipeline(member: string): boolean {
  return PIPELINE_OPENERS.has(identifierWords(member).join(""))
}

/**
 * The role of what the members a chain calls off a receiver give back, `null` past one that gives
 * back no client or pipeline. A pipeline's command queues itself and gives the pipeline back.
 */
export function memberRole(role: RedisRole, members: readonly string[]): RedisRole | null {
  let held: RedisRole | null = role
  for (const member of members) {
    if (held === "client") {
      held = CLIENT_METHODS.has(member) ? "client" : opensPipeline(member) ? "pipeline" : null
    } else if (held === "pipeline") {
      held = member === ADD_COMMAND || methodCommand(member) !== null ? "pipeline" : null
    }
  }
  return held
}

const REDIS_NAMES: ReadonlySet<string> = new Set(["redis", "valkey"])

/** node-redis's documentation names a client `client`, and one it subscribes on `subscriber`. */
const CLIENT_ROLE_NAMES: ReadonlySet<string> = new Set(["client", "subscriber", "publisher"])

/** The words that may stand before a role name: `redisClient`, and Socket.IO's `pubClient`. */
const CLIENT_QUALIFIERS: ReadonlySet<string> = new Set(["redis", "valkey", "pub", "sub"])

/**
 * What a receiver's name says of it: `redis` where its last word is `redis` or `valkey`
 * (`redis`, `this.cacheRedis`), `client` where that word is `client`, `subscriber` or `publisher`,
 * alone or after those and `pub` or `sub` (`client`, `redisClient`, `pubClient`), and `null` for
 * any other name: `httpClient` and `redisService` say nothing of a Redis client.
 */
export function redisClientName(segment: string): "redis" | "client" | null {
  const words = identifierWords(segment)
  const last = words.at(-1)
  if (last === undefined) return null
  if (REDIS_NAMES.has(last)) return "redis"
  const qualified = words.slice(0, -1).every((word) => CLIENT_QUALIFIERS.has(word))
  return CLIENT_ROLE_NAMES.has(last) && qualified ? "client" : null
}
