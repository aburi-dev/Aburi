import { type FrameworkManifest, PLUGIN_SCHEMA_URL } from "@aburi/types"
import packageManifest from "../package.json" with { type: "json" }
import type { RouteExportRole } from "./roles"

export const REACT_ROUTER_DERIVED_BY_PREFIX = "framework:react-router"

export type ReactRouterExtKind =
  `${typeof REACT_ROUTER_DERIVED_BY_PREFIX}:${RouteExportRole | "routes"}`

const ROUTE_MODULE =
  "a route module (the app directory's root module, a module the route config in app/routes.ts names, a file route of the directory flatRoutes() reads (app/routes in a Remix app with no route config), a module that imports the types React Router generates for it, or, where the route config holds what the plugin cannot read, a module exporting a data function or middleware)"

const EXT_KINDS: readonly [RouteExportRole, string][] = [
  [
    "loader",
    `The loader export of ${ROUTE_MODULE}: the server function that answers the route's data requests.`,
  ],
  [
    "action",
    `The action export of ${ROUTE_MODULE}: the server function that answers the route's form submissions and other mutations.`,
  ],
  [
    "client-loader",
    `The clientLoader export of ${ROUTE_MODULE}: the browser's data function for the route.`,
  ],
  [
    "client-action",
    `The clientAction export of ${ROUTE_MODULE}: the browser's mutation function for the route.`,
  ],
  [
    "middleware",
    `The middleware export of ${ROUTE_MODULE} (unstable_middleware before React Router 7.9): what runs on the server ahead of the route's loader and action.`,
  ],
  [
    "client-middleware",
    `The clientMiddleware export of ${ROUTE_MODULE} (unstable_clientMiddleware before React Router 7.9): what runs in the browser ahead of the route's clientLoader and clientAction.`,
  ],
  ["component", `The default export of ${ROUTE_MODULE}: the component the route renders.`],
  [
    "layout",
    "The Layout export of the root route module: the document shell every route renders inside.",
  ],
  [
    "error-boundary",
    `The ErrorBoundary export of ${ROUTE_MODULE}: what renders where the route throws.`,
  ],
  [
    "hydrate-fallback",
    `The HydrateFallback export of ${ROUTE_MODULE}: what renders while the route's clientLoader runs on the first load.`,
  ],
  ["meta", `The meta export of ${ROUTE_MODULE}: the route's meta tags.`],
  ["links", `The links export of ${ROUTE_MODULE}: the route's link tags.`],
  [
    "headers",
    `The headers export of ${ROUTE_MODULE}: the HTTP headers of the route's server render.`,
  ],
  [
    "should-revalidate",
    `The shouldRevalidate export of ${ROUTE_MODULE}: whether the route's loaders run again after a navigation or a submission.`,
  ],
]

export const frameworkReactRouterManifest: FrameworkManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: "framework-react-router",
  version: packageManifest.version,
  type: "framework",
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: [
      ...EXT_KINDS.map(([role, description]) => ({
        id: `${REACT_ROUTER_DERIVED_BY_PREFIX}:${role}`,
        baseKind:
          role === "middleware" || role === "client-middleware"
            ? ("const" as const)
            : ("function" as const),
        description,
      })),
      {
        id: `${REACT_ROUTER_DERIVED_BY_PREFIX}:routes`,
        baseKind: "const",
        description:
          "The default export of the route config, app/routes.ts: the routes the app has beside those of its file names.",
      },
    ],
    extKindPrefixes: [REACT_ROUTER_DERIVED_BY_PREFIX],
    derivedByPrefixes: [REACT_ROUTER_DERIVED_BY_PREFIX],
    // The identifiers `@aburi/core`'s Component autodetect uses for `@react-router/dev` and `@remix-run/dev`.
    frameworks: ["react-router", "remix"],
  },
}
