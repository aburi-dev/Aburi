import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { classificationReads } from "@aburi/test-harness"
import { describe, expect, it } from "vitest"
import { fastifyFrameworkPlugin } from "../src/index"

const FEW = 10
const MANY = 400

const module = (count: number, line: (i: number) => string) =>
  [
    `import Fastify from "fastify"\nconst app = Fastify()`,
    ...Array.from({ length: count }, (_, i) => line(i)),
  ].join("\n")

describe("a module of many registrations", () => {
  it.each([
    ["routes", (i: number) => `app.get("/r${i}/:id", async () => ({ i: ${i} }))`],
    ["hooks", (i: number) => `app.addHook("onRequest", guard${i})`],
    [
      "plugins",
      (i: number) => `async function routes${i}(fastify) { fastify.get("/r${i}", list) }`,
    ],
  ])("reads nodes in proportion to its %s", async (_, line) => {
    const reads = (count: number) =>
      classificationReads(
        langTypescriptPlugin,
        fastifyFrameworkPlugin,
        "src/routes.ts",
        module(count, line),
      )
    // Between linear and quadratic growth on purpose, so the guard is neither tight nor blind.
    expect(await reads(MANY)).toBeLessThan((await reads(FEW)) * (MANY / FEW) * 2)
  })
})
