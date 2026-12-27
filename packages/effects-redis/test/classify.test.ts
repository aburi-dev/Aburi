import { importEdge, makeCall, makeCtx } from "@aburi/test-support"
import type {
  CallCandidate,
  EffectClassification,
  EffectDecline,
  ImportEdge,
  ImportedValue,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import { classifyRedisCall } from "../src/index"

const IOREDIS = importEdge({ source: "ioredis", symbols: ["default as Redis", "Cluster"] })
const IOREDIS_NAMED = importEdge({ source: "ioredis", symbols: ["Redis", "ChainableCommander"] })
/** `const IORedis = require("ioredis")`, which binds the module whole. */
const IOREDIS_REQUIRED = importEdge({
  source: "ioredis",
  symbols: "*",
  namespaceBinding: "IORedis",
})
const IOVALKEY = importEdge({ source: "iovalkey", symbols: ["default as Valkey"] })
const IOVALKEY_NAMED = importEdge({ source: "iovalkey", symbols: ["Valkey"] })
const NODE_REDIS = importEdge({
  source: "redis",
  symbols: ["createClient", "createCluster", "RedisClientType"],
})
const NODE_REDIS_CLIENT = importEdge({ source: "@redis/client", symbols: ["RedisClient"] })
/** `import redis from "redis"`, whose CommonJS module object carries the exports. */
const NODE_REDIS_DEFAULT = importEdge({ source: "redis", symbols: ["default as redis"] })
const UPSTASH = importEdge({ source: "@upstash/redis/cloudflare", symbols: ["Redis"] })
/** `export { Redis } from "ioredis"` in a workspace barrel, as the scan follows it. */
const BARREL = importEdge({
  source: "./db",
  symbols: ["Redis"],
  origins: new Map([["Redis", "ioredis"]]),
})

/** `import { RedisService } from "./redis.service"`, a class of the workspace that holds a client. */
const HOLDER = importEdge({
  source: "./redis.service",
  symbols: ["RedisService"],
  upstream: new Map([["RedisService", ["ioredis"]]]),
})

/** `import { cache } from "./cache"`, where `./cache` declares `cache` as `value` says. */
const imported = (value: ImportedValue, upstream: readonly string[] = ["ioredis"]): ImportEdge =>
  importEdge({
    source: "./cache",
    symbols: ["cache"],
    values: new Map([["cache", value]]),
    upstream: new Map([["cache", [...upstream]]]),
  })

/** `import * as db from "./db"`, where `./db` declares `redis` as `value` says. */
const namespaceOf = (value: ImportedValue): ImportEdge =>
  importEdge({
    source: "./db",
    symbols: "*",
    namespaceBinding: "db",
    values: new Map([["redis", value]]),
  })

const classify = (
  call: CallCandidate,
  imports: readonly ImportEdge[] = [IOREDIS],
): EffectClassification | EffectDecline | null =>
  classifyRedisCall(call, makeCtx({ imports: [...imports] }))

const typed = (
  target: string,
  receiverType: string,
  overrides: Partial<CallCandidate> = {},
): CallCandidate => makeCall({ target, receiverType, ...overrides })

const madeBy = (
  target: string,
  receiverCall: string,
  overrides: Partial<CallCandidate> = {},
): CallCandidate =>
  makeCall({ target, receiverCall: { target: receiverCall, line: 1 }, ...overrides })

/** `get` with one key, as each client writes it. */
const getKey = { argumentCount: 1, literalArgs: ["k"] }

/** `set` of one key to a value. */
const setKey = { argumentCount: 2, literalArgs: ["k", "v"] }

const summary = (answer: EffectClassification | EffectDecline | null): string | null => {
  if (answer === null) return null
  if ("declined" in answer) return `declined ${answer.declined}`
  return `${answer.effectId} ${answer.confidence} ${answer.derivedBy}`
}

describe("classifyRedisCall — the receivers it places", () => {
  it.each<[string, CallCandidate, readonly ImportEdge[], string]>([
    [
      "an ioredis client its type declares, through the default import",
      typed("this.redis.get", "Redis", getKey),
      [IOREDIS],
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "an ioredis client through the named import",
      typed("this.redis.get", "Redis", getKey),
      [IOREDIS_NAMED],
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "an ioredis cluster",
      typed("cluster.get", "Cluster", getKey),
      [IOREDIS],
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "an ioredis cluster through the client's static member",
      typed("cluster.get", "Redis.Cluster", getKey),
      [IOREDIS],
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "an ioredis client the module required whole",
      typed("redis.get", "IORedis", getKey),
      [IOREDIS_REQUIRED],
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "an iovalkey client",
      typed("valkey.get", "Valkey", getKey),
      [IOVALKEY],
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "an iovalkey client through its named export",
      typed("valkey.get", "Valkey", getKey),
      [IOVALKEY_NAMED],
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "an iovalkey cluster through the client's static member",
      typed("cluster.get", "Valkey.Cluster", getKey),
      [IOVALKEY_NAMED],
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "a node-redis client its type declares",
      typed("this.client.get", "RedisClientType", getKey),
      [NODE_REDIS],
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "a field that goes by a client's name, whatever workspace function initializes it",
      madeBy("this.redis.get", "openStore", getKey),
      [IOREDIS],
      "x-redis:read medium effects-plugin:redis:get:k",
    ],
    [
      "a node-redis client its class declares",
      typed("this.client.get", "RedisClient", getKey),
      [NODE_REDIS_CLIENT],
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "an Upstash client, through a runtime's entry point",
      typed("redis.get", "Redis", getKey),
      [UPSTASH],
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "a client whose class a workspace barrel re-exports",
      typed("redis.get", "Redis", getKey),
      [BARREL],
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "an ioredis pipeline its type declares",
      typed("batch.set", "ChainableCommander", { argumentCount: 2, literalArgs: ["k", "v"] }),
      [IOREDIS_NAMED],
      "x-redis:write high effects-plugin:redis:set:k",
    ],
    [
      "a workspace class that inherits the command from a client",
      typed("this.get", "Cache", {
        ...getKey,
        inheritedFrom: { written: "Redis", source: "ioredis", imported: "default" },
      }),
      [],
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "a client node-redis's factory makes",
      madeBy("client.get", "createClient", getKey),
      [NODE_REDIS],
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "a client the factory makes, past the listener added to it",
      madeBy("client.get", "createClient.on", getKey),
      [NODE_REDIS],
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "a cluster through CommonJS's module object",
      madeBy("cluster.get", "redis.createCluster", getKey),
      [NODE_REDIS_DEFAULT],
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "a client a class's static factory makes",
      madeBy("redis.get", "Redis.fromEnv", getKey),
      [UPSTASH],
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "a transaction a made client opens",
      madeBy("tx.set", "createClient.multi", { argumentCount: 2, literalArgs: ["k", "v"] }),
      [NODE_REDIS],
      "x-redis:write high effects-plugin:redis:set:k",
    ],
    [
      "an imported client its module constructs",
      makeCall({ target: "cache.get", importedReceiver: true, ...getKey }),
      [imported({ type: { written: "Redis", source: "ioredis", imported: "default" } })],
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "an imported client its module makes with a factory",
      makeCall({ target: "cache.get", importedReceiver: true, ...getKey }),
      [
        imported({
          call: { written: "createClient.on", source: "redis", imported: "createClient" },
        }),
      ],
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "a member of a namespace import",
      makeCall({ target: "db.redis.get", importedReceiver: true, ...getKey }),
      [namespaceOf({ type: { written: "Redis", source: "ioredis", imported: "Redis" } })],
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "a pipeline an imported client opens",
      madeBy("p.set", "cache.pipeline", { argumentCount: 2, literalArgs: ["k", "v"] }),
      [imported({ type: { written: "Redis", source: "ioredis", imported: "default" } })],
      "x-redis:write high effects-plugin:redis:set:k",
    ],
    [
      "a client through a computed member",
      typed("clients.<computed>.get", "Redis", { ...getKey, dynamicReceiver: true }),
      [IOREDIS],
      "x-redis:read medium effects-plugin:redis:get:k",
    ],
  ])("places %s", (_, call, imports, expected) => {
    expect(summary(classify(call, imports))).toBe(expected)
  })

  it.each<[string, string, "declared" | "made"]>([
    ["ioredis", "Redis", "declared"],
    ["ioredis", "Cluster", "declared"],
    ["ioredis", "Redis.Cluster", "declared"],
    ["ioredis", "RedisCommander", "declared"],
    ["ioredis", "Pipeline", "declared"],
    ["ioredis", "ChainableCommander", "declared"],
    ["redis", "RedisClient", "declared"],
    ["redis", "RedisClientPool", "declared"],
    ["redis", "RedisCluster", "declared"],
    ["redis", "RedisSentinel", "declared"],
    ["redis", "RedisSentinelClient", "declared"],
    ["redis", "RedisClientType", "declared"],
    ["redis", "RedisClientPoolType", "declared"],
    ["redis", "RedisClusterType", "declared"],
    ["redis", "RedisSentinelType", "declared"],
    ["redis", "RedisSentinelClientType", "declared"],
    ["@redis/client/dist/lib/client/multi-command", "RedisClientMultiCommandType", "declared"],
    ["@redis/client/dist/lib/cluster/multi-command", "RedisClusterMultiCommandType", "declared"],
    ["@redis/client/dist/lib/sentinel/multi-commands", "RedisSentinelMultiCommandType", "declared"],
    ["redis", "createClient", "made"],
    ["redis", "createClientPool", "made"],
    ["redis", "createCluster", "made"],
    ["redis", "createSentinel", "made"],
    ["redis", "createMultiDbClient", "made"],
    ["redis", "createMultiDbClientPool", "made"],
    ["redis", "createMultiDbCluster", "made"],
    ["redis", "createMultiDbSentinel", "made"],
    ["@redis/client", "RedisClient.create", "made"],
    ["@redis/client", "RedisClientPool.create", "made"],
    ["@redis/client", "RedisCluster.create", "made"],
    ["@redis/client", "RedisSentinel.create", "made"],
    ["@upstash/redis", "Redis", "declared"],
    ["@upstash/redis", "Pipeline", "declared"],
    ["@upstash/redis", "Redis.fromEnv", "made"],
  ])("places what %s's %s is %s by", (source, exported, by) => {
    const imports = [importEdge({ source, symbols: [exported.split(".")[0] ?? exported] })]
    const call =
      by === "declared"
        ? typed("store.get", exported, getKey)
        : madeBy("store.get", exported, getKey)
    expect(summary(classify(call, imports))).toBe("x-redis:read high effects-plugin:redis:get:k")
  })

  it.each([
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
  ])("places a client past its %s", (method) => {
    expect(
      summary(classify(madeBy("client.get", `createClient.${method}`, getKey), [NODE_REDIS])),
    ).toBe("x-redis:read high effects-plugin:redis:get:k")
  })

  it.each<[string, string, string]>([
    ["a command that neither reads nor writes", "createClient.multi.ping", "high"],
    ["node-redis's addCommand", "createClient.multi.addCommand", "high"],
    ["ioredis's call", "this.redis.pipeline.call", "medium"],
    ["ioredis's callBuffer", "this.redis.pipeline.callBuffer", "medium"],
    ["a command that selects a database", "this.redis.multi.select", "medium"],
  ])("places a pipeline past %s", (_, receiverCall, confidence) => {
    expect(summary(classify(madeBy("tx.set", receiverCall, setKey), [NODE_REDIS]))).toBe(
      `x-redis:write ${confidence} effects-plugin:redis:set:k`,
    )
  })

  it.each<[string, CallCandidate, readonly ImportEdge[], string]>([
    [
      "a client an awaited call gives back, by the name node-redis gives it",
      makeCall({ target: "client.get", localHead: true, ...getKey }),
      [NODE_REDIS],
      "x-redis:read medium effects-plugin:redis:get:k",
    ],
    [
      "a field named after Redis",
      makeCall({ target: "this.cacheRedis.get", ...getKey }),
      [IOREDIS],
      "x-redis:read medium effects-plugin:redis:get:k",
    ],
    [
      "a client a named one duplicates",
      madeBy("subscriber.subscribe", "pubClient.duplicate", {
        argumentCount: 2,
        literalArgs: ["news", null],
      }),
      [NODE_REDIS],
      "event.subscribe medium effects-plugin:redis:subscribe:news",
    ],
    [
      "a pipeline opened on a receiver nothing places",
      madeBy("this.store.multi.set.get", "this.store.multi.set", getKey),
      [IOREDIS],
      "x-redis:read medium effects-plugin:redis:get:k",
    ],
    [
      "a client a service the file imports holds, by a name that says Redis",
      makeCall({ target: "this.redisService.redis.get", ...getKey }),
      [HOLDER],
      "x-redis:read medium effects-plugin:redis:get:k",
    ],
    [
      "a type alias the module declares",
      typed("this.redis.get", "RedisClient", getKey),
      [NODE_REDIS],
      "x-redis:read medium effects-plugin:redis:get:k",
    ],
    [
      "a type alias a module that imports Redis declares",
      typed("this.redis.get", "RedisClient", getKey),
      [
        importEdge({
          source: "./redis",
          symbols: ["RedisClient"],
          upstream: new Map([["RedisClient", ["redis"]]]),
        }),
      ],
      "x-redis:read medium effects-plugin:redis:get:k",
    ],
    [
      "a client imported from a module that imports Redis and declares it without a type or a call",
      makeCall({ target: "redis.get", importedReceiver: true, ...getKey }),
      [
        importEdge({
          source: "./redis",
          symbols: ["redis"],
          upstream: new Map([["redis", ["redis"]]]),
        }),
      ],
      "x-redis:read medium effects-plugin:redis:get:k",
    ],
    [
      "a transaction a client the chain does not place opens",
      madeBy("tx.set", "client.multi", setKey),
      [NODE_REDIS],
      "x-redis:write medium effects-plugin:redis:set:k",
    ],
    [
      "a client TypeScript's ReturnType declares",
      typed("this.client.get", "ReturnType", getKey),
      [NODE_REDIS],
      "x-redis:read medium effects-plugin:redis:get:k",
    ],
    [
      "a client TypeScript's Awaited declares",
      typed("this.client.get", "Awaited", getKey),
      [NODE_REDIS],
      "x-redis:read medium effects-plugin:redis:get:k",
    ],
    [
      "a client TypeScript's InstanceType declares",
      typed("this.redis.get", "InstanceType", getKey),
      [IOREDIS],
      "x-redis:read medium effects-plugin:redis:get:k",
    ],
    [
      "a client TypeScript's NonNullable declares",
      typed("this.redis.get", "NonNullable", getKey),
      [IOREDIS],
      "x-redis:read medium effects-plugin:redis:get:k",
    ],
  ])("places by its name %s, at medium", (_, call, imports, expected) => {
    expect(summary(classify(call, imports))).toBe(expected)
  })

  it.each<[string, CallCandidate, readonly ImportEdge[]]>([
    ["a receiver of another type", typed("this.cache.get", "Map", getKey), [IOREDIS]],
    [
      "a workspace class that wraps a client without extending it",
      typed("this.redis.get", "RedisService", getKey),
      [IOREDIS, importEdge({ source: "./redis.service", symbols: ["RedisService"] })],
    ],
    [
      "an ioredis export that is no client",
      typed("options.get", "RedisOptions", getKey),
      [IOREDIS_NAMED],
    ],
    [
      "another package's type, whatever it is called",
      typed("this.redis.get", "RedisClient", getKey),
      [NODE_REDIS, importEdge({ source: "redis-like", symbols: ["RedisClient"] })],
    ],
    [
      "a workspace class named after Redis that inherits the call from another package",
      typed("this.get", "RedisStore", {
        ...getKey,
        inheritedFrom: { written: "Store", source: "cache-manager", imported: "Store" },
      }),
      [IOREDIS],
    ],
    [
      "a receiver a workspace function gives back",
      madeBy("this.getClient.get", "this.getClient", { ...getKey, dynamicReceiver: true }),
      [IOREDIS],
    ],
    [
      "a client-like name a workspace function gives back",
      madeBy("redisClient.get", "makeRedisClient", getKey),
      [IOREDIS],
    ],
    [
      "a name Redis never gives a client",
      makeCall({ target: "httpClient.get", ...getKey }),
      [IOREDIS],
    ],
    [
      "a client's name in a file that does not reach Redis",
      makeCall({ target: "client.get", ...getKey }),
      [],
    ],
    [
      "a client's name in a file that reaches Redis only through a module it imports",
      makeCall({ target: "this.client.get", ...getKey }),
      [HOLDER],
    ],
    [
      "an imported name another package's call makes",
      makeCall({ target: "cache.get", importedReceiver: true, ...getKey }),
      [
        imported({ call: { written: "axios.create", source: "axios", imported: "default" } }, [
          "axios",
        ]),
      ],
    ],
    [
      "a name a module without Redis declares",
      makeCall({ target: "redis.get", importedReceiver: true, ...getKey }),
      [
        IOREDIS,
        importEdge({
          source: "./memory",
          symbols: ["redis"],
          upstream: new Map([["redis", ["lru-cache"]]]),
        }),
      ],
    ],
    [
      "a Redis module's own namespace",
      makeCall({ target: "this.redis.json.get", ...getKey }),
      [IOREDIS],
    ],
    [
      "what a pipeline's exec gives back",
      madeBy("replies.get", "createClient.multi.exec", getKey),
      [NODE_REDIS],
    ],
    [
      "a member named after a pipeline",
      makeCall({ target: "this.opts.pipeline.keys", argumentCount: 1, literalArgs: ["p"] }),
      [IOREDIS],
    ],
    [
      "a utility type over a receiver its name does not place",
      typed("this.cache.get", "ReturnType", getKey),
      [NODE_REDIS],
    ],
    ["a client's construction", typed("Redis", "Redis", { inNew: true }), [IOREDIS]],
    ["a call of a name alone", makeCall({ target: "get", ...getKey }), [IOREDIS]],
  ])("leaves alone %s", (_, call, imports) => {
    expect(classify(call, imports)).toBeNull()
  })
})

describe("classifyRedisCall — the command a call sends", () => {
  const redis = (
    method: string,
    args: readonly (string | null)[] = [],
    overrides: Partial<CallCandidate> = {},
  ) =>
    typed(`this.redis.${method}`, "Redis", {
      argumentCount: args.length,
      literalArgs: [...args],
      ...overrides,
    })

  it.each<[string, CallCandidate, string]>([
    [
      "a key a template spells",
      redis("get", [null], { templateArgs: [["session:", ""]] }),
      "x-redis:read high effects-plugin:redis:get:session:*",
    ],
    [
      "a key held in a variable",
      redis("get", [null]),
      "x-redis:read high effects-plugin:redis:get:*",
    ],
    [
      "node-redis's camelCase",
      redis("hGetAll", ["h"]),
      "x-redis:read high effects-plugin:redis:hgetall:h",
    ],
    [
      "node-redis's upper case",
      redis("HGETALL", ["h"]),
      "x-redis:read high effects-plugin:redis:hgetall:h",
    ],
    [
      "a form node-redis names in upper case",
      redis("ZRANGE_WITHSCORES", ["z", "0", "-1"]),
      "x-redis:read high effects-plugin:redis:zrange:z",
    ],
    [
      "a form node-redis names in camelCase",
      redis("zRangeWithScores", ["z", "0", "-1"]),
      "x-redis:read high effects-plugin:redis:zrange:z",
    ],
    [
      "node-redis's iterator",
      redis("hScanNoValuesIterator", ["h"]),
      "x-redis:read high effects-plugin:redis:hscan:h",
    ],
    [
      "ioredis's Buffer form",
      redis("getBuffer", ["k"]),
      "x-redis:read high effects-plugin:redis:get:k",
    ],
    [
      "ioredis's stream",
      redis("hscanStream", ["h"]),
      "x-redis:read high effects-plugin:redis:hscan:h",
    ],
    [
      "a read-only form",
      redis("geoRadiusByMemberRo", ["g"]),
      "x-redis:read high effects-plugin:redis:georadiusbymember_ro:g",
    ],
    [
      "a write that may store",
      redis("sortStore", ["l", "dest"]),
      "x-redis:write high effects-plugin:redis:sort:l",
    ],
    [
      "a subcommand node-redis names",
      redis("xGroupCreate", ["s", "g", "$"]),
      "x-redis:write high effects-plugin:redis:xgroup|create:s",
    ],
    [
      "a subcommand ioredis passes first",
      redis("xgroup", ["CREATE", "s", "g", "$"]),
      "x-redis:write high effects-plugin:redis:xgroup|create:s",
    ],
    [
      "a subcommand that reads",
      redis("object", ["ENCODING", "k"]),
      "x-redis:read high effects-plugin:redis:object|encoding:k",
    ],
    [
      "a command ioredis's call names",
      redis("call", ["SET", "k", "v"]),
      "x-redis:write high effects-plugin:redis:set:k",
    ],
    [
      "a subcommand ioredis's call names",
      redis("call", ["XINFO", "STREAM", "s"]),
      "x-redis:read high effects-plugin:redis:xinfo|stream:s",
    ],
    [
      "one key of a command that takes several",
      redis("del", ["a"]),
      "x-redis:write high effects-plugin:redis:del:a",
    ],
    ["several keys", redis("del", ["a", "b"]), "x-redis:write high effects-plugin:redis:del:*"],
    [
      "one key and its value",
      redis("mset", ["a", "1"]),
      "x-redis:write high effects-plugin:redis:mset:a",
    ],
    [
      "several keys and their values",
      redis("mset", ["a", "1", "b", "2"]),
      "x-redis:write high effects-plugin:redis:mset:*",
    ],
    [
      "one key before a timeout",
      redis("blpop", ["jobs", "0"]),
      "x-redis:write high effects-plugin:redis:blpop:jobs",
    ],
    [
      "a source and a destination",
      redis("rename", ["a", "b"]),
      "x-redis:write high effects-plugin:redis:rename:*",
    ],
    [
      "a pattern, which is no key",
      redis("keys", ["user:*"]),
      "x-redis:read high effects-plugin:redis:keys:*",
    ],
    [
      "a read-only script",
      redis("evalRo", ["return 1", "0"]),
      "x-redis:read high effects-plugin:redis:eval_ro:*",
    ],
    [
      "a message published",
      redis("publish", ["news", "hello"]),
      "event.publish high effects-plugin:redis:publish:news",
    ],
    [
      "a sharded message published",
      redis("sPublish", ["news", "hello"]),
      "event.publish high effects-plugin:redis:spublish:news",
    ],
    [
      "a channel node-redis subscribes with its listener",
      redis("subscribe", ["news", null]),
      "event.subscribe high effects-plugin:redis:subscribe:news",
    ],
    [
      "several channels ioredis subscribes",
      redis("subscribe", ["news", "sport"]),
      "event.subscribe high effects-plugin:redis:subscribe:*",
    ],
    [
      "a pattern subscribed",
      redis("pSubscribe", ["news:*", null]),
      "event.subscribe high effects-plugin:redis:psubscribe:news:*",
    ],
    [
      "a count node-redis's form names",
      redis("lPopCount", ["l", "2"]),
      "x-redis:write high effects-plugin:redis:lpop:l",
    ],
    [
      "values node-redis's form adds",
      redis("hRandFieldCountWithValues", ["h", "2"]),
      "x-redis:read high effects-plugin:redis:hrandfield:h",
    ],
    [
      "a stream node-redis's form leaves uncreated",
      redis("xAddNoMkStream", ["s", "*", null]),
      "x-redis:write high effects-plugin:redis:xadd:s",
    ],
    [
      "the matches of two keys",
      redis("lcsIdxWithMatchLen", ["a", "b"]),
      "x-redis:read high effects-plugin:redis:lcs:*",
    ],
    [
      "a vector node-redis reads raw",
      redis("vEmbRaw", ["v", "e"]),
      "x-redis:read high effects-plugin:redis:vemb:v",
    ],
    [
      "a rank with its score",
      redis("zRankWithScore", ["z", "m"]),
      "x-redis:read high effects-plugin:redis:zrank:z",
    ],
    [
      "pending entries node-redis's form ranges",
      redis("xPendingRange", ["s", "g", "-", "+", "10"]),
      "x-redis:read high effects-plugin:redis:xpending:s",
    ],
    [
      "node-redis's iterator over a hash's values",
      redis("hScanValuesIterator", ["h"]),
      "x-redis:read high effects-plugin:redis:hscan:h",
    ],
    [
      "ioredis's stream of Buffers",
      redis("scanBufferStream"),
      "x-redis:read high effects-plugin:redis:scan:*",
    ],
    [
      "a message ioredis's call publishes",
      redis("call", ["PUBLISH", "news", "hello"]),
      "event.publish high effects-plugin:redis:publish:news",
    ],
    [
      "a channel ioredis's call subscribes",
      redis("call", ["SUBSCRIBE", "news"]),
      "event.subscribe high effects-plugin:redis:subscribe:news",
    ],
    [
      "channels ioredis's call subscribes",
      redis("call", ["SUBSCRIBE", "news", "sport"]),
      "event.subscribe high effects-plugin:redis:subscribe:*",
    ],
    [
      "several keys ioredis's call deletes",
      redis("call", ["DEL", "a", "b"]),
      "x-redis:write high effects-plugin:redis:del:*",
    ],
    [
      "several keys before a timeout",
      redis("blpop", ["a", "b", "0"]),
      "x-redis:write high effects-plugin:redis:blpop:*",
    ],
    [
      "a destination and the keys it stores from",
      redis("zunionstore", ["dest", "2", "a", "b"]),
      "x-redis:write high effects-plugin:redis:zunionstore:*",
    ],
  ])("names %s", (_, call, expected) => {
    expect(summary(classify(call))).toBe(expected)
  })

  it.each<[string, CallCandidate, string]>([
    ["a script", redis("eval", ["return 1", "0"]), "effects-plugin:redis:script"],
    ["a script its digest names", redis("evalsha", [null, "0"]), "effects-plugin:redis:script"],
    ["a function", redis("fCall", ["f", "0"]), "effects-plugin:redis:script"],
    [
      "a command ioredis's call does not spell",
      redis("call", [null, "k"]),
      "effects-plugin:redis:command",
    ],
    ["node-redis's sendCommand", redis("sendCommand", [null]), "effects-plugin:redis:command"],
    [
      "a command node-redis's transaction queues as one array",
      madeBy("tx.addCommand", "createClient.multi", { argumentCount: 1, literalArgs: [null] }),
      "effects-plugin:redis:command",
    ],
    [
      "the commands ioredis's pipeline opens with",
      redis("pipeline", [null]),
      "effects-plugin:redis:command",
    ],
    [
      "the commands ioredis's transaction opens with",
      redis("multi", [null, null], { objectArgs: [null, { pipeline: "true" }] }),
      "effects-plugin:redis:command",
    ],
    [
      "a subcommand the call does not spell",
      redis("xgroup", [null, "s"]),
      "effects-plugin:redis:command",
    ],
  ])("declines %s", (_, call, reason) => {
    expect(classify(call, [IOREDIS, NODE_REDIS])).toEqual({ declined: reason })
  })

  it("leaves alone a method named after a command on a receiver only its name places", () => {
    expect(
      classify(
        makeCall({ target: "this.opts.redis.getCount", argumentCount: 1, literalArgs: ["visits"] }),
      ),
    ).toBeNull()
  })

  it("declines nothing for a receiver only its name places", () => {
    expect(
      classify(makeCall({ target: "client.eval", argumentCount: 1, literalArgs: [null] })),
    ).toBeNull()
  })

  it.each<[string, CallCandidate]>([
    ["a module's command", redis("call", ["JSON.GET", "k"])],
    ["a subcommand that neither reads nor writes", redis("xgroup", ["HELP"])],
    ["one node-redis names", redis("memoryStats")],
    ["a command with no keyspace flag", redis("ping")],
    ["a transaction's watch", redis("watch", ["k"])],
    ["the call that opens a pipeline", redis("multi")],
    [
      "a transaction ioredis opens with its options",
      redis("multi", [null], { objectArgs: [{ pipeline: "false" }] }),
    ],
    [
      "a cluster's transaction opened on the key it routes by",
      madeBy("cluster.multi", "createCluster", { argumentCount: 1, literalArgs: ["user:1"] }),
    ],
    ["the call that sends a pipeline", madeBy("p.exec", "createClient.multi")],
    ["a connection's own upkeep", redis("quit")],
    ["an event emitter's method", redis("setMaxListeners", ["20"])],
    ["a client's method named after a command", redis("getBuiltinCommands")],
    ["a listener", redis("on", ["error", null])],
    ["a command ioredis's call names that neither reads nor writes", redis("call", ["PING"])],
    ["a getter of the workspace's named after a command", redis("getCount", ["visits"])],
    ["a getter of an id", redis("getId")],
    ["a getter of a store", redis("getStore")],
    ["a getter of values", redis("getValues")],
    ["a setter of an id", redis("setId", ["1"])],
    ["a setter of a raw value", redis("setRaw", ["v"])],
    ["a getter of a type's id", redis("typeId")],
    ["a count of keys", redis("keysCount")],
  ])("leaves alone %s", (_, call) => {
    expect(classify(call, [IOREDIS, NODE_REDIS])).toBeNull()
  })
})
