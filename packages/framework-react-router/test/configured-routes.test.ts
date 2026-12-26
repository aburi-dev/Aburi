import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith, scanWith } from "@aburi/test-harness"
import { onlyChange, symbolNamed, useScratchWorkspace } from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"
import { reactRouterFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("react-router-configured")

const LINEUP = { languages: [langTypescriptPlugin], frameworks: [reactRouterFrameworkPlugin] }

const HELPERS = [
  'import { index, layout, prefix, route } from "@react-router/dev/routes"',
  'import { flatRoutes } from "@react-router/fs-routes"',
  "",
].join("\n")

const CONFIG = "app/routes.ts"

const ROUTES = "framework:react-router:routes"

beforeEach(async () => {
  await workspace.writeSource(
    "package.json",
    JSON.stringify({ devDependencies: { "@react-router/dev": "^7.9.0" } }),
  )
})

const scanned = async (config: string) => {
  await workspace.writeSource(CONFIG, `${HELPERS}${config}\n`)
  return scanWith(workspace.root, LINEUP)
}

describe("the default export of a React Router route config", () => {
  it.each<[string, string, string[]]>([
    [
      "each route in the order of the paths, with the modules a request goes through",
      'export default [route("users", "users.tsx", [index("./list.tsx"), route(":id", "user.tsx")]), index("home.tsx")] satisfies RouteConfig',
      [
        '"index /" home',
        '"index /users" users list',
        '"route /users" users',
        '"route /users/:id" users user',
      ],
    ],
    [
      "a layout with no path on the routes inside it alone",
      'export default [layout("auth.tsx", [route("me", "me.tsx")])]',
      ['"route /me" auth me'],
    ],
    [
      "a prefix as part of each path",
      'export default [...prefix("api", [route("users", "users.ts")])]',
      ['"route /api/users" users'],
    ],
    [
      "a path or a module it computes as unread",
      'export default [route(path(), "a.tsx"), route("b", file())]',
      ['"route /b" <computed>', '"route <computed>" a'],
    ],
    [
      "a directory of file routes, with what it leaves out",
      'export default [route("admin", "admin.tsx", await flatRoutes({ rootDirectory: "admin", ignoredRouteFiles: ["**/*.test.tsx"] })), ...(await flatRoutes({ ignoredRouteFiles: ignored() }))]',
      [
        '"flatRoutes /" routes except <computed>',
        '"flatRoutes /admin" admin admin except "**/*.test.tsx"',
        '"route /admin" admin',
      ],
    ],
    [
      "entries it cannot read by their names, under the path they are at",
      'import { admin } from "./admin"\nexport default [...admin, ...prefix("ops", admin), layout("shell.tsx", admin)]',
      ['"routes /" ...admin', '"routes /" shell admin', '"routes /ops" admin'],
    ],
  ])("names %s", async (_label, config, middleware) => {
    expect(symbolNamed(await scanned(config), "<default>")).toMatchObject({
      extKind: ROUTES,
      derivedBy: expect.arrayContaining([ROUTES]),
      middleware,
    })
  })

  it.each([
    ["a call", "export default flatRoutes()", "<default>"],
    ["a binding", "const routes = [...(await flatRoutes())]\nexport default routes", "routes"],
  ])("is read where it is %s", async (_label, config, name) => {
    expect(symbolNamed(await scanned(config), name)).toMatchObject({
      extKind: ROUTES,
      middleware: ['"flatRoutes /" routes'],
    })
  })

  it("is no route config in a package that is not React Router's", async () => {
    await workspace.writeSource("package.json", JSON.stringify({ dependencies: { vue: "^3" } }))
    await workspace.writeSource(CONFIG, "export default [page('a')]\n")
    const { ir } = await scanWith(workspace.root, LINEUP)

    expect(ir.symbols.map(({ extKind }) => extKind)).toEqual([null])
  })
})

describe("diff — a React Router route config", () => {
  const written = (entries: string) => `${HELPERS}export default [${entries}]\n`

  it.each([
    [
      "the path of a route",
      'route("orders/:id", "order.ts")',
      'route("admin/orders/:id", "order.ts")',
      { removed: ['"route /orders/:id" order'], added: ['"route /admin/orders/:id" order'] },
    ],
    [
      "a layout a route no longer goes through",
      'layout("auth.tsx", [route("me", "me.tsx")])',
      'route("me", "me.tsx")',
      { removed: ['"route /me" auth me'], added: ['"route /me" me'] },
    ],
  ])("reports %s as a logic change of the config", async (_label, before, after, middleware) => {
    const { diff } = await diffOfEditWith(
      workspace,
      LINEUP,
      CONFIG,
      written(before),
      written(after),
    )

    expect(onlyChange(diff).delta).toMatchObject({ logicChanged: true, middleware })
  })

  it("reports no logic change where its entries change places", async () => {
    const entries = ['route("a", "a.tsx")', 'route("b", "b.tsx")']
    const { diff } = await diffOfEditWith(
      workspace,
      LINEUP,
      CONFIG,
      written(entries.join(", ")),
      written(entries.toReversed().join(", ")),
    )

    expect(onlyChange(diff).delta).toMatchObject({ logicChanged: false })
  })
})
