import { relativePath } from "@aburi/test-support"
import type { ImportEdge } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { type ClassifiedFile, oncePerFile } from "../src/index"

describe("oncePerFile", () => {
  const fileOf = (content: string, imports: readonly ImportEdge[] = []): ClassifiedFile => ({
    file: { path: relativePath("src/a.ts"), content },
    imports,
  })

  function counted() {
    const read: string[] = []
    const lengthOf = oncePerFile((ctx: ClassifiedFile, asker: string) => {
      read.push(asker)
      return ctx.file.content.length
    })
    return { read, lengthOf }
  }

  it("reads a file for the first Symbol that asks", () => {
    const { read, lengthOf } = counted()
    const ctx = fileOf("four")

    expect([lengthOf(ctx, "first"), lengthOf({ ...ctx }, "second")]).toEqual([4, 4])
    expect(read).toEqual(["first"])
  })

  it("reads another file, one sharing the first's empty list of imports included", () => {
    const { lengthOf } = counted()
    const none: readonly ImportEdge[] = []

    const lengths = [fileOf("four", none), fileOf("seven!!", none), fileOf("it")].map((ctx) =>
      lengthOf(ctx, "one"),
    )

    expect(lengths).toEqual([4, 7, 2])
  })
})
