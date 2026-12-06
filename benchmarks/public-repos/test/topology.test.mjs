import { describe, expect, it } from "vitest"
import { cpuListSize } from "../topology.mjs"

describe("cpuListSize", () => {
  it.each([
    ["0", 1],
    ["0-1\n", 2],
    ["0,4", 2],
    ["0-1,8-9", 4],
    ["", null],
    ["0-", null],
    ["1-0", null],
    ["0-1-2", null],
    ["a", null],
  ])("reads %j as %s", (list, size) => {
    expect(cpuListSize(list)).toBe(size)
  })
})
