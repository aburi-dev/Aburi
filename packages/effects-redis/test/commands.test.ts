import { importEdge, makeCall, makeCtx } from "@aburi/test-support"
import { getKeyIndexes, list } from "@ioredis/commands"
import table from "@ioredis/commands/built/commands.json" with { type: "json" }
import { describe, expect, it } from "vitest"
import { classifyRedisCall } from "../src/classify"
import { commandNamed, type DataCommand, REDIS_COMMANDS } from "../src/commands"

interface CommandSpec {
  readonly arity: number
  readonly flags: readonly string[]
  readonly subcommands?: Readonly<Record<string, CommandSpec>>
}

const SPECS: Readonly<Record<string, CommandSpec>> = table

const accessOf = (flags: readonly string[]): string | null => {
  if (flags.includes("write")) return "write"
  return flags.includes("readonly") ? "read" : null
}

/** The argument counts a command takes, up to three past its least where it takes any number. */
const argumentCounts = (arity: number, named: number): number[] =>
  arity > 0 ? [arity - named] : [0, 1, 2, 3].map((more) => -arity - named + more)

/** What `call(command, "1", …)` on an ioredis client is classified as, its `derivedBy` alone. */
const keyRead = (command: readonly string[], count: number): string | null => {
  const args = [...command, ...Array<string>(count).fill("1")]
  const answer = classifyRedisCall(
    makeCall({
      target: "this.redis.call",
      receiverType: "Redis",
      argumentCount: args.length,
      literalArgs: args,
    }),
    makeCtx({ imports: [importEdge({ source: "ioredis", symbols: ["default as Redis"] })] }),
  )
  return answer !== null && "derivedBy" in answer ? answer.derivedBy : null
}

const dataCommands = [...REDIS_COMMANDS.values()].flatMap((command): DataCommand[] => {
  if (command.kind === "data") return [command]
  return command.kind === "container" ? [...command.subcommands.values()] : []
})

describe("Redis's command table", () => {
  it("knows every command Redis names, and reads or writes as Redis flags each", () => {
    const expected = list.map((command) => [command, accessOf(SPECS[command]?.flags ?? [])])
    const read = list.map((command) => {
      const named = commandNamed(command)
      return [command, named === null ? "unknown" : named.kind === "data" ? named.access : null]
    })
    expect(read).toEqual(expected)
  })

  it("names no command Redis does not", () => {
    const named = [...REDIS_COMMANDS.values()].map((command) => command.name)
    expect(named.filter((command) => !list.includes(command))).toEqual([])
  })

  it("reads or writes each subcommand as Redis flags it, and knows no other", () => {
    const expected = list.flatMap((command) =>
      Object.entries(SPECS[command]?.subcommands ?? {}).flatMap(([subcommand, spec]) => {
        const access = accessOf(spec.flags)
        return access === null ? [] : [`${command}|${subcommand} ${access}`]
      }),
    )
    const known = dataCommands
      .filter((command) => command.name.includes("|"))
      .map((command) => `${command.name} ${command.access}`)
    expect(known.sort()).toEqual(expected.sort())
  })

  it("spells a key where Redis places the call's one key first, and `*` where it places none or several", () => {
    const mismatches = dataCommands.flatMap((command) => {
      const [container, subcommand] = command.name.split("|")
      const named = subcommand === undefined ? [] : [subcommand]
      const spec =
        subcommand === undefined
          ? SPECS[command.name]
          : SPECS[container ?? ""]?.subcommands?.[subcommand]
      return argumentCounts(spec?.arity ?? 0, 1 + named.length).flatMap((count) => {
        const keys = getKeyIndexes(container ?? command.name, [
          ...named,
          ...Array<string>(count).fill("1"),
        ])
        const one = keys.length === 1 && keys[0] === named.length
        const expected = `effects-plugin:redis:${command.name}:${one ? "1" : "*"}`
        const read = keyRead([container ?? command.name, ...named], count)
        return read === expected
          ? []
          : [`${command.name} with ${count}: ${read}, Redis ${expected}`]
      })
    })
    expect(mismatches).toEqual([])
  })

  it.each([
    ["publish", "pubsub"],
    ["spublish", "pubsub"],
    ["subscribe", "pubsub"],
    ["psubscribe", "pubsub"],
    ["ssubscribe", "pubsub"],
    ["eval", "script"],
    ["evalsha", "script"],
    ["fcall", "script"],
    ["xgroup", "container"],
    ["ping", "control"],
    ["exec", "control"],
  ])("knows %s as %s", (command, kind) => {
    expect(commandNamed(command)?.kind).toBe(kind)
  })
})
