import { identifierWords } from "@aburi/plugin-registry/plugin-input"

export type RedisAccess = "read" | "write"

/**
 * Which arguments a client passes name the keys a command reads or writes, where its first key is
 * its first argument: `first`, that one alone; `each`, every argument (`DEL key …`); `pairs`, the
 * first of every two (`MSET key value …`); `allButLast`, every argument before a trailing timeout
 * (`BLPOP key … timeout`). `none` where a count, a destination or a second key comes with it, or
 * the command takes no key.
 */
export type KeyArguments = "first" | "each" | "pairs" | "allButLast" | "none"

/** A command that reads or writes the keyspace. */
export interface DataCommand {
  readonly kind: "data"
  /** As Redis spells it, lowercase, a subcommand after its container and a `|`. */
  readonly name: string
  readonly access: RedisAccess
  readonly keys: KeyArguments
}

/** A command whose first argument is a subcommand, each with flags of its own (`XGROUP CREATE`). */
export interface ContainerCommand {
  readonly kind: "container"
  readonly name: string
  /** The subcommands that read or write, by `normalizedName`. */
  readonly subcommands: ReadonlyMap<string, DataCommand>
}

/** A Pub/Sub command, its channel or pattern first. */
export interface PubSubCommand {
  readonly kind: "pubsub"
  readonly name: string
  readonly effectId: "event.publish" | "event.subscribe"
  /** Whether every argument may be a channel, as for `SUBSCRIBE channel …`. */
  readonly variadic: boolean
}

/** A script, which can read or write any key it is handed and its source does not say which. */
export interface ScriptCommand {
  readonly kind: "script"
  readonly name: string
}

/**
 * A command Redis flags neither `readonly` nor `write`, which is no Pub/Sub, script or container of
 * one that is: `PING`, `SELECT`, `WATCH`, `MULTI`, `EXEC`, `CLIENT …`.
 */
export interface ControlCommand {
  readonly kind: "control"
  readonly name: string
}

export type RedisCommand =
  | DataCommand
  | ContainerCommand
  | PubSubCommand
  | ScriptCommand
  | ControlCommand

// Redis's command table, as `COMMAND INFO` reports it: a command flagged `write` writes, one
// flagged `readonly` reads, and its key specification places its keys.
const DATA_COMMANDS: Readonly<Record<RedisAccess, Readonly<Record<KeyArguments, string>>>> = {
  read: {
    first: `
      arcount arget argetrange argrep arinfo arlastitems arlen armget arnext arop arscan bitcount
      bitfield_ro bitpos bitrangeintarray digest dump expiretime geodist geohash geopos georadius_ro
      georadiusbymember_ro geosearch get getbit getrange hexists hexpiretime hget hgetall hkeys hlen
      hmget hpexpiretime hpttl hrandfield hscan hstrlen httl hvals lindex llen lpos lrange
      pexpiretime pttl scard sexpiretime sismember smembers smismember sort_ro spexpiretime spttl
      srandmember sscan strlen sttl substr ttl type vcard vdim vemb vgetattr vinfo vismember vlinks
      vrandmember vrange vsim xlen xpending xrange xrevrange zcard zcount zlexcount zmscore
      zrandmember zrange zrangebylex zrangebyscore zrank zrevrange zrevrangebylex zrevrangebyscore
      zrevrank zscan zscore`,
    each: "exists mget pfcount sdiff sinter sunion touch",
    pairs: "",
    allButLast: "",
    none: `
      dbsize eval_ro evalsha_ro fcall_ro keys lcs lolwut randomkey scan sdiffcard sintercard
      sunioncard xread zdiff zinter zintercard zunion`,
  },
  write: {
    first: `
      append ardel ardelrange arinsert armset arring arseek arset bitfield decr decrby delex expire
      expireat geoadd georadius georadiusbymember getdel getex getset hdel hexpire hexpireat hgetdel
      hgetex hincrby hincrbyfloat hmset hpersist hpexpire hpexpireat hset hsetex hsetnx incr incrby
      incrbyfloat increx linsert lpop lpush lpushx lrem lset ltrim move persist pexpire pexpireat
      pfadd psetex restore restore-asking rpop rpush rpushx sadd saddex set setbit setex setnx
      setrange sexpire sexpireat sort spersist spexpire spexpireat spop srem vadd vrem vsetattr xack
      xackdel xadd xautoclaim xcfgset xclaim xdel xdelex xidmprecord xnack xsetid xtrim zadd
      zincrby zpopmax zpopmin zrem zremrangebylex zremrangebyrank zremrangebyscore`,
    each: "del pfmerge sdiffstore sinterstore sunionstore unlink",
    pairs: "mset msetnx",
    allButLast: "blpop brpop bzpopmax bzpopmin",
    none: `
      bitop blmove blmovem blmpop brpoplpush bzmove bzmpop copy flushall flushdb geosearchstore
      lmove lmovem lmpop migrate msetex pfdebug rename renamenx rpoplpush smove swapdb trimslots
      xreadgroup zdiffstore zinterstore zmove zmovemember zmpop zrangestore zunionstore`,
  },
}

/** The subcommands that read or write, each with its key first after the subcommand where it has one. */
const SUBCOMMANDS: Readonly<Record<string, Readonly<Record<string, [RedisAccess, KeyArguments]>>>> =
  {
    bless: { clear: ["write", "first"], set: ["write", "first"] },
    function: {
      delete: ["write", "none"],
      flush: ["write", "none"],
      load: ["write", "none"],
      restore: ["write", "none"],
    },
    himport: { set: ["write", "first"] },
    memory: { usage: ["read", "first"] },
    object: {
      encoding: ["read", "first"],
      freq: ["read", "first"],
      idletime: ["read", "first"],
      refcount: ["read", "first"],
    },
    xgroup: {
      create: ["write", "first"],
      createconsumer: ["write", "first"],
      delconsumer: ["write", "first"],
      destroy: ["write", "first"],
      setid: ["write", "first"],
    },
    xinfo: {
      consumers: ["read", "first"],
      groups: ["read", "first"],
      stream: ["read", "first"],
    },
  }

const PUBSUB_COMMANDS: readonly PubSubCommand[] = [
  { kind: "pubsub", name: "publish", effectId: "event.publish", variadic: false },
  { kind: "pubsub", name: "spublish", effectId: "event.publish", variadic: false },
  { kind: "pubsub", name: "subscribe", effectId: "event.subscribe", variadic: true },
  { kind: "pubsub", name: "psubscribe", effectId: "event.subscribe", variadic: true },
  { kind: "pubsub", name: "ssubscribe", effectId: "event.subscribe", variadic: true },
]

const SCRIPT_COMMANDS: readonly ScriptCommand[] = [
  { kind: "script", name: "eval" },
  { kind: "script", name: "evalsha" },
  { kind: "script", name: "fcall" },
]

const CONTROL_COMMANDS = `
  acl asking auth backup bgrewriteaof bgsave client cluster command config debug discard echo exec
  failover hello hotkeys info lastsave latency module monitor multi pfselftest ping psync pubsub
  punsubscribe quit readonly readwrite replconf replicaof reset role save script select shutdown
  slaveof slowlog sunsubscribe sync time unsubscribe unwatch wait waitaof watch`

/**
 * A command's name as the clients spell it in a method, case and separators aside: ioredis's
 * `georadius_ro`, node-redis's `geoRadiusRo` and `GEORADIUS_RO`.
 */
export function normalizedName(name: string): string {
  return name.toLowerCase().replace(/[-_]/g, "")
}

const namesOf = (text: string): string[] => text.split(/\s+/).filter((name) => name.length > 0)

const ACCESSES: readonly RedisAccess[] = ["read", "write"]

const KEY_ARGUMENTS: readonly KeyArguments[] = ["first", "each", "pairs", "allButLast", "none"]

const dataCommands = (access: RedisAccess, keys: KeyArguments): [string, RedisCommand][] =>
  namesOf(DATA_COMMANDS[access][keys]).map((name) => [
    normalizedName(name),
    { kind: "data", name, access, keys },
  ])

const containerCommand = (
  container: string,
  subcommands: Readonly<Record<string, [RedisAccess, KeyArguments]>>,
): [string, RedisCommand] => [
  container,
  {
    kind: "container",
    name: container,
    subcommands: new Map(
      Object.entries(subcommands).map(([subcommand, [access, keys]]) => [
        normalizedName(subcommand),
        { kind: "data", name: `${container}|${subcommand}`, access, keys },
      ]),
    ),
  },
]

/** Every command Redis's table names, by `normalizedName`. */
export const REDIS_COMMANDS: ReadonlyMap<string, RedisCommand> = new Map<string, RedisCommand>([
  ...ACCESSES.flatMap((access) => KEY_ARGUMENTS.flatMap((keys) => dataCommands(access, keys))),
  ...Object.entries(SUBCOMMANDS).map(([container, subcommands]) =>
    containerCommand(container, subcommands),
  ),
  ...[...PUBSUB_COMMANDS, ...SCRIPT_COMMANDS].map((command): [string, RedisCommand] => [
    command.name,
    command,
  ]),
  ...namesOf(CONTROL_COMMANDS).map((name): [string, RedisCommand] => [
    name,
    { kind: "control", name },
  ]),
])

/** A command a client sends by its name, as ioredis's `call("GET", key)` names it. */
export function commandNamed(name: string): RedisCommand | null {
  return REDIS_COMMANDS.get(normalizedName(name)) ?? null
}

/** ioredis's methods that send the command their first argument names. */
export const COMMAND_SENDERS: ReadonlySet<string> = new Set(["call", "callBuffer"])

/** node-redis's method that sends a command and its arguments as one array. */
export const SEND_COMMAND = "sendCommand"

/** node-redis's method that queues on a transaction a command and its arguments as one array. */
export const ADD_COMMAND = "addCommand"

/** ioredis's form of every command that replies with `Buffer`s (`getBuffer`, `hgetallBuffer`). */
const BUFFER_FORM = "buffer"

/**
 * The other forms of a command that return another reply, by the commands that have them, each
 * spelled as the words a client appends to the command's method: node-redis's `zRangeWithScores`,
 * `hScanNoValuesIterator`, `xAutoClaimJustId` and `lcsIdxWithMatchLen`, ioredis's `hscanStream`.
 */
const FORMS: Readonly<Record<string, string>> = {
  argrep: "withvalues",
  georadius: "store with",
  georadiusbymember: "store with",
  georadiusbymemberro: "with",
  georadiusro: "with",
  geosearch: "with",
  hrandfield: "count countwithvalues",
  hscan: "bufferstream iterator novalues novaluesiterator stream valuesiterator",
  lcs: "idx idxwithmatchlen len",
  lpop: "count",
  lpos: "count",
  rpop: "count",
  scan: "bufferstream iterator stream",
  sort: "store",
  spop: "count",
  srandmember: "count",
  sscan: "bufferstream iterator stream",
  vemb: "raw",
  vlinks: "withscores",
  vsim: "withscores",
  xadd: "nomkstream",
  xautoclaim: "justid",
  xclaim: "justid",
  xpending: "range",
  zadd: "incr",
  zdiff: "withscores",
  zinter: "withscores",
  zpopmax: "count",
  zpopmin: "count",
  zrandmember: "count countwithscores",
  zrange: "withscores",
  zrangebyscore: "withscores",
  zrank: "withscore",
  zrevrank: "withscore",
  zscan: "bufferstream iterator stream",
  zunion: "withscores",
}

const FORMS_OF: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  Object.entries(FORMS).map(([command, forms]) => [command, new Set(namesOf(forms))]),
)

/**
 * The command a client's method sends, read off its name: the longest run of its words that names
 * a command, then a subcommand, which it sends instead (node-redis's `xGroupCreate`), or the words
 * of a form of that command. `null` for any other name, so `setMaxListeners`, `getBuiltinCommands`
 * and `getCount` are no `SET` or `GET`.
 */
export function methodCommand(method: string): RedisCommand | null {
  const words = identifierWords(method)
  for (let end = words.length; end > 0; end--) {
    const name = words.slice(0, end).join("")
    const command = REDIS_COMMANDS.get(name)
    if (command === undefined) continue
    const rest = words.slice(end).join("")
    if (rest.length === 0) return command
    if (command.kind === "container") return command.subcommands.get(rest) ?? null
    return rest === BUFFER_FORM || FORMS_OF.get(name)?.has(rest) === true ? command : null
  }
  return null
}
