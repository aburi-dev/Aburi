import { hasFlag, list } from "@ioredis/commands"
import { describe, expect, it } from "vitest"
import { commandNamed } from "../src/index"

const accessOf = (command: string): string | null => {
  if (hasFlag(command, "write")) return "write"
  return hasFlag(command, "readonly") ? "read" : null
}

describe("commandNamed — Redis's command table", () => {
  it("reads or writes as Redis flags each command, and leaves alone every command it flags neither", () => {
    const expected = list.map((command) => [command, accessOf(command)])
    const read = list.map((command) => {
      const named = commandNamed(command)
      return [command, named?.kind === "data" ? named.access : null]
    })
    expect(read).toEqual(expected)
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
  ])("knows %s as %s", (command, kind) => {
    expect(list).toContain(command)
    expect(commandNamed(command)?.kind).toBe(kind)
  })
})
