import { readFile } from "node:fs/promises"
import { prismaEffectsPlugin } from "@aburi/effects-prisma"
import { reactFrameworkPlugin } from "@aburi/framework-react"
import { reactRouterFrameworkPlugin } from "@aburi/framework-react-router"
import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import {
  commitAll,
  gitTestEnv,
  initRepository,
  symbolById,
  useScratchWorkspace,
} from "@aburi/test-support"
import type { Symbol as IRSymbol } from "@aburi/types"
import { beforeEach, describe, expect, it } from "vitest"
import { EXIT } from "../../src"
import { defaultOutput } from "../workspace"
import { removeWorktreeTempDirs, runBin, useBuiltBin } from "./bin"

const workspace = useScratchWorkspace("react-router-route")

// The order `aburi init` writes: framework-react alone would file a route's component as a
// plain component.
const lineup = {
  languages: [langTypescriptPlugin],
  frameworks: [reactRouterFrameworkPlugin, reactFrameworkPlugin],
  effects: [prismaEffectsPlugin],
}

const PACKAGE = JSON.stringify({
  name: "app",
  private: true,
  dependencies: { "@prisma/client": "^6.0.0", react: "^19.0.0", "react-router": "^7.9.0" },
  devDependencies: { "@react-router/dev": "^7.9.0" },
})

const ROUTES = [
  'import { type RouteConfig, index, route } from "@react-router/dev/routes"',
  "",
  'export default [index("routes/home.tsx"), route("users/:id", "routes/user.tsx")] satisfies RouteConfig',
  "",
].join("\n")

const AUTH = [
  'import { PrismaClient } from "@prisma/client"',
  "",
  "const prisma = new PrismaClient()",
  "",
  "export async function requireUser({ request }: { request: Request }, next: () => Promise<Response>) {",
  '  await prisma.session.findFirstOrThrow({ where: { token: request.headers.get("cookie") ?? "" } })',
  "  return next()",
  "}",
  "",
].join("\n")

const userRoute = (...middleware: string[]) =>
  [
    'import { PrismaClient } from "@prisma/client"',
    'import { requireUser } from "../auth.server"',
    'import { Avatar } from "../components/avatar"',
    'import type { Route } from "./+types/user"',
    "",
    "const prisma = new PrismaClient()",
    "",
    `export const middleware: Route.MiddlewareFunction[] = [${middleware.join(", ")}]`,
    "",
    "export async function loader({ params }: Route.LoaderArgs) {",
    "  return prisma.user.findUniqueOrThrow({ where: { id: params.id } })",
    "}",
    "",
    "export async function action({ params, request }: Route.ActionArgs) {",
    "  const form = await request.formData()",
    '  return prisma.user.update({ where: { id: params.id }, data: { name: String(form.get("name")) } })',
    "}",
    "",
    "export default function User({ loaderData }: Route.ComponentProps) {",
    "  return <Avatar name={loaderData.name} />",
    "}",
    "",
  ].join("\n")

const AVATAR = [
  "export function Avatar({ name }: { name: string }) {",
  "  return <span>{name}</span>",
  "}",
  "",
].join("\n")

async function writeApp(...middleware: string[]): Promise<void> {
  await workspace.writeSource("package.json", PACKAGE)
  await workspace.writeSource("app/routes.ts", ROUTES)
  await workspace.writeSource("app/auth.server.ts", AUTH)
  await workspace.writeSource("app/routes/user.tsx", userRoute(...middleware))
  await workspace.writeSource("app/components/avatar.tsx", AVATAR)
}

const USER = "ts:app/routes/user.tsx"
const effectsOf = (symbol: IRSymbol) =>
  symbol.effects.map(({ id, propagated }) => `${id}${propagated === true ? " (propagated)" : ""}`)

describe("scan — a React Router route module whose exports reach a database", () => {
  beforeEach(() => writeApp("requireUser"))

  it("files each export by its role, and a component the route renders as a component", async () => {
    const result = await scanWith(workspace.root, lineup)

    expect(
      ["loader", "action", "middleware", "User"].map(
        (name) => symbolById(result, `${USER}#${name}`).extKind,
      ),
    ).toEqual([
      "framework:react-router:loader",
      "framework:react-router:action",
      "framework:react-router:middleware",
      "framework:react-router:component",
    ])
    expect(symbolById(result, `${USER}#loader`).derivedBy).toContain("route-path:/users/:id")
    expect(symbolById(result, "ts:app/components/avatar.tsx#Avatar").extKind).toBe(
      "framework:react:component",
    )
  })

  it("puts each server function's own effect on it, and the effect its middleware has", async () => {
    const result = await scanWith(workspace.root, lineup)
    const loader = symbolById(result, `${USER}#loader`)
    const action = symbolById(result, `${USER}#action`)

    expect([loader.middleware, action.middleware]).toEqual([["requireUser"], ["requireUser"]])
    expect(effectsOf(loader)).toEqual(["db.read", "db.read (propagated)"])
    expect(effectsOf(action)).toEqual(["db.write", "db.read (propagated)"])
  })

  it("leaves the middleware off a route the route config does not name", async () => {
    await workspace.writeSource(
      "app/routes.ts",
      [
        'import { type RouteConfig, index } from "@react-router/dev/routes"',
        "",
        'export default [index("routes/home.tsx")] satisfies RouteConfig',
        "",
      ].join("\n"),
    )
    await workspace.writeSource(
      "app/routes/user.tsx",
      userRoute("requireUser").replace('import type { Route } from "./+types/user"\n', ""),
    )

    const result = await scanWith(workspace.root, lineup)
    const loader = symbolById(result, `${USER}#loader`)

    expect(loader.extKind).toBeNull()
    expect(effectsOf(loader)).toEqual(["db.read"])
  })
})

describe("aburi diff — a React Router route that loses its middleware", () => {
  useBuiltBin()

  beforeEach(async () => {
    await writeApp("requireUser")
    await workspace.writeSource(
      "aburi.json",
      JSON.stringify({
        languages: ["lang-typescript"],
        frameworks: ["framework-react-router", "framework-react"],
        effects: ["effects-prisma"],
      }),
    )
    await initRepository(workspace.root)
    await commitAll(workspace.root, "c1")
    await workspace.writeSource("app/routes/user.tsx", userRoute())
    await commitAll(workspace.root, "c2")
    return () => removeWorktreeTempDirs(workspace.root)
  })

  it("reports the loader and the action losing it, which a logic gate stops", async () => {
    const run = await runBin(
      workspace.root,
      ["diff", "HEAD~1..HEAD", "--fail-on", "logic-changed"],
      gitTestEnv(workspace.root),
    )
    expect(run.code, run.stderr).toBe(EXIT.GATE)

    const report = await readFile(defaultOutput(workspace.root, "diff.md"), "utf8")
    expect(report.match(/- middleware requireUser/g)).toHaveLength(2)
  })
})
