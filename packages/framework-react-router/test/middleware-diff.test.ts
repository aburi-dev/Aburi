import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { reactRouterFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("react-router-middleware")

const lineup = { languages: [langTypescriptPlugin], frameworks: [reactRouterFrameworkPlugin] }

const MODULE = "app/routes/admin.tsx"

const admin = (...middleware: string[]) =>
  [
    'import { audit, requireAdmin } from "~/middleware"',
    'import type { Route } from "./+types/admin"',
    `export const middleware: Route.MiddlewareFunction[] = [${middleware.join(", ")}]`,
    "export async function loader() { return null }",
    "export async function action() { return null }",
    "",
  ].join("\n")

describe("a route module's middleware export, across an edit", () => {
  it("reports the guard it loses on the loader and the action, and the export changed", async () => {
    await workspace.writeSource(
      "package.json",
      JSON.stringify({ devDependencies: { "@react-router/dev": "^7.9.0" } }),
    )
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      MODULE,
      admin("requireAdmin", "audit"),
      admin("audit"),
    )

    const changed = diff.symbols.flatMap((change) =>
      change.status === "changed"
        ? [[change.after.name, change.delta.middleware ?? null] as const]
        : [],
    )
    expect(Object.fromEntries(changed)).toEqual({
      middleware: null,
      loader: { added: [], removed: ["requireAdmin"], reordered: false },
      action: { added: [], removed: ["requireAdmin"], reordered: false },
    })
  })
})
