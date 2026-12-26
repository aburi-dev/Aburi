import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfMoveWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { trpcFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("moved-router")

const LINEUP = { languages: [langTypescriptPlugin], frameworks: [trpcFrameworkPlugin] }

const TRPC = "@acme/trpc"

const POST_ROUTER = [
  `import { publicProcedure, router } from "${TRPC}"`,
  "export const postRouter = router({ byId: publicProcedure.query(() => 1) })",
  "",
].join("\n")

const rootRouter = (key: string, postModule: string) =>
  [
    `import { router } from "${TRPC}"`,
    `import { postRouter } from "${postModule}"`,
    `export const appRouter = router({ ${key}: postRouter })`,
    "export type AppRouter = typeof appRouter",
    "",
  ].join("\n")

describe("diff — a tRPC router whose file moved, its procedures as they were", () => {
  it.each([
    [
      "moves alone where the root imports it by a path the scan cannot follow",
      "post",
      "~/post",
      "moved",
    ],
    ["moves alone where the root mounts it as before", "post", "./routers/post", "moved"],
    [
      "changes its routes where the root mounts it at another key",
      "posts",
      "./routers/post",
      "moved+changed",
    ],
  ])("%s", async (_, key, postModule, status) => {
    await workspace.writeSource("server/root.ts", rootRouter("post", "./post"))
    const { base, diff } = await diffOfMoveWith(
      workspace,
      LINEUP,
      "server/post.ts",
      "server/routers/post.ts",
      POST_ROUTER,
      { "server/root.ts": rootRouter(key, postModule) },
    )

    const served = base.ir.symbols.flatMap(({ routes }) => routes ?? [])
    expect(served).toEqual([{ protocol: "trpc", method: "query", path: "post.byId" }])
    const moved = diff.symbols.filter((change) => change.status.startsWith("moved"))
    expect(moved.map((change) => change.status)).toEqual([status])
  })
})
