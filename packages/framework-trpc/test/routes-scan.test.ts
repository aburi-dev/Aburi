import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { recordingLogger, symbolNamed, useScratchWorkspace } from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { beforeEach, describe, expect, it } from "vitest"
import { trpcFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("trpc-routes")

const procedure = (method: string, path: string) => ({ protocol: "trpc", method, path })

describe("scan — the procedures tRPC routers serve", () => {
  let ir: IR

  beforeEach(async () => {
    await workspace.writeSource(
      "src/trpc.ts",
      [
        `import { initTRPC } from "@trpc/server"`,
        `const t = initTRPC.create()`,
        `export const router = t.router`,
        `export const publicProcedure = t.procedure`,
        `export const mergeRouters = t.mergeRouters`,
      ].join("\n"),
    )
    await workspace.writeSource(
      "src/post.ts",
      [
        `import { router, publicProcedure } from "./trpc"`,
        `export const byId = publicProcedure.query(() => 1)`,
        `export const postRouter = router({`,
        `  byId,`,
        `  list: publicProcedure.query(() => []),`,
        `  add: publicProcedure.mutation(() => 1),`,
        `  nested: { deep: publicProcedure.subscription(() => 1) },`,
        `})`,
      ].join("\n"),
    )
    await workspace.writeSource(
      "src/user.ts",
      [
        `import { router, publicProcedure } from "./trpc"`,
        `export const userRouter = router({ me: publicProcedure.query(() => 1) })`,
      ].join("\n"),
    )
    await workspace.writeSource(
      "src/root.ts",
      [
        `import { router, mergeRouters } from "./trpc"`,
        `import { postRouter } from "./post"`,
        `import { userRouter } from "./user"`,
        `export const appRouter = router({ post: postRouter })`,
        `export const merged = mergeRouters(appRouter, userRouter)`,
        `export type AppRouter = typeof merged`,
      ].join("\n"),
    )
    ;({ ir } = await scanWith(workspace.root, {
      languages: [langTypescriptPlugin],
      frameworks: [trpcFrameworkPlugin],
    }))
  })

  it.each([
    [
      "a router, each procedure written in it under the key the router above mounts it at",
      "postRouter",
      [
        procedure("mutation", "post.add"),
        procedure("query", "post.list"),
        procedure("subscription", "post.nested.deep"),
      ],
    ],
    ["a procedure const a router holds by its name", "byId", [procedure("query", "post.byId")]],
    ["a router mergeRouters merges, at the root", "userRouter", [procedure("query", "me")]],
  ])("serves from %s", (_, name, routes) => {
    expect(symbolNamed({ ir }, name).routes).toEqual(routes)
  })

  it.each(["appRouter", "merged"])("serves nothing on %s, which only mounts", (name) => {
    expect(symbolNamed({ ir }, name).routes).toBeUndefined()
  })
})

describe("scan — the router tRPC serves from the root", () => {
  const ROUTER = [
    `import { initTRPC } from "@trpc/server"`,
    `import { createHTTPServer } from "@trpc/server/adapters/standalone"`,
    `const t = initTRPC.create()`,
    `export const appRouter = t.router({ health: t.procedure.query(() => "ok") })`,
  ]

  async function healthRoutes(lines: readonly string[]) {
    await workspace.writeSource("src/root.ts", [...ROUTER, ...lines].join("\n"))
    const { ir } = await scanWith(workspace.root, {
      languages: [langTypescriptPlugin],
      frameworks: [trpcFrameworkPlugin],
    })
    return symbolNamed({ ir }, "appRouter").routes
  }

  it.each([
    ["writes its type for clients", [`export type AppRouter = typeof appRouter`]],
    [
      "makes a caller factory of it",
      [`export const createCaller = t.createCallerFactory(appRouter)`],
    ],
    ["makes a caller of it", [`export const caller = appRouter.createCaller({})`]],
    ["hands it to an adapter", [`createHTTPServer({ router: appRouter })`]],
  ])("serves a router at the root where its file %s", async (_, lines) => {
    expect(await healthRoutes(lines)).toEqual([procedure("query", "health")])
  })

  it("serves a router its file hands an adapter under the shorthand name router", async () => {
    await workspace.writeSource(
      "src/root.ts",
      [
        ...ROUTER.slice(0, 3),
        `export const router = t.router({ health: t.procedure.query(() => "ok") })`,
        `createHTTPServer({ router })`,
      ].join("\n"),
    )
    const { ir } = await scanWith(workspace.root, {
      languages: [langTypescriptPlugin],
      frameworks: [trpcFrameworkPlugin],
    })
    expect(symbolNamed({ ir }, "router").routes).toEqual([procedure("query", "health")])
  })

  it.each([
    ["nothing mounts it and its file serves it as no root", []],
    ["its file names it only as data", [`console.log({ router: appRouter })`]],
  ])("serves no procedure of a router where %s", async (_, lines) => {
    expect(await healthRoutes(lines)).toBeUndefined()
  })

  it("serves no procedure under a key the source does not spell, and says nothing of it", async () => {
    const logger = recordingLogger()
    await workspace.writeSource(
      "src/root.ts",
      [
        ...ROUTER.slice(0, 3),
        `const key = "dynamic"`,
        `export const appRouter = t.router({ [key]: t.procedure.query(() => 1), ok: t.procedure.query(() => 1) })`,
        `export type AppRouter = typeof appRouter`,
      ].join("\n"),
    )
    const { ir } = await scanWith(
      workspace.root,
      { languages: [langTypescriptPlugin], frameworks: [trpcFrameworkPlugin] },
      {},
      { logger },
    )
    expect(symbolNamed({ ir }, "appRouter").routes).toEqual([procedure("query", "ok")])
    expect(logger.warnings).toEqual([])
  })
})
