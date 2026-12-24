import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import { soleChange, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { trpcFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("procedure-identity")

const lineup = { languages: [langTypescriptPlugin], frameworks: [trpcFrameworkPlugin] }

const server = (name: string, procedure: string) =>
  [
    `import { initTRPC } from "@trpc/server"`,
    `import { isAuthed } from "./middleware"`,
    `const t = initTRPC.create()`,
    `export const ${name} = ${procedure}`,
    `export const appRouter = t.router({ byId: ${name} })`,
    `export type AppRouter = typeof appRouter`,
    "",
  ].join("\n")

describe("diff — a procedure renamed at its path", () => {
  it("is one Symbol that lost its middleware", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      "src/server.ts",
      server("load", `t.procedure.use(isAuthed).query(({ input }) => find(input))`),
      server("fetchPost", `t.procedure.query(({ input }) => findAny(input))`),
    )

    expect(soleChange(diff.symbols, "moved+changed")).toMatchObject({
      before: { name: "load" },
      after: { name: "fetchPost" },
      throughRoutes: 1,
      delta: { middleware: { added: [], removed: ["isAuthed"], reordered: false } },
    })
    expect(diff.summary).toMatchObject({ added: 0, removed: 0 })
  })
})
