import { describe, expect, it } from "vitest"
import { Unread } from "../src/index"

describe("Unread", () => {
  it("reads what is added on the way, in the order given, before what was waiting", () => {
    const below: Readonly<Record<string, readonly string[]>> = { a: ["b", "e"], b: ["c", "d"] }
    const unread = new Unread(["a", "f"])
    const read: string[] = []
    for (const name of unread) {
      read.push(name)
      unread.add(below[name] ?? [])
    }

    expect(read).toEqual(["a", "b", "c", "d", "e", "f"])
  })

  it("keeps what an iteration broken off left, for the next", () => {
    const unread = new Unread(["a", "b", "c"])
    for (const name of unread) if (name === "a") break

    expect([...unread]).toEqual(["b", "c"])
  })

  it("reads an empty text and a zero, which are items like any other", () => {
    expect([...new Unread(["", "a"])]).toEqual(["", "a"])
    expect([...new Unread([0, 1])]).toEqual([0, 1])
  })
})
