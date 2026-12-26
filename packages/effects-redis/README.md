# @aburi/effects-redis

Redis effect plugin for `@aburi/core`. Classifies the commands an ioredis,
iovalkey, node-redis (`redis`, `@redis/client`) or Upstash (`@upstash/redis`)
client sends as `x-redis:read` or `x-redis:write`, as Redis's own command table
flags each, and its Pub/Sub as the core `event.publish` and `event.subscribe`,
so a reviewer sees that a handler now reads or writes the cache, and its callers
get the effect by propagation.

Redis is a store outside the process, which the core's `state.*` effects do not
mean, so the plugin declares `x-redis:read` and `x-redis:write` itself.

## Receivers

| Placed by | Example | Confidence |
|---|---|---|
| a class or a type a client package exports | `this.redis.get(…)` beside `@InjectRedis() private redis: Redis`; `redis.get(…)` beside `const redis = new Redis()`; `RedisClientType`, `Cluster`, `RedisCommander`, iovalkey's `Valkey`, Upstash's `Redis`; node-redis's `RedisClientMultiCommandType` | `high` |
| a class of your own that extends one | `this.set(…)` in `class Locks extends Redis` | `high` |
| the call that makes it | `client.get(…)` beside `const client = createClient().on("error", log)`; `Redis.fromEnv()` | `high` |
| a pipeline such a client opens | `tx.set(…)` beside `const tx = createClient().multi()`, or `const tx = redis.multi()` beside an imported `redis` | `high` |
| what an imported name holds | `redis.get(…)` beside `import { redis } from "./redis"`, where `./redis` writes `export const redis = new Redis()` or `= createClient()` | `high` |
| its name, or its type's where your workspace declares the type | `client.get(…)` beside `const client = await createClient().connect()`; `this.redis.get(…)`; `this.redisService.redis.get(…)`; `redisClient`, `pubClient`, `subscriber`; `type RedisClient = ReturnType<typeof createClient>`; a type TypeScript's `ReturnType<…>`, `Awaited<…>`, `InstanceType<…>` or `NonNullable<…>` writes | `medium` |
| a pipeline opened on a receiver nothing else places | `this.redis.pipeline().hset(…).expire(…)`; `tx.set(…)` beside `const tx = client.multi()` and a `client` of the function's own | `medium` |

A name places a receiver only in a file that imports a client package, or that
imports the receiver from a module that does. A name whose last word is `redis`
or `valkey` places it in a file that imports anything from such a module, as
`this.redisService.redis` beside a `RedisService` that holds the client. A type a package declares, the call that
made a receiver and what an imported name holds decide alone, so
`this.cache.get(key)` beside `cache: Map<…>` and `client.get(…)` beside
`const client = makeHttpClient()` are left alone. Only the last member of a
chain of members names it, so `this.opts.pipeline.keys(…)` opens no pipeline.
A call through a computed member is `medium`.

## Commands

| Command | Effect | `derivedBy` |
|---|---|---|
| one Redis flags `readonly`: `get`, `hgetall`, `zrange`, `exists`, `scan`, … | `x-redis:read` | `effects-plugin:redis:<command>:<key>` |
| one Redis flags `write`: `set`, `del`, `hset`, `expire`, `incr`, `lpush`, `xadd`, … | `x-redis:write` | `effects-plugin:redis:<command>:<key>` |
| `publish`, `spublish` | `event.publish` | `effects-plugin:redis:<command>:<channel>` |
| `subscribe`, `psubscribe`, `ssubscribe` | `event.subscribe` | `effects-plugin:redis:<command>:<channel>` |
| `eval`, `evalsha`, `fcall` | declined, `effects-plugin:redis:script` | |
| `call(name, …)` with a name that is no literal, node-redis's `sendCommand([…])` and `addCommand([…])`, ioredis's `pipeline([…])` and `multi([…])`, a container whose subcommand is no literal | declined, `effects-plugin:redis:command` | |

A receiver placed by its name alone is not claimed that firmly: its scripts
and the commands it does not spell are left alone, not declined, as for
`client` beside `const client = await createClient().connect()`.

A method names its command as the client spells it: `hgetall` and
`georadius_ro`, `hGetAll` and `HGETALL`, `xGroupCreate` and
`xgroup("CREATE", …)`, and a form of the command that returns another reply,
such as `zRangeWithScores`, `lPopCount`, `hScanNoValuesIterator`, `getBuffer`
or `hscanStream`. A form is the one command's that has it, so `getCount` and
`setId` name no command. ioredis's `call("SET", key, …)` and `callBuffer` name
their command in their first argument. A command Redis flags neither way
(`ping`, `watch`, `multi`, `exec`, `quit`) and a call that is no command
(`connect`, `on`, `setMaxListeners`) are left alone. A pipeline's chain goes on
through every command it queues, those too, and through ioredis's `call` and
node-redis's `addCommand`, as far as `exec`:
`this.redis.multi().ping().set("k", "v")` sets `k`.

The command is spelled as Redis spells it, a subcommand after its container
and a `|` (`xgroup|create`). The key is a literal's value or a template's text,
each substitution read as `*` (`` `session:${id}` `` → `session:*`), and `*`
where the call spells none or passes several keys (`del("a", "b")`,
`rename(from, to)`, `zunionstore(dest, 2, a, b)`). A channel subscribed is
spelled likewise; a second argument that is no literal is read as
node-redis's listener or ioredis's callback, so `subscribe("news", onMessage)`
spells `news`.

```ts
constructor(@InjectRedis() private readonly redis: Redis) {}

async find(id: string) {
  return await this.redis.hgetall(`session:${id}`)
  // x-redis:read `this.redis.hgetall`, effects-plugin:redis:hgetall:session:*
}
```

## Known limitations

- **A client an awaited call gives back is placed by its name alone.**
  `const client = await createClient().connect()` hands the plugin nothing
  about `client`, so `client.get(…)` is `medium`, and left alone under a name
  the table above does not list.
- **A pipeline's client is not carried down its chain.** The commands of
  `this.redis.pipeline().hset(…)` are placed by `pipeline` and are `medium`,
  however `this.redis` is declared, and so are those of `tx` beside
  `const tx = client.multi()` where `client` is a local, whatever made it.
- **A class field that holds a call's result is placed by its name alone:**
  `this.made.get(…)` beside `private made = createClient()` is left alone, and
  the same field named `client` is `medium`. One constructed from a client's
  class, `private made = new Redis()`, is placed by the class.
- **A client a function of your own gives back is not placed,** even one
  declared to return it: `this.getClient().get(…)` stays in `calls[]`.
- **Redis Stack modules** (`client.json.get`, `call("JSON.SET", …)`) and the
  commands ioredis's `defineCommand` adds are not read.
- **A cluster's `multi(key)` reads as handed commands** where the key it is
  routed by is a variable: only a literal key, or ioredis's options in an
  object literal, says the call queues nothing.

## Install

```bash
pnpm add -D @aburi/effects-redis
```

## Usage

```ts
import { redisEffectsPlugin } from "@aburi/effects-redis"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-redis"] }
```

`aburi init` lists it for a workspace that depends on `ioredis`, `iovalkey`,
`redis`, `@redis/client` or `@upstash/redis`.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
