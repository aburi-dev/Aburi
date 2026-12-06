import { describe, expect, it } from "vitest"
import { coreCount, cpuList } from "../topology.mjs"

describe("cpuList", () => {
  it.each([
    ["0", [0]],
    ["0-1\n", [0, 1]],
    ["4,0", [0, 4]],
    ["0-1,8-9", [0, 1, 8, 9]],
    ["", null],
    ["0-", null],
    ["1-0", null],
    ["0-1-2", null],
    ["a", null],
  ])("reads %j as %j", (list, cpus) => {
    expect(cpuList(list)).toEqual(cpus)
  })
})

describe("coreCount", () => {
  it.each([
    ["one thread per core", ["0", "1", "2", "3"], 4],
    ["two threads per core", ["0-1", "0-1", "2-3", "2-3"], 2],
    ["siblings listed apart", ["0,2", "1,3", "0,2", "1,3"], 2],
    ["a hybrid CPU's two-thread and one-thread cores", ["0-1", "0-1", "2-3", "2-3", "4", "5"], 4],
    ["an unreadable list", ["0-1", "x"], null],
    ["no processor", [], null],
  ])("counts %s", (_, lists, cores) => {
    expect(coreCount(lists)).toBe(cores)
  })
})
