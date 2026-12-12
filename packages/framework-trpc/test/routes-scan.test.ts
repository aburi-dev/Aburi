import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolNamed, useScratchWorkspace } from "@aburi/test-support"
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
