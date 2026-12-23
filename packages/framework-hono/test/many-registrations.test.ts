import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { classificationReads } from "@aburi/test-harness"
import { describe, expect, it } from "vitest"
import { honoFrameworkPlugin } from "../src/index"

const FEW = 10
const MANY = 400

const module = (count: number, line: (i: number) => string) =>
  [
    `import { Hono, type MiddlewareHandler } from "hono"\nconst app = new Hono()`,
    ...Array.from({ length: count }, (_, i) => line(i)),
  ].join("\n")

describe("a module of many registrations", () => {
  it.each([
    ["routes", (i: number) => `app.get("/r${i}/:id", (c) => c.json({ i: ${i} }))`],
    ["middleware", (i: number) => `app.use("/r${i}", guard${i})`],
    [
      "middleware definitions",
      (i: number) => `const guard${i}: MiddlewareHandler = async (c, next) => next()`,
    ],
  ])("reads nodes in proportion to its %s", async (_, line) => {
    const reads = (count: number) =>
      classificationReads(
        langTypescriptPlugin,
        honoFrameworkPlugin,
        "src/routes.ts",
        module(count, line),
      )
    // Between linear and quadratic growth on purpose, so the guard is neither tight nor blind.
    expect(await reads(MANY)).toBeLessThan((await reads(FEW)) * (MANY / FEW) * 2)
  })
})
