import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { redisEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("redis-effects")

interface Scanned {
  readonly symbols: Record<string, object>
  readonly declined: readonly string[]
}

async function scan(ids: readonly string[]): Promise<Scanned> {
  const result = await scanWith(workspace.root, {
    languages: [langTypescriptPlugin],
    effects: [redisEffectsPlugin],
  })
  const symbols = Object.fromEntries(
    ids.map((id) => {
      const symbol = symbolById(result, id)
      return [
        symbol.name,
        {
          effects: symbol.effects.map(
            (effect) => `${effect.id} ${effect.target} ${effect.confidence} ${effect.derivedBy}`,
          ),
          calls: symbol.calls.map((call) => call.target),
        },
      ]
    }),
  )
  const declined = (result.ir.stats.declinedCalls ?? []).map(
    (call) => `${call.target} ${call.reason}`,
  )
  return { symbols, declined }
}

describe("scan — Redis", () => {
  it("records what a NestJS service sends through the ioredis client injected into it, a command at a time and through a pipeline, and what another sends through the service's client", async () => {
    await workspace.writeSources({
      "src/sessions.service.ts": [
        'import { Injectable } from "@nestjs/common"',
        'import { InjectRedis } from "@nestjs-modules/ioredis"',
        'import Redis from "ioredis"',
        "",
        "@Injectable()",
        "export class SessionsService {",
        "  private readonly recent = new Map<string, string>()",
        "",
        "  constructor(@InjectRedis() readonly redis: Redis) {}",
        "",
        "  async find(id: string) {",
        "    const cached = this.recent.get(id)",
        `    return cached ?? (await this.redis.hgetall(\`session:\${id}\`))`,
        "  }",
        "",
        "  async touch(id: string) {",
        "    await this.redis",
        "      .pipeline()",
        `      .hset(\`session:\${id}\`, { seen: Date.now() })`,
        `      .expire(\`session:\${id}\`, 3600)`,
        "      .exec()",
        "  }",
        "",
        "  async end(ids: string[]) {",
        '    await this.redis.del("sessions:count", ...ids)',
        '    await this.redis.publish("sessions", "ended")',
        "  }",
        "}",
      ],
      "src/tokens.service.ts": [
        'import { Injectable } from "@nestjs/common"',
        'import { SessionsService } from "./sessions.service"',
        "",
        "@Injectable()",
        "export class TokensService {",
        "  constructor(private readonly sessions: SessionsService) {}",
        "",
        "  async revoke(token: string) {",
        `    await this.sessions.redis.setex(\`revoked:\${token}\`, 3600, 1)`,
        "  }",
        "}",
      ],
    })
    expect(
      await scan([
        ...["find", "touch", "end"].map(
          (method) => `ts:src/sessions.service.ts#SessionsService.${method}`,
        ),
        "ts:src/tokens.service.ts#TokensService.revoke",
      ]),
    ).toEqual({
      symbols: {
        "SessionsService.find": {
          effects: ["x-redis:read this.redis.hgetall high effects-plugin:redis:hgetall:session:*"],
          calls: ["this.recent.get"],
        },
        // A pipeline's client is placed by the call that opens it, which the chain does not carry.
        "SessionsService.touch": {
          effects: [
            "x-redis:write this.redis.pipeline.hset.expire medium effects-plugin:redis:expire:session:*",
            "x-redis:write this.redis.pipeline.hset medium effects-plugin:redis:hset:session:*",
          ],
          calls: ["this.redis.pipeline.hset.expire.exec", "this.redis.pipeline", "Date.now"],
        },
        "SessionsService.end": {
          effects: [
            "x-redis:write this.redis.del high effects-plugin:redis:del:*",
            "event.publish this.redis.publish high effects-plugin:redis:publish:sessions",
          ],
          calls: [],
        },
        // The client another service holds is read off nothing but the name `redis`.
        "TokensService.revoke": {
          effects: [
            "x-redis:write this.sessions.redis.setex medium effects-plugin:redis:setex:revoked:*",
          ],
          calls: [],
        },
      },
      declined: [],
    })
  })

  it("records the commands sent through a node-redis client another module makes, one the module connects itself, and one a type alias declares", async () => {
    await workspace.writeSources({
      "src/redis.ts": [
        'import { createClient } from "redis"',
        "",
        "export type RedisClient = ReturnType<typeof createClient>",
        "",
        "export const client = createClient({ url: process.env.REDIS_URL })",
      ],
      "src/sessions.ts": [
        'import type { RedisClient } from "./redis"',
        "",
        "export class Sessions {",
        "  constructor(private readonly redis: RedisClient) {}",
        "",
        "  drop(id: string) {",
        `    return this.redis.del(\`session:\${id}\`)`,
        "  }",
        "}",
      ],
      "src/carts.ts": [
        'import { client } from "./redis"',
        "",
        "export async function addItem(cart: string, sku: string) {",
        `  await client.hIncrBy(\`cart:\${cart}\`, sku, 1)`,
        `  return client.hGetAll(\`cart:\${cart}\`)`,
        "}",
        "",
        "export async function checkout(cart: string) {",
        "  const tx = client.multi()",
        `  tx.del(\`cart:\${cart}\`)`,
        '  tx.xAdd("orders", "*", { cart })',
        "  await tx.exec()",
        "}",
      ],
      "src/news.ts": [
        'import { createClient } from "redis"',
        "",
        "export async function listen(onNews: (message: string) => void) {",
        '  const client = await createClient().on("error", console.error).connect()',
        "  const subscriber = client.duplicate()",
        "  await subscriber.connect()",
        '  await subscriber.subscribe("news", onNews)',
        '  return client.get("news:latest")',
        "}",
      ],
    })
    expect(
      await scan([
        "ts:src/carts.ts#addItem",
        "ts:src/carts.ts#checkout",
        "ts:src/news.ts#listen",
        "ts:src/sessions.ts#Sessions.drop",
      ]),
    ).toEqual({
      symbols: {
        addItem: {
          effects: [
            "x-redis:write client.hIncrBy high effects-plugin:redis:hincrby:cart:*",
            "x-redis:read client.hGetAll high effects-plugin:redis:hgetall:cart:*",
          ],
          calls: [],
        },
        checkout: {
          effects: [
            "x-redis:write tx.del high effects-plugin:redis:del:cart:*",
            "x-redis:write tx.xAdd high effects-plugin:redis:xadd:orders",
          ],
          calls: ["client.multi", "tx.exec"],
        },
        // What an awaited call gives back reaches the plugin nowhere, so the names place the clients.
        listen: {
          effects: [
            "event.subscribe subscriber.subscribe medium effects-plugin:redis:subscribe:news",
            "x-redis:read client.get medium effects-plugin:redis:get:news:latest",
          ],
          calls: [
            "createClient.on.connect",
            "createClient.on",
            "createClient",
            "client.duplicate",
            "subscriber.connect",
          ],
        },
        // A type alias says nothing a package declares, so its name places the client.
        "Sessions.drop": {
          effects: ["x-redis:write this.redis.del medium effects-plugin:redis:del:session:*"],
          calls: [],
        },
      },
      declined: [],
    })
  })

  it("records an Upstash client's commands and its pipeline's, and leaves alone what is no Redis client", async () => {
    await workspace.writeSources({
      "src/views.ts": [
        'import { Redis } from "@upstash/redis"',
        'import { createHttpClient } from "./http"',
        "",
        "const redis = Redis.fromEnv()",
        "const httpClient = createHttpClient()",
        "",
        "export async function view(page: string) {",
        "  const p = redis.pipeline()",
        `  p.incr(\`views:\${page}\`)`,
        '  p.zincrby("pages", 1, page)',
        "  await p.exec()",
        '  await redis.set("pages:last", page)',
        `  return httpClient.get(\`/pages/\${page}\`)`,
        "}",
      ],
      "src/http.ts": [
        "export function createHttpClient() {",
        "  return { get: (url: string) => url }",
        "}",
      ],
    })
    expect(await scan(["ts:src/views.ts#view"])).toEqual({
      symbols: {
        view: {
          effects: [
            "x-redis:write p.incr medium effects-plugin:redis:incr:views:*",
            "x-redis:write p.zincrby medium effects-plugin:redis:zincrby:pages",
            "x-redis:write redis.set high effects-plugin:redis:set:pages:last",
          ],
          calls: ["redis.pipeline", "p.exec", "httpClient.get"],
        },
      },
      declined: [],
    })
  })

  it("records a class of the workspace that extends ioredis's client, a command named in a call's argument, and declines a script", async () => {
    await workspace.writeSources({
      "src/locks.ts": [
        'import Redis from "ioredis"',
        "",
        "const redis = new Redis()",
        "",
        "export class Locks extends Redis {",
        "  acquire(name: string) {",
        `    return this.set(\`lock:\${name}\`, "1", "PX", 30000, "NX")`,
        "  }",
        "}",
        "",
        "export function usage(key: string) {",
        '  return redis.call("MEMORY", "USAGE", key)',
        "}",
        "",
        "export function run(script: string) {",
        "  return redis.eval(script, 0)",
        "}",
      ],
    })
    expect(
      await scan(["ts:src/locks.ts#Locks.acquire", "ts:src/locks.ts#usage", "ts:src/locks.ts#run"]),
    ).toEqual({
      symbols: {
        "Locks.acquire": {
          effects: ["x-redis:write this.set high effects-plugin:redis:set:lock:*"],
          calls: [],
        },
        usage: {
          effects: ["x-redis:read redis.call high effects-plugin:redis:memory|usage:*"],
          calls: [],
        },
        run: { effects: [], calls: ["redis.eval"] },
      },
      declined: ["redis.eval effects-plugin:redis:script"],
    })
  })

  it("records a client a utility type declares and a transaction past a command that neither reads nor writes, and leaves alone members that are only named like Redis's", async () => {
    await workspace.writeSources({
      "src/cache.ts": [
        'import Redis from "ioredis"',
        'import { createClient } from "redis"',
        "",
        "export class Cache {",
        "  constructor(",
        "    private readonly client: ReturnType<typeof createClient>,",
        "    private readonly io: Redis,",
        "    private readonly opts,",
        "  ) {}",
        "",
        "  read() {",
        '    return this.client.get("k")',
        "  }",
        "",
        "  batch() {",
        '    return this.io.multi().ping().set("k", "v").exec()',
        "  }",
        "",
        "  count() {",
        '    return this.opts.redis.getCount("visits")',
        "  }",
        "",
        "  keys() {",
        '    return this.opts.pipeline.keys("p")',
        "  }",
        "}",
      ],
    })
    expect(
      await scan([
        "ts:src/cache.ts#Cache.read",
        "ts:src/cache.ts#Cache.batch",
        "ts:src/cache.ts#Cache.count",
        "ts:src/cache.ts#Cache.keys",
      ]),
    ).toEqual({
      symbols: {
        "Cache.read": {
          effects: ["x-redis:read this.client.get medium effects-plugin:redis:get:k"],
          calls: [],
        },
        "Cache.batch": {
          effects: ["x-redis:write this.io.multi.ping.set medium effects-plugin:redis:set:k"],
          calls: ["this.io.multi.ping.set.exec", "this.io.multi.ping", "this.io.multi"],
        },
        "Cache.count": { effects: [], calls: ["this.opts.redis.getCount"] },
        "Cache.keys": { effects: [], calls: ["this.opts.pipeline.keys"] },
      },
      declined: [],
    })
  })

  it("records what a client a memoized factory gives back is sent, by the factory's name", async () => {
    await workspace.writeSources({
      "src/redis.ts": [
        'import Redis from "ioredis"',
        'import { once } from "lodash"',
        "",
        "export const getRedis = once(() => new Redis())",
        "export const getQueue = once(() => [])",
      ],
      "src/cache.ts": [
        'import { getQueue, getRedis } from "./redis"',
        "",
        "export async function remember(key: string, value: string) {",
        "  await getRedis().pipeline().set(key, value).exec()",
        "  getQueue().set(key, value)",
        "}",
      ],
    })

    const { symbols } = await scan(["ts:src/cache.ts#remember"])
    expect(symbols.remember).toEqual({
      effects: ["x-redis:write getRedis.pipeline.set medium effects-plugin:redis:set:*"],
      calls: [
        "getRedis.pipeline.set.exec",
        "getRedis.pipeline",
        "getRedis",
        "getQueue.set",
        "getQueue",
      ],
    })
  })

  it("declines the commands a pipeline opens with or a transaction queues as one array, and leaves alone a transaction opened with its options", async () => {
    await workspace.writeSources({
      "src/redis.ts": [
        'import { createClient } from "redis"',
        "",
        "export const client = createClient()",
      ],
      "src/batches.ts": [
        'import Redis from "ioredis"',
        'import { client } from "./redis"',
        "",
        "const io = new Redis()",
        "",
        "export function replay(commands: string[][]) {",
        "  return io.pipeline(commands).exec()",
        "}",
        "",
        "export function direct() {",
        "  return io.multi({ pipeline: false })",
        "}",
        "",
        "export function queued() {",
        '  return client.multi().addCommand(["SET", "k", "v"]).exec()',
        "}",
      ],
    })
    expect(
      await scan([
        "ts:src/batches.ts#replay",
        "ts:src/batches.ts#direct",
        "ts:src/batches.ts#queued",
      ]),
    ).toEqual({
      symbols: {
        replay: { effects: [], calls: ["io.pipeline.exec", "io.pipeline"] },
        direct: { effects: [], calls: ["io.multi"] },
        queued: {
          effects: [],
          calls: ["client.multi.addCommand.exec", "client.multi.addCommand", "client.multi"],
        },
      },
      declined: [
        "client.multi.addCommand effects-plugin:redis:command",
        "io.pipeline effects-plugin:redis:command",
      ],
    })
  })
})
