import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { classificationGrowth } from "@aburi/test-harness"
import { describe, expect, it } from "vitest"
import { fastifyFrameworkPlugin } from "../src/index"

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
    [
      "plugins registered by name",
      (i: number) =>
        `async function routes${i}(fastify) { fastify.get("/r", list) }\napp.register(routes${i}, { prefix: "/r${i}" })`,
    ],
    [
      "functions that hand what they are handed on to two others",
      (i: number) => `function step${i}(ctx) { step${i + 1}(ctx); step${i + 2}(ctx) }`,
    ],
    [
      "functions that register and hand the instance on to two others",
      (i: number) =>
        `function step${i}(fastify) { fastify.get("/r${i}", list); step${i + 1}(fastify); step${i + 2}(fastify) }`,
    ],
  ])("reads nodes in proportion to its %s", async (_, line) => {
    const growth = await classificationGrowth(
      langTypescriptPlugin,
      fastifyFrameworkPlugin,
      "src/routes.ts",
      (count) => module(count, line),
    )

    expect(growth).toBeLessThan(2)
  })
})
