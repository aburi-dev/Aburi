import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfMoveWith, scanWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"
import { reactRouterFrameworkPlugin } from "../src/index"
import { servedPaths } from "../src/served-paths"

const workspace = useScratchWorkspace("react-router-served")

const LINEUP = { languages: [langTypescriptPlugin], frameworks: [reactRouterFrameworkPlugin] }

const HELPERS = 'import { index, layout, prefix, route } from "@react-router/dev/routes"\n'

const FILE_ROUTES = [
  'import { flatRoutes } from "@react-router/fs-routes"',
  "export default flatRoutes()",
].join("\n")

const MODULE = [
  'import { remove } from "~/orders"',
  "export async function loader() { return null }",
  "export async function action({ params, request }) {",
  "  if (!request.headers.has('x-user')) throw new Response(null, { status: 401 })",
  "  return remove(params.id)",
  "}",
  "",
].join("\n")

beforeEach(async () => {
  await workspace.writeSource(
    "package.json",
    JSON.stringify({ devDependencies: { "@react-router/dev": "^7.9.0" } }),
  )
})

const WRITES = ["POST", "PUT", "PATCH", "DELETE"]

/** By Symbol, `<method> <path>` for each route it serves. */
async function servedUnder(config: string, modules: Readonly<Record<string, string>>) {
  await workspace.writeSource("app/routes.ts", config)
  for (const [path, source] of Object.entries(modules)) await workspace.writeSource(path, source)
  const { ir } = await scanWith(workspace.root, LINEUP)
  return Object.fromEntries(
    ir.symbols.flatMap(({ source, name, routes }) =>
      routes === undefined
        ? []
        : [
            [
              `${source.file}#${name}`,
              routes.map((route) => `${route.method} ${route.path}`).toSorted(),
            ],
          ],
    ),
  )
}

const on = (path: string, methods: readonly string[]) =>
  methods.map((method) => `${method} ${path}`).toSorted()

describe("servedPaths, of a route's pattern", () => {
  it.each<[string, string[]]>([
    ["/", ["/"]],
    ["/users/:id", ["/users/{id}"]],
    ["/users/:user-id", ["/users/{user-id}"]],
    ["/files/*", ["/files/{...}"]],
    ["/sitemap.xml", ["/sitemap.xml"]],
    ["/:lang?/about", ["/about", "/{lang}/about"]],
    ["/en?/about", ["/about", "/en/about"]],
    ["/log/:year?/:month?", ["/log", "/log/{year}", "/log/{year}/{month}"]],
    ["/users/:id.json", []],
    ["/files*", []],
    ["/a/*/b", []],
    ["/:a?/:b?/:c?/:d?/:e?", []],
  ])("reads %s", (pattern, paths) => {
    expect(servedPaths(pattern)).toEqual(paths)
  })
})

describe("the routes a React Router route module serves", () => {
  it("are GET for its loader and the other methods for its action, at the path the config gives", async () => {
    const served = await servedUnder(
      `${HELPERS}export default [...prefix("api", [route("orders/:id", "features/order.ts")])]`,
      { "app/features/order.ts": MODULE },
    )

    expect(served).toEqual({
      "app/features/order.ts#loader": ["GET /api/orders/{id}"],
      "app/features/order.ts#action": on("/api/orders/{id}", WRITES),
    })
  })

  it("are at the path its file name spells, for a file route", async () => {
    const loader = "export const loader = async () => null\n"
    const served = await servedUnder(FILE_ROUTES, {
      "app/routes/api.orders.$id.ts": loader,
      "app/routes/_auth.login.tsx": loader,
      "app/routes/($lang).docs.$.tsx": loader,
      "app/routes/sitemap[.]xml.ts": loader,
    })

    expect(served).toEqual({
      "app/routes/api.orders.$id.ts#loader": ["GET /api/orders/{id}"],
      "app/routes/_auth.login.tsx#loader": ["GET /login"],
      "app/routes/($lang).docs.$.tsx#loader": ["GET /docs/{...}", "GET /{lang}/docs/{...}"],
      "app/routes/sitemap[.]xml.ts#loader": ["GET /sitemap.xml"],
    })
  })

  it("are at each place the config names the module, and on a layout with a path its index goes under", async () => {
    const loader = "export const loader = async () => null\n"
    const served = await servedUnder(
      `${HELPERS}export default [route("a", "x.ts"), route("b", "x.ts"), route("users", "users.tsx", [index("list.tsx")])]`,
      { "app/x.ts": loader, "app/users.tsx": loader, "app/list.tsx": loader },
    )

    expect(served).toEqual({
      "app/x.ts#loader": ["GET /a", "GET /b"],
      "app/users.tsx#loader": ["GET /users"],
      "app/list.tsx#loader": ["GET /users"],
    })
  })

  it("are none for the root module, a layout with no path, a computed path or what runs in the browser", async () => {
    const served = await servedUnder(
      `${HELPERS}const PATH = ["a", "b"].join("/")\nexport default [layout("shell.tsx", [route("a", "a.tsx")]), route(PATH, "computed.tsx")]`,
      {
        "app/root.tsx": "export const loader = async () => null\n",
        "app/shell.tsx": "export const loader = async () => null\n",
        "app/computed.tsx": "export const loader = async () => null\n",
        "app/a.tsx":
          "export const clientLoader = async () => null\nexport const clientAction = async () => null\nexport default function A() { return null }\n",
      },
    )

    expect(served).toEqual({})
  })
})

describe("a React Router route module whose path changes, its body as it was", () => {
  it("changes its routes where its file is renamed, and only moves behind a pathless layout", async () => {
    await workspace.writeSource("app/routes.ts", FILE_ROUTES)
    const source = MODULE.replace("export async function loader() { return null }\n", "")
    const from = "app/routes/orders.$id.ts"
    const renamed = await diffOfMoveWith(
      workspace,
      LINEUP,
      from,
      "app/routes/admin.orders.$id.ts",
      source,
    )
    const nested = await diffOfMoveWith(
      workspace,
      LINEUP,
      from,
      "app/routes/_shell.orders.$id.ts",
      source,
    )

    expect(renamed.diff.symbols).toMatchObject([
      { status: "moved+changed", delta: { routesChanged: true, logicChanged: false } },
    ])
    expect(nested.diff.symbols).toMatchObject([{ status: "moved" }])
  })
})
