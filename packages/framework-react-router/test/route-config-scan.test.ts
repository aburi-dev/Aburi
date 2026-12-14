import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { frameworkEntries, useScratchWorkspace } from "@aburi/test-support"
import type { Symbol as IRSymbol } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { reactRouterFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("react-router-config")

const HELPERS = 'import { index, layout, prefix, route } from "@react-router/dev/routes"'
const FLAT = 'import { flatRoutes } from "@react-router/fs-routes"'

/** `loader` of `module` under the route config `config`, as the scan gives it. */
async function loaderUnder(config: string, module: string): Promise<IRSymbol | undefined> {
  await workspace.writeSource(
    "package.json",
    JSON.stringify({ devDependencies: { "@react-router/dev": "^7.9.0" } }),
  )
  await workspace.writeSource("app/root.tsx", "export default function App() { return null }")
  await workspace.writeSource("app/routes.ts", config)
  await workspace.writeSource(module, "export async function loader() { return null }")
  const { ir } = await scanWith(workspace.root, {
    languages: [langTypescriptPlugin],
    frameworks: [reactRouterFrameworkPlugin],
  })
  return ir.symbols.find(({ source, name }) => source.file === module && name === "loader")
}

/** The plugin's entries past the role on `loader` of `module`, under the route config `config`. */
async function placed(config: string, module: string): Promise<string[] | null> {
  const loader = await loaderUnder(config, module)
  if (loader === undefined || loader.extKind === null) return null
  return frameworkEntries(loader, "framework:react-router:").slice(1)
}

const CONFIG = "framework:react-router:route-config"
const FILE_ROUTES = "framework:react-router:file-routes"
const EXPORTS = "framework:react-router:route-exports"

describe("scan — the route config a React Router app writes in app/routes.ts", () => {
  it.each<[string, string, string, string[] | null]>([
    [
      "flatRoutes() as the whole config",
      `${FLAT}\nexport default flatRoutes() satisfies RouteConfig`,
      "app/routes/concerts.$city.tsx",
      [FILE_ROUTES, "route-path:/concerts/:city"],
    ],
    [
      "a config the default export names by a binding",
      `${HELPERS}\nconst routes = [route("about", "routes/about.tsx")]\nexport default routes`,
      "app/routes/about.tsx",
      [CONFIG, "route-path:/about"],
    ],
    [
      "helpers imported under other names",
      'import { route as page } from "@react-router/dev/routes"\nexport default [page("about", "routes/about.tsx")]',
      "app/routes/about.tsx",
      [CONFIG, "route-path:/about"],
    ],
    [
      "helpers called through a namespace",
      'import * as r from "@react-router/dev/routes"\nexport default [r.route("about", "routes/about.tsx")]',
      "app/routes/about.tsx",
      [CONFIG, "route-path:/about"],
    ],
    [
      "Remix's route config helpers",
      'import { route } from "@remix-run/route-config"\nexport default [route("about", "routes/about.tsx")]',
      "app/routes/about.tsx",
      [CONFIG, "route-path:/about"],
    ],
    [
      "a route written as an object",
      'export default [{ path: "about", file: "routes/about.tsx" }]',
      "app/routes/about.tsx",
      [CONFIG, "route-path:/about"],
    ],
    [
      "a child route whose path starts at the root",
      `${HELPERS}\nexport default [route("users", "routes/users.tsx", [route("/members/:id", "routes/member.tsx")])]`,
      "app/routes/member.tsx",
      [CONFIG, "route-path:/members/:id"],
    ],
    [
      "a prefix inside a route's children",
      `${HELPERS}\nexport default [route("a", "routes/a.tsx", [...prefix("b/", [route("/c", "routes/c.tsx")])])]`,
      "app/routes/c.tsx",
      [CONFIG, "route-path:/a/b/c"],
    ],
    [
      "a prefix over a layout, which passes it to the layout's children",
      `${HELPERS}\nexport default [...prefix("admin", [layout("routes/shell.tsx", [index("routes/dashboard.tsx")])])]`,
      "app/routes/dashboard.tsx",
      [CONFIG, "route-path:/admin", "index-route"],
    ],
    [
      "one module two routes name",
      `${HELPERS}\nexport default [route("a", "routes/shared.tsx", { id: "a" }), route("b", "routes/shared.tsx", { id: "b" })]`,
      "app/routes/shared.tsx",
      [CONFIG, "route-path:/a", "route-path:/b"],
    ],
    [
      "a route whose path the config computes",
      `${HELPERS}\nconst PATH = ["a", "b"].join("/")\nexport default [route(PATH, "routes/about.tsx")]`,
      "app/routes/about.tsx",
      [CONFIG],
    ],
    [
      "a module flatRoutes ignores",
      `${FLAT}\nexport default flatRoutes({ ignoredRouteFiles: ["routes/about.tsx"] })`,
      "app/routes/about.tsx",
      null,
    ],
    [
      "a module of app/routes a config without flatRoutes does not name",
      `${HELPERS}\nexport default [route("about", "routes/about.tsx")]`,
      "app/routes/contact.tsx",
      null,
    ],
    [
      "a module a route config spreading routes it imports may name",
      `${HELPERS}\nimport { admin } from "./admin-routes"\nexport default [...admin]`,
      "app/routes/contact.tsx",
      [EXPORTS],
    ],
    [
      "a helper of the same name another module exports",
      'import { route } from "./my-helpers"\nexport default [route("about", "routes/about.tsx")]',
      "app/routes/about.tsx",
      [EXPORTS],
    ],
    [
      "a module a conditional spread may name",
      `${HELPERS}\nexport default [...(process.env.X ? [route("a", "features/a.tsx")] : [])]`,
      "app/features/a.tsx",
      [EXPORTS],
    ],
    [
      "flatRoutes() under a prefix",
      `${HELPERS}\n${FLAT}\nexport default [...prefix("admin", await flatRoutes({ rootDirectory: "admin" }))]`,
      "app/admin/users.tsx",
      [FILE_ROUTES, "route-path:/admin/users"],
    ],
    [
      "flatRoutes() as a route's children",
      `${HELPERS}\n${FLAT}\nexport default [route("admin", "admin/layout.tsx", await flatRoutes({ rootDirectory: "admin/routes" }))]`,
      "app/admin/routes/users.tsx",
      [FILE_ROUTES, "route-path:/admin/users"],
    ],
    [
      "flatRoutes() under a prefix the config computes",
      `${HELPERS}\n${FLAT}\nexport default [...prefix(base(), await flatRoutes())]`,
      "app/routes/users.tsx",
      [FILE_ROUTES],
    ],
    [
      "ignoredRouteFiles a binding holds",
      `${FLAT}\nconst IGNORED = ["**/*.test.tsx"]\nexport default flatRoutes({ ignoredRouteFiles: IGNORED })`,
      "app/routes/a.test.tsx",
      null,
    ],
    [
      "a rootDirectory written as a shorthand property",
      `${FLAT}\nconst rootDirectory = "pages"\nexport default flatRoutes({ rootDirectory })`,
      "app/pages/about.tsx",
      [FILE_ROUTES, "route-path:/about"],
    ],
    [
      "flatRoutes() options a binding holds",
      `${FLAT}\nconst options = { rootDirectory: "pages" }\nexport default flatRoutes(options)`,
      "app/pages/about.tsx",
      [FILE_ROUTES, "route-path:/about"],
    ],
    [
      "a path written as a shorthand property",
      'const path = "about"\nexport default [{ path, file: "routes/about.tsx" }]',
      "app/routes/about.tsx",
      [CONFIG, "route-path:/about"],
    ],
    [
      "a route object whose spread may write its path",
      'const base = { path: "about" }\nexport default [{ ...base, file: "routes/about.tsx" }]',
      "app/routes/about.tsx",
      [CONFIG],
    ],
    [
      "an entry bound to a name",
      `${HELPERS}\nconst about = route("about", "routes/about.tsx")\nexport default [about]`,
      "app/routes/about.tsx",
      [CONFIG, "route-path:/about"],
    ],
    [
      "a config an export clause exports as default",
      `${HELPERS}\nconst routes = [route("about", "routes/about.tsx")]\nexport { routes as default }`,
      "app/routes/about.tsx",
      [CONFIG, "route-path:/about"],
    ],
    [
      "a binding that spreads itself",
      `${HELPERS}\nconst routes = [route("a", "routes/a.tsx"), ...routes]\nexport default routes`,
      "app/routes/a.tsx",
      [CONFIG, "route-path:/a"],
    ],
    [
      "a route's children after its options",
      `${HELPERS}\nexport default [route("p", "routes/p.tsx", { id: "p" }, [route("c", "routes/c.tsx")])]`,
      "app/routes/c.tsx",
      [CONFIG, "route-path:/p/c"],
    ],
    [
      "a layout's children after its options",
      `${HELPERS}\nexport default [layout("routes/l.tsx", { id: "l" }, [route("c", "routes/c.tsx")])]`,
      "app/routes/c.tsx",
      [CONFIG, "route-path:/c"],
    ],
    [
      "an index route directly under a route",
      `${HELPERS}\nexport default [route("p", "routes/p.tsx", [index("routes/home.tsx")])]`,
      "app/routes/home.tsx",
      [CONFIG, "route-path:/p", "index-route"],
    ],
  ])("reads %s", async (_case, config, module, expected) => {
    expect(await placed(config, module)).toEqual(expected)
  })

  it.each<[string, string, string, string]>([
    [
      "a module the config names",
      `${FLAT}\nexport default flatRoutes()`,
      "app/routes/a.tsx",
      "high",
    ],
    [
      "a file route among ignored files the config computes",
      `${FLAT}\nexport default flatRoutes({ ignoredRouteFiles: ignored() })`,
      "app/routes/a.tsx",
      "medium",
    ],
    [
      "a module a part of the config the plugin cannot read may name",
      `${HELPERS}\nimport { admin } from "./admin-routes"\nexport default [...admin]`,
      "app/routes/a.tsx",
      "low",
    ],
  ])("is as sure of %s as what it read", async (_case, config, module, confidence) => {
    expect((await loaderUnder(config, module))?.confidence).toBe(confidence)
  })

  it("follows the first route config React Router finds, routes.js ahead of routes.ts", async () => {
    await workspace.writeSource(
      "app/routes.js",
      `${HELPERS}\nexport default [route("from-js", "routes/about.tsx")]`,
    )
    const read = await placed(
      `${HELPERS}\nexport default [route("from-ts", "routes/about.tsx")]`,
      "app/routes/about.tsx",
    )
    expect(read).toEqual([CONFIG, "route-path:/from-js"])
  })
})
