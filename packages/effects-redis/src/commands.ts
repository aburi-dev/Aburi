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

export type RedisCommand = DataCommand | ContainerCommand | PubSubCommand | ScriptCommand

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
      zdiffstore zincrby zinterstore zpopmax zpopmin zrem zremrangebylex zremrangebyrank
      zremrangebyscore zunionstore`,
    each: "del pfmerge sdiffstore sinterstore sunionstore unlink",
    pairs: "mset msetnx",
    allButLast: "blpop brpop bzpopmax bzpopmin",
    none: `
      bitop blmove blmovem blmpop brpoplpush bzmove bzmpop copy flushall flushdb geosearchstore
      lmove lmovem lmpop migrate msetex pfdebug rename renamenx rpoplpush smove swapdb trimslots
      xreadgroup zmove zmovemember zmpop zrangestore`,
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

/**
 * A command's name as the clients spell it in a method, case and separators aside: ioredis's
 * `georadius_ro`, node-redis's `geoRadiusRo` and `GEORADIUS_RO`.
 */
export function normalizedName(name: string): string {
  return name.toLowerCase().replace(/[-_]/g, "")
}

const ACCESSES: readonly RedisAccess[] = ["read", "write"]

const KEY_ARGUMENTS: readonly KeyArguments[] = ["first", "each", "pairs", "allButLast", "none"]

const dataCommands = (access: RedisAccess, keys: KeyArguments): [string, RedisCommand][] =>
  DATA_COMMANDS[access][keys]
    .split(/\s+/)
    .filter((name) => name.length > 0)
    .map((name) => [normalizedName(name), { kind: "data", name, access, keys }])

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

const COMMANDS: ReadonlyMap<string, RedisCommand> = new Map<string, RedisCommand>([
  ...ACCESSES.flatMap((access) => KEY_ARGUMENTS.flatMap((keys) => dataCommands(access, keys))),
  ...Object.entries(SUBCOMMANDS).map(([container, subcommands]) =>
    containerCommand(container, subcommands),
  ),
  ...[...PUBSUB_COMMANDS, ...SCRIPT_COMMANDS].map((command): [string, RedisCommand] => [
    command.name,
    command,
  ]),
])

/** A command a client sends by its name, as ioredis's `call("GET", key)` names it. */
export function commandNamed(name: string): RedisCommand | null {
  return COMMANDS.get(normalizedName(name)) ?? null
}

/**
 * The words a client appends to a command's method for a form of it that returns another reply:
 * node-redis's `zRangeWithScores`, `hScanNoValuesIterator`, `xAutoClaimJustId`, `lcsIdxWithMatchLen`,
 * `sortStore`, `zAddIncr`, and ioredis's `getBuffer` and `hscanStream`.
 */
const FORM_WORDS: readonly string[] = [
  "buffer",
  "count",
  "id",
  "idx",
  "incr",
  "iterator",
  "just",
  "len",
  "match",
  "mk",
  "no",
  "range",
  "raw",
  "score",
  "scores",
  "store",
  "stream",
  "values",
  "with",
]

/** What a method of a client sends: the command it is named after, and a subcommand its name adds. */
export interface MethodCommand {
  readonly command: RedisCommand
  /** Set where the name says the subcommand (node-redis's `xGroupCreate`). */
  readonly subcommand?: DataCommand
}

/**
 * The command a client's method sends, read off its name: the longest run of its words that names
 * a command, then a subcommand or the words of a form of it. `null` for any other name, so
 * `setMaxListeners` and `getBuiltinCommands` are no `SET` or `GET`.
 */
export function methodCommand(method: string): MethodCommand | null {
  const words = identifierWords(method)
  for (let end = words.length; end > 0; end--) {
    const command = COMMANDS.get(words.slice(0, end).join(""))
    if (command === undefined) continue
    const rest = words.slice(end).join("")
    if (rest.length === 0) return { command }
    if (command.kind === "container") {
      const subcommand = command.subcommands.get(rest)
      return subcommand === undefined ? null : { command, subcommand }
    }
    return spellsForm(rest) ? { command } : null
  }
  return null
}

// SCREAMING_CASE runs a form's words together (`ZRANGE_WITHSCORES`), so they are read off the text.
function spellsForm(text: string): boolean {
  if (text.length === 0) return true
  return FORM_WORDS.some((word) => text.startsWith(word) && spellsForm(text.slice(word.length)))
}
