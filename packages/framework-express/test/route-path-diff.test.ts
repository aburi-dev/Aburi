import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import { changeLines, httpRoute, soleChange, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { expressFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("route-path")

const SOURCE = "src/routes.ts"

const lineup = { languages: [langTypescriptPlugin], frameworks: [expressFrameworkPlugin] }

const routes = (...registrations: string[]) =>
  [
    'import { Router } from "express"',
    'import { list, requireAdmin } from "./handlers"',
    "export const router = Router()",
    ...registrations,
    "",
  ].join("\n")

const remove = (path: string, ...middleware: string[]) => removeOn("router", path, ...middleware)

const removeOn = (receiver: string, path: string, ...middleware: string[]) =>
  `${receiver}.delete("${path}", ${[...middleware, "async (_req, res) => {\n  res.status(204).end()\n}"].join(", ")})`

describe("diff — a route whose path is edited", () => {
  it("is one Symbol that lost its middleware when only a parameter was renamed", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      SOURCE,
      routes(remove("/users/:id", "requireAdmin"), 'router.get("/users", list)'),
      routes(remove("/users/:userId"), 'router.get("/users", list)'),
    )

    const change = soleChange(diff.symbols, "moved+changed")
    expect(change).toMatchObject({
      rationale: "name-signature",
      throughRoutes: 1,
      before: { routes: [httpRoute("DELETE", "*/users/{id}")] },
      after: { routes: [httpRoute("DELETE", "*/users/{userId}")] },
      delta: { middleware: { added: [], removed: ["requireAdmin"], reordered: false } },
    })
  })

  it("is one Symbol where a chain's path serves several methods", async () => {
    const chain = (path: string, ...middleware: string[]) =>
      `router.route("${path}").get(${[...middleware, "list"].join(", ")}).put(requireAdmin, list)`
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      SOURCE,
      routes(chain("/users/:id")),
      routes(chain("/users/:userId", "requireAdmin")),
    )

    expect(soleChange(diff.symbols, "moved+changed")).toMatchObject({ throughRoutes: 2 })
  })

  it("is one removed and one added when another unmounted router registers it", async () => {
    const PUBLIC = "export const publicRouter = Router()"
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      SOURCE,
      routes(PUBLIC, remove("/users/:id", "requireAdmin")),
      routes(PUBLIC, removeOn("publicRouter", "/users/:id")),
    )

    expect(changeLines(diff.symbols)).toEqual([
      "added ts:src/routes.ts#publicRouter__delete__$users$Zid__d0",
      "removed ts:src/routes.ts#router__delete__$users$Zid__d0",
    ])
  })

  it("is one removed and one added when it serves another endpoint", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      SOURCE,
      routes(remove("/users/:id", "requireAdmin")),
      routes(remove("/v2/users/:id")),
    )

    expect(changeLines(diff.symbols)).toEqual([
      "added ts:src/routes.ts#router__delete__$v2$users$Zid__d0",
      "removed ts:src/routes.ts#router__delete__$users$Zid__d0",
    ])
  })
})
