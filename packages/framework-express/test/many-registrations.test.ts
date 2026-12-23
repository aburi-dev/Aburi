import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { classificationReads } from "@aburi/test-harness"
import { describe, expect, it } from "vitest"
import { expressFrameworkPlugin } from "../src/index"

const FEW = 10
const MANY = 400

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
    const reads = (count: number) =>
      classificationReads(
        langTypescriptPlugin,
        expressFrameworkPlugin,
        "src/routes.ts",
        module(count, line),
      )
    // Between linear and quadratic growth on purpose, so the guard is neither tight nor blind.
    expect(await reads(MANY)).toBeLessThan((await reads(FEW)) * (MANY / FEW) * 2)
  })
})
