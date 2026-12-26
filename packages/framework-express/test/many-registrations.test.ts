import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { classificationGrowth } from "@aburi/test-harness"
import { describe, expect, it } from "vitest"
import { expressFrameworkPlugin } from "../src/index"

const module = (count: number, line: (i: number) => string) =>
  [
    `import express from "express"\nconst app = express()`,
    ...Array.from({ length: count }, (_, i) => line(i)),
  ].join("\n")

describe("a module of many registrations", () => {
  it.each([
    ["routes", (i: number) => `app.get("/r${i}/:id", (req, res) => res.json({ i: ${i} }))`],
    ["middleware", (i: number) => `app.use("/r${i}", guard${i})`],
    ["registrars", (i: number) => `function f${i}(app) { app.get("/r${i}", list${i}) }`],
  ])("reads nodes in proportion to its %s", async (_, line) => {
    const growth = await classificationGrowth(
      langTypescriptPlugin,
      expressFrameworkPlugin,
      "src/routes.ts",
      (count) => module(count, line),
    )

    expect(growth).toBeLessThan(2)
  })
})
