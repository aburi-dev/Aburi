import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { frameworkEntries, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { reactRouterFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("react-router-config")

const HELPERS = 'import { index, layout, prefix, route } from "@react-router/dev/routes"'
const FLAT = 'import { flatRoutes } from "@react-router/fs-routes"'

/** The plugin's entries past the role on `loader` of `module`, under the route config `config`. */
async function placed(config: string, module: string): Promise<string[] | null> {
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
  const loader = ir.symbols.find(({ source, name }) => source.file === module && name === "loader")
  if (loader === undefined || loader.extKind === null) return null
  return frameworkEntries(loader, "framework:react-router:").slice(1)
}

const CONFIG = "framework:react-router:route-config"
const FILE_ROUTES = "framework:react-router:file-routes"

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
      "a module a route config spreading routes it imports does not name",
      `${HELPERS}\nimport { admin } from "./admin-routes"\nexport default [...admin]`,
      "app/routes/contact.tsx",
      null,
    ],
    [
      "a helper of the same name another module exports",
      'import { route } from "./my-helpers"\nexport default [route("about", "routes/about.tsx")]',
      "app/routes/about.tsx",
      null,
    ],
  ])("reads %s", async (_case, config, module, expected) => {
    expect(await placed(config, module)).toEqual(expected)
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
