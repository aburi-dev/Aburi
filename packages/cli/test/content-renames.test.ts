import { describe, expect, it } from "vitest"
import { renamesByContent } from "../src/content-renames"

describe("renamesByContent", () => {
  it.each<[string, Record<string, string>, Record<string, string>, Record<string, string>]>([
    ["a file of the same text", { "a.ts": "1" }, { "b.ts": "1" }, { "a.ts": "b.ts" }],
    ["no file edited as it moved", { "a.ts": "1" }, { "b.ts": "2" }, {}],
    ["no copy, whose source stayed", { "a.ts": "1" }, { "a.ts": "1", "b.ts": "1" }, {}],
    [
      "one of the same basename ahead of any other",
      { "x/a.ts": "1", "x/b.ts": "1" },
      { "y/b.ts": "1", "y/c.ts": "1" },
      { "x/a.ts": "y/c.ts", "x/b.ts": "y/b.ts" },
    ],
    [
      "the files of one text and one basename in path order",
      { "x/2/index.ts": "1", "x/1/index.ts": "1" },
      { "y/2/index.ts": "1", "y/1/index.ts": "1" },
      { "x/1/index.ts": "y/1/index.ts", "x/2/index.ts": "y/2/index.ts" },
    ],
    ["each file once", { "a.ts": "1", "b.ts": "1" }, { "c.ts": "1" }, { "a.ts": "c.ts" }],
  ])("pairs %s", (_, before, after, renames) => {
    const hashes = (side: Record<string, string>) => new Map(Object.entries(side))

    expect(Object.fromEntries(renamesByContent(hashes(before), hashes(after)))).toEqual(renames)
  })
})
