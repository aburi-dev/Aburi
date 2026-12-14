import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { component, frameworkEntries, useScratchWorkspace } from "@aburi/test-support"
import type { Component, Symbol as IRSymbol } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { reactRouterFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("react-router-scan")

const PREFIX = "framework:react-router:"

interface Read {
  readonly extKind: string | null
  readonly derivedBy: readonly string[]
  readonly middleware: readonly string[]
  readonly calls: readonly string[]
}

function readOf(symbol: IRSymbol | undefined): Read | null {
  if (symbol === undefined) return null
  return {
    extKind: symbol.extKind,
    derivedBy: frameworkEntries(symbol, PREFIX),
    middleware: symbol.middleware ?? [],
    calls: symbol.calls.map(({ target, line }) => `${target}@${line}`),
  }
}

async function scanned(files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) await workspace.writeSource(path, content)
  const { ir } = await scanWith(workspace.root, {
    languages: [langTypescriptPlugin],
    frameworks: [reactRouterFrameworkPlugin],
  })
  return (file: string, name: string): Read | null =>
    readOf(ir.symbols.find((symbol) => symbol.source.file === file && symbol.name === name))
}

const role = (extKind: string, derivedBy: string[], more: Partial<Read> = {}): Read => ({
  extKind: `${PREFIX}${extKind}`,
  derivedBy: [`${PREFIX}${extKind}`, ...derivedBy],
  middleware: [],
  calls: [],
  ...more,
})

const REACT_ROUTER_APP = JSON.stringify({
  dependencies: { react: "^19.0.0", "react-router": "^7.9.0" },
  devDependencies: { "@react-router/dev": "^7.9.0" },
})

const ROUTE_CONFIG = [
  'import { type RouteConfig, index, layout, prefix, route } from "@react-router/dev/routes"',
  'import { flatRoutes } from "@react-router/fs-routes"',
  "",
  "export default [",
  '  index("routes/home.tsx"),',
  '  route("about", "./routes/about.tsx"),',
  '  layout("routes/auth/layout.tsx", [route("login", "routes/auth/login.tsx")]),',
  '  ...prefix("concerts", [',
  '    index("routes/concerts/home.tsx"),',
  '    route(":city", "routes/concerts/city.tsx", { id: "city" }),',
  "  ]),",
  '  ...(await flatRoutes({ rootDirectory: "docs" })),',
  "] satisfies RouteConfig",
].join("\n")

const CITY = [
  'import { logNavigation, requireUser, timing } from "~/middleware"',
  'import type { Route } from "./+types/city"',
  "",
  "export const middleware: Route.MiddlewareFunction[] = [requireUser, timing]",
  "export const clientMiddleware: Route.ClientMiddlewareFunction[] = [logNavigation]",
  "export async function loader({ params }: Route.LoaderArgs) { return params.city }",
  "export async function action({ request }: Route.ActionArgs) { return request.formData() }",
  "export async function clientLoader({ serverLoader }: Route.ClientLoaderArgs) { return serverLoader() }",
  "export const clientAction = async ({ serverAction }: Route.ClientActionArgs) => serverAction()",
  "export default function City() { return null }",
  "export function ErrorBoundary() { return null }",
  "export function HydrateFallback() { return null }",
  'export const meta: Route.MetaFunction = () => [{ title: "City" }]',
  "export const links: Route.LinksFunction = () => []",
  "export function headers() { return {} }",
  "export function shouldRevalidate() { return true }",
  "export function Layout() { return null }",
  "export function format(city: string) { return city }",
].join("\n")

describe("scan — a React Router app's route modules", () => {
  const APP = {
    "package.json": REACT_ROUTER_APP,
    "app/routes.ts": ROUTE_CONFIG,
    "app/root.tsx": [
      'import { Outlet } from "react-router"',
      "export function Layout({ children }: { children: unknown }) { return children }",
      "export default function App() { return <Outlet /> }",
      "export function ErrorBoundary() { return null }",
    ].join("\n"),
    "app/routes/home.tsx": "export default function Home() { return null }",
    "app/routes/about.tsx": "export async function loader() { return {} }",
    "app/routes/auth/layout.tsx": "export default function AuthLayout() { return null }",
    "app/routes/auth/login.tsx": "export async function action() { return null }",
    "app/routes/concerts/home.tsx": "export default function Concerts() { return null }",
    "app/routes/concerts/city.tsx": CITY,
    "app/docs/getting-started.$section.tsx": "export default function Section() { return null }",
    "app/routes/admin.tsx": [
      'import type { Route } from "./+types/admin"',
      "export async function loader(_: Route.LoaderArgs) { return null }",
    ].join("\n"),
    "app/routes/unlisted.tsx": "export async function loader() { return null }",
    "app/components/Button.tsx": "export default function Button() { return null }",
  }

  it("reads each export of a module the route config names by its role, with the route's path", async () => {
    const read = await scanned(APP)
    const city = ["framework:react-router:route-config", "route-path:/concerts/:city"]

    expect(read("app/routes/concerts/city.tsx", "loader")).toEqual(
      role("loader", city, {
        middleware: ["requireUser", "timing"],
        calls: ["requireUser@4", "timing@4"],
      }),
    )
    expect(read("app/routes/concerts/city.tsx", "action")).toEqual(
      role("action", city, {
        middleware: ["requireUser", "timing"],
        calls: ["requireUser@4", "timing@4", "request.formData@7"],
      }),
    )
    expect(read("app/routes/concerts/city.tsx", "clientLoader")).toEqual(
      role("client-loader", city, {
        middleware: ["logNavigation"],
        calls: ["logNavigation@5", "serverLoader@8"],
      }),
    )
    expect(read("app/routes/concerts/city.tsx", "clientAction")).toEqual(
      role("client-action", city, {
        middleware: ["logNavigation"],
        calls: ["logNavigation@5", "serverAction@9"],
      }),
    )
    expect(
      Object.fromEntries(
        [
          "middleware",
          "clientMiddleware",
          "City",
          "ErrorBoundary",
          "HydrateFallback",
          "meta",
          "links",
          "headers",
          "shouldRevalidate",
          "Layout",
          "format",
        ].map((name) => [name, read("app/routes/concerts/city.tsx", name)?.extKind]),
      ),
    ).toEqual({
      middleware: `${PREFIX}middleware`,
      clientMiddleware: `${PREFIX}client-middleware`,
      City: `${PREFIX}component`,
      ErrorBoundary: `${PREFIX}error-boundary`,
      HydrateFallback: `${PREFIX}hydrate-fallback`,
      meta: `${PREFIX}meta`,
      links: `${PREFIX}links`,
      headers: `${PREFIX}headers`,
      shouldRevalidate: `${PREFIX}should-revalidate`,
      Layout: null,
      format: null,
    })
  })

  it.each<[string, string, string, string[]]>([
    ["the root module", "app/root.tsx", "App", ["framework:react-router:root", "route-path:/"]],
    [
      "an index route",
      "app/routes/home.tsx",
      "Home",
      ["framework:react-router:route-config", "route-path:/", "index-route"],
    ],
    [
      "a route whose file is written with ./",
      "app/routes/about.tsx",
      "loader",
      ["framework:react-router:route-config", "route-path:/about"],
    ],
    [
      "a layout route, which adds no segment",
      "app/routes/auth/layout.tsx",
      "AuthLayout",
      ["framework:react-router:route-config", "route-path:/", "pathless-route"],
    ],
    [
      "a route nested in a layout",
      "app/routes/auth/login.tsx",
      "action",
      ["framework:react-router:route-config", "route-path:/login"],
    ],
    [
      "an index route under a prefix",
      "app/routes/concerts/home.tsx",
      "Concerts",
      ["framework:react-router:route-config", "route-path:/concerts", "index-route"],
    ],
    [
      "a file route of the directory flatRoutes reads",
      "app/docs/getting-started.$section.tsx",
      "Section",
      ["framework:react-router:file-routes", "route-path:/getting-started/:section"],
    ],
    [
      "a module the config does not name that imports its generated route types",
      "app/routes/admin.tsx",
      "loader",
      ["framework:react-router:route-types"],
    ],
  ])("places %s", async (_case, file, name, evidence) => {
    const read = await scanned(APP)
    expect(read(file, name)?.derivedBy.slice(1)).toEqual(evidence)
  })

  it.each([
    ["the root module's Layout", "app/root.tsx", "Layout", `${PREFIX}layout`],
    ["the root module's ErrorBoundary", "app/root.tsx", "ErrorBoundary", `${PREFIX}error-boundary`],
    [
      "a module no config names and no file convention makes a route",
      "app/routes/unlisted.tsx",
      "loader",
      null,
    ],
    ["a component outside the routes", "app/components/Button.tsx", "Button", null],
  ])("reads %s", async (_case, file, name, extKind) => {
    const read = await scanned(APP)
    expect(read(file, name)?.extKind).toBe(extKind)
  })
})

describe("scan — the middleware a route module's data functions run behind", () => {
  const TYPES = 'import type { Route } from "./+types/guarded"'

  it.each<[string, string[], string, string[], string[]]>([
    [
      "an array a binding of the module holds",
      ["const guards = [requireUser]", "export const middleware = guards"],
      "loader",
      ["requireUser"],
      ["requireUser@2"],
    ],
    [
      "an array an export clause exports",
      ["const middleware = [requireUser]", "export { middleware }"],
      "loader",
      ["requireUser"],
      ["requireUser@2"],
    ],
    [
      "the export before React Router 7.9",
      ["export const unstable_middleware = [requireUser]"],
      "loader",
      ["requireUser"],
      ["requireUser@2"],
    ],
    [
      "the client export before React Router 7.9",
      ["export const unstable_clientMiddleware = [logNavigation]"],
      "clientLoader",
      ["logNavigation"],
      ["logNavigation@2"],
    ],
    [
      "an array another module holds",
      ['import { guards } from "~/guards"', "export const middleware = guards"],
      "loader",
      ["...guards"],
      ["guards@3"],
    ],
    [
      "an inline function, whose body the export holds",
      ["export const middleware = [requireUser, async (_args, next) => next()]"],
      "loader",
      ["requireUser"],
      ["requireUser@2", "middleware@2"],
    ],
  ])("names %s", async (_case, lines, name, middleware, calls) => {
    const read = await scanned({
      "package.json": REACT_ROUTER_APP,
      "app/root.tsx": "export default function App() { return null }",
      "app/routes/guarded.tsx": [
        TYPES,
        ...lines,
        "export async function loader() { return null }",
        "export async function clientLoader() { return null }",
      ].join("\n"),
    })
    const taken = read("app/routes/guarded.tsx", name)
    expect([taken?.middleware, taken?.calls]).toEqual([middleware, calls])
  })
})

describe("scan — where a React Router app's routes are read from", () => {
  const ROUTE =
    'import type { Route } from "./+types/me"\nexport async function loader() { return null }'
  const web = (root: string) =>
    component({ id: "web", name: "web", roots: [root], frameworks: ["react-router"] })

  it.each<[string, Record<string, string>, readonly Component[], boolean]>([
    [
      "an app whose only package.json is above its Component's root",
      { "package.json": REACT_ROUTER_APP, "apps/web/app/routes/me.tsx": ROUTE },
      [web("apps/web")],
      true,
    ],
    [
      "an app with a package.json of its own",
      {
        "package.json": JSON.stringify({ name: "workspace" }),
        "apps/web/package.json": REACT_ROUTER_APP,
        "apps/web/app/routes/me.tsx": ROUTE,
      },
      [web("apps")],
      true,
    ],
    [
      "an app under a Component rooted inside its app directory",
      { "package.json": REACT_ROUTER_APP, "app/routes/me.tsx": ROUTE },
      [web("app/routes")],
      true,
    ],
    [
      "a directory named app above the Component's app directory",
      { "package.json": REACT_ROUTER_APP, "apps/web/app/routes/me.tsx": ROUTE },
      [web("apps/web/app/routes")],
      false,
    ],
  ])("reads %s: %s", async (_case, files, components, routed) => {
    for (const [path, content] of Object.entries(files)) await workspace.writeSource(path, content)
    const { ir } = await scanWith(
      workspace.root,
      { languages: [langTypescriptPlugin], frameworks: [reactRouterFrameworkPlugin] },
      {},
      { components },
    )
    const loader = ir.symbols.find((symbol) => symbol.name === "loader")
    expect(loader?.extKind ?? null).toBe(routed ? `${PREFIX}loader` : null)
  })
})

describe("scan — a Remix app's file routes", () => {
  const REMIX_APP = {
    "package.json": JSON.stringify({
      dependencies: { "@remix-run/react": "^2.0.0", react: "^18.0.0" },
      devDependencies: { "@remix-run/dev": "^2.0.0" },
    }),
    "app/root.tsx": "export default function App() { return null }",
    "app/routes/_index.tsx": "export default function Index() { return null }",
    "app/routes/concerts.$city.tsx": "export async function loader() { return null }",
    "app/routes/_auth.tsx": "export default function Auth() { return null }",
    "app/routes/app/route.tsx": "export async function action() { return null }",
    "app/routes/app/helpers.ts": "export async function loader() { return null }",
  }

  it.each<[string, string, string, string[]]>([
    ["app/routes/_index.tsx", "Index", "component", ["route-path:/", "index-route"]],
    ["app/routes/concerts.$city.tsx", "loader", "loader", ["route-path:/concerts/:city"]],
    ["app/routes/_auth.tsx", "Auth", "component", ["route-path:/", "pathless-route"]],
    ["app/routes/app/route.tsx", "action", "action", ["route-path:/app"]],
  ])(
    "reads %s by the file conventions where the app writes no route config",
    async (file, name, taken, path) => {
      const read = await scanned(REMIX_APP)
      expect(read(file, name)?.derivedBy).toEqual([
        `${PREFIX}${taken}`,
        "framework:react-router:file-routes",
        ...path,
      ])
    },
  )

  it("leaves a module in a folder route's folder that is not its route module alone", async () => {
    const read = await scanned(REMIX_APP)
    expect(read("app/routes/app/helpers.ts", "loader")?.extKind).toBeNull()
  })
})

describe("scan — the evidence a module is a React Router app's", () => {
  it.each<[string, Record<string, string>, boolean]>([
    ["a module importing nothing of React Router", {}, false],
    [
      "a module importing react-router",
      {
        "app/routes/home.tsx":
          'import { data } from "react-router"\nexport async function loader() { return data(null) }',
      },
      true,
    ],
    [
      "a module importing its generated route types",
      {
        "app/routes/home.tsx":
          'import type { Route } from "./+types/home"\nexport async function loader(_: Route.LoaderArgs) { return null }',
      },
      true,
    ],
  ])(
    "classifies the route modules of %s, under a package that records no framework: %s",
    async (_case, files, classified) => {
      const read = await scanned({
        "package.json": JSON.stringify({ name: "app" }),
        "app/routes/home.tsx": "export async function loader() { return null }",
        ...files,
      })
      expect(read("app/routes/home.tsx", "loader")?.extKind ?? null).toBe(
        classified ? `${PREFIX}loader` : null,
      )
    },
  )
})

describe("scan — a React Router app's modules no route config names", () => {
  const read = async (files: Record<string, string>, file: string, name: string) => {
    for (const [path, content] of Object.entries({
      "package.json": REACT_ROUTER_APP,
      "app/root.tsx": "export default function App() { return null }",
      ...files,
    })) {
      await workspace.writeSource(path, content)
    }
    const { ir } = await scanWith(workspace.root, {
      languages: [langTypescriptPlugin],
      frameworks: [reactRouterFrameworkPlugin],
    })
    const symbol = ir.symbols.find((each) => each.source.file === file && each.name === name)
    return symbol?.extKind === null || symbol === undefined
      ? null
      : [...frameworkEntries(symbol, PREFIX), symbol.confidence]
  }
  const LOADER = "export async function loader() { return null }"

  it.each<[string, Record<string, string>, string, string, string[] | null]>([
    [
      "a module of app/routes exporting a data function, in an app with no route config",
      { "app/routes/concerts.$city.tsx": LOADER },
      "app/routes/concerts.$city.tsx",
      "loader",
      [`${PREFIX}loader`, `${PREFIX}route-exports`, "low"],
    ],
    [
      "a module of app/routes exporting a component alone, in an app with no route config",
      { "app/routes/about.tsx": "export default function About() { return null }" },
      "app/routes/about.tsx",
      "About",
      null,
    ],
    [
      "a module importing another module's route types",
      {
        "app/routes.ts":
          'import { route } from "@react-router/dev/routes"\nexport default [route("about", "routes/about.tsx")]',
        "app/routes/about.helpers.ts": `import type { Route } from "./+types/about"\n${LOADER}`,
      },
      "app/routes/about.helpers.ts",
      "loader",
      null,
    ],
  ])("reads %s", async (_case, files, file, name, expected) => {
    expect(await read(files, file, name)).toEqual(expected)
  })
})
