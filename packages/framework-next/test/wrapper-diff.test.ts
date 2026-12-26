import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith, scanWith } from "@aburi/test-harness"
import { onlyChange, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { nextFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("next-wrappers")

const lineup = { languages: [langTypescriptPlugin], frameworks: [nextFrameworkPlugin] }

const NEXT_APP = JSON.stringify({ dependencies: { next: "^16.0.0" } })

const IMPORTS = 'import { actionClient, auth, listUsers, withAuth } from "@/auth"\n'

describe("a function Next.js runs behind a wrapper of the app's own", () => {
  it.each([
    [
      "a route handler",
      "app/api/users/route.ts",
      (role: string) =>
        `export const POST = withAuth(async () => new Response(), { role: "${role}" })`,
      (role: string) => `withAuth(…, { role: "${role}" })`,
    ],
    [
      "a route handler exported under two verbs, by name",
      "app/api/users/route.ts",
      (role: string) =>
        `const handler = withAuth(listUsers, "${role}")\nexport { handler as GET, handler as POST }`,
      (role: string) => `withAuth(listUsers, "${role}")`,
    ],
    [
      "a Pages Router API route",
      "pages/api/users.ts",
      (role: string) => `export default withAuth(async () => {}, { role: "${role}" })`,
      (role: string) => `withAuth(…, { role: "${role}" })`,
    ],
    [
      "a data function",
      "pages/users.tsx",
      (role: string) =>
        `export const getServerSideProps = withAuth(async () => ({ props: {} }), "${role}")`,
      (role: string) => `withAuth(…, "${role}")`,
    ],
    [
      "a page",
      "app/users/page.tsx",
      (role: string) =>
        `export default withAuth(async function Page() { return null }, { role: "${role}" })`,
      (role: string) => `withAuth(…, { role: "${role}" })`,
    ],
    [
      "a server action",
      "lib/actions.ts",
      (role: string) =>
        `"use server"\nexport const remove = actionClient.role("${role}").action(async () => {})`,
      (role: string) => `actionClient.role("${role}").action(…)`,
    ],
    [
      "the middleware",
      "proxy.ts",
      (role: string) => `export const proxy = auth(async () => {}, { role: "${role}" })`,
      (role: string) => `auth(…, { role: "${role}" })`,
    ],
  ])(
    "%s: an option of the wrapper is a logic change that names it",
    async (_, file, source, name) => {
      await workspace.writeSource("package.json", NEXT_APP)
      const withImports = (role: string) =>
        source(role).startsWith('"use server"')
          ? source(role).replace("\n", `\n${IMPORTS}`)
          : `${IMPORTS}${source(role)}`
      const { diff } = await diffOfEditWith(
        workspace,
        lineup,
        file,
        withImports("admin"),
        withImports("user"),
      )

      const { delta } = onlyChange(diff)
      expect(delta).toMatchObject({
        apiChanged: false,
        logicChanged: true,
        middleware: { added: [name("user")], removed: [name("admin")], reordered: false },
      })
    },
  )

  it("names no middleware for a function written in place", async () => {
    await workspace.writeSource("package.json", NEXT_APP)
    await workspace.writeSource(
      "app/api/a/route.ts",
      "export const GET = async () => new Response()\n",
    )
    const { ir } = await scanWith(workspace.root, lineup)

    expect(ir.symbols.map(({ name, middleware }) => [name, middleware])).toEqual([
      ["GET", undefined],
    ])
  })
})
