import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import { symbolNamed, useScratchWorkspace } from "@aburi/test-support"
import type { DiffResult } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { reactRouterFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("react-router-middleware")

const lineup = { languages: [langTypescriptPlugin], frameworks: [reactRouterFrameworkPlugin] }

const MODULE = "app/routes/admin.tsx"

const REACT_ROUTER_APP = JSON.stringify({ devDependencies: { "@react-router/dev": "^7.9.0" } })

const admin = (...middleware: string[]) =>
  [
    'import { audit, requireAdmin } from "~/middleware"',
    'import type { Route } from "./+types/admin"',
    `export const middleware: Route.MiddlewareFunction[] = [${middleware.join(", ")}]`,
    "export async function loader() { return null }",
    "export async function action() { return null }",
    "",
  ].join("\n")

/** Each changed Symbol's name, with whether its logic changed and its middleware delta. */
function changes(diff: DiffResult) {
  return Object.fromEntries(
    diff.symbols.flatMap((change) =>
      change.status === "changed"
        ? [
            [
              change.after.name,
              { logic: change.delta.logicChanged, middleware: change.delta.middleware ?? null },
            ] as const,
          ]
        : [],
    ),
  )
}

describe("a route module's middleware export, across an edit", () => {
  it("reports the guard it loses on the loader and the action, and the export changed", async () => {
    await workspace.writeSource("package.json", REACT_ROUTER_APP)
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      MODULE,
      admin("requireAdmin", "audit"),
      admin("audit"),
    )

    const removed = { added: [], removed: ["requireAdmin"], reordered: false }
    expect(changes(diff)).toEqual({
      middleware: { logic: true, middleware: null },
      loader: { logic: true, middleware: removed },
      action: { logic: true, middleware: removed },
    })
  })

  it("reports an option of the wrapper a loader goes through, after the module's own middleware", async () => {
    const withRole = (role: string) =>
      [
        'import { audit, withUser } from "~/middleware"',
        "export const middleware = [audit]",
        `export const loader = withUser(async () => null, { role: "${role}" })`,
        "",
      ].join("\n")
    await workspace.writeSource("package.json", REACT_ROUTER_APP)
    const { diff, head } = await diffOfEditWith(
      workspace,
      lineup,
      MODULE,
      withRole("admin"),
      withRole("user"),
    )

    expect(changes(diff)).toEqual({
      loader: {
        logic: true,
        middleware: {
          added: ['withUser(…, { role: "user" })'],
          removed: ['withUser(…, { role: "admin" })'],
          reordered: false,
        },
      },
    })
    expect(head.ir.symbols.find(({ name }) => name === "loader")?.middleware).toEqual([
      "audit",
      'withUser(…, { role: "user" })',
    ])
  })

  it("reads a binding that holds the wrapped function, and calls the function it is handed", async () => {
    const action = (role: string) =>
      [
        'import { audit, save, withUser } from "~/middleware"',
        "export const middleware = [audit]",
        `const guarded = withUser(save, { role: "${role}" })`,
        "export const action = guarded",
        "",
      ].join("\n")
    await workspace.writeSource("package.json", REACT_ROUTER_APP)
    const { diff, head } = await diffOfEditWith(
      workspace,
      lineup,
      MODULE,
      action("admin"),
      action("user"),
    )

    expect(changes(diff).action).toEqual({
      logic: true,
      middleware: {
        added: ['withUser(save, { role: "user" })'],
        removed: ['withUser(save, { role: "admin" })'],
        reordered: false,
      },
    })
    expect(symbolNamed(head, "action").calls.map(({ target }) => target)).toEqual([
      "audit",
      "save",
      "guarded",
    ])
  })

  it("reports a guard removed inside an inline middleware function on the export the loader calls", async () => {
    await workspace.writeSource("package.json", REACT_ROUTER_APP)
    const inline = (...guard: string[]) =>
      [
        'import { getUser } from "~/session"',
        'import { redirect } from "react-router"',
        'import type { Route } from "./+types/admin"',
        "export const middleware: Route.MiddlewareFunction[] = [async ({ request }, next) => {",
        "  const user = await getUser(request)",
        ...guard,
        "  return next()",
        "}]",
        "export async function loader() { return null }",
        "",
      ].join("\n")
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      MODULE,
      inline('  if (!user) throw redirect("/login")'),
      inline(),
    )

    expect(changes(diff)).toEqual({ middleware: { logic: true, middleware: null } })
  })
})

describe("an untouched route module's guards, across an edit of the route config", () => {
  const HELPERS = 'import { route } from "@react-router/dev/routes"'

  it.each<[string, string]>([
    [
      "a conditional spread the plugin cannot read",
      `${HELPERS}\nexport default [...(process.env.X ? [route("a", "features/a.tsx")] : [])]`,
    ],
    [
      "a comma dropped mid-edit",
      `${HELPERS}\nexport default [route("b", "features/b.tsx") route("a", "features/a.tsx")]`,
    ],
    [
      "a semicolon typed for a comma mid-edit",
      `${HELPERS}\nexport default [route("b", "features/b.tsx"); route("a", "features/a.tsx")]`,
    ],
  ])("reports no change on its loader when the config becomes %s", async (_case, after) => {
    await workspace.writeSource("package.json", REACT_ROUTER_APP)
    await workspace.writeSource(
      "app/features/a.tsx",
      [
        'import { requireUser } from "~/middleware"',
        "export const middleware = [requireUser]",
        "export async function loader() { return null }",
        "",
      ].join("\n"),
    )
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      "app/routes.ts",
      `${HELPERS}\nexport default [route("b", "features/b.tsx"), route("a", "features/a.tsx")]`,
      after,
    )

    const loader = changes(diff).loader
    expect([loader?.logic ?? false, loader?.middleware?.removed ?? []]).toEqual([false, []])
  })
})
