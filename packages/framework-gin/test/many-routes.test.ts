import { langGoPlugin } from "@aburi/lang-go"
import { classificationGrowth, extractFile } from "@aburi/test-harness"
import { describe, expect, it } from "vitest"
import { ginFrameworkPlugin } from "../src/index"

const HEAD = 'package main\nimport "github.com/gin-gonic/gin"\n'

const lines = (count: number, line: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => line(i)).join("\n")

const setup = (body: string) => `${HEAD}func setup() {\n\tr := gin.New()\n${body}\n}\n`

describe("a file of many routes", () => {
  it.each([
    [
      "handlers",
      (count: number) =>
        `${HEAD}${lines(count, (i) => `func h${i}(c *gin.Context) { c.JSON(200, ${i}) }`)}\n`,
    ],
    [
      "routes in one function",
      (count: number) => setup(lines(count, (i) => `\tr.GET("/r${i}/:id", auth, h${i})`)),
    ],
    [
      "routes chained in one statement",
      (count: number) =>
        setup(`\tr${lines(count, (i) => `.GET("/r${i}", h${i})`).replaceAll("\n", "")}`),
    ],
    [
      "groups within groups",
      (count: number) =>
        setup(
          `\tg0 := r.Group("/g")\n${lines(count, (i) => `\tg${i + 1} := g${i}.Group("/g${i}")\n\tg${i + 1}.GET("/", h${i})`)}`,
        ),
    ],
    [
      "groups assigned to one name",
      (count: number) =>
        setup(
          `\tg := r.Group("/g")\n${lines(count, (i) => `\tg = g.Group("/g${i}")\n\tg.GET("/", h${i})`)}`,
        ),
    ],
  ])("reads nodes in proportion to its %s", async (_, module) => {
    const growth = await classificationGrowth(langGoPlugin, ginFrameworkPlugin, "main.go", module)
    expect(growth).toBeLessThan(2)
  })

  it("reads a chain deeper than a reader that calls itself for each link could", async () => {
    const chained = '.GET("/x", show)'.repeat(5_000)
    const { ctx, candidates } = await extractFile(langGoPlugin, "main.go", setup(`\tr${chained}`))
    const [declared] = candidates

    expect(declared && ginFrameworkPlugin.classifySymbol(declared, ctx)?.middleware).toHaveLength(
      5_000,
    )
  })
})
