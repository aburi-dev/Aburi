export type RouteExportRole =
  | "loader"
  | "action"
  | "client-loader"
  | "client-action"
  | "middleware"
  | "client-middleware"
  | "component"
  | "layout"
  | "error-boundary"
  | "hydrate-fallback"
  | "meta"
  | "links"
  | "headers"
  | "should-revalidate"

/**
 * What the framework does with each export of a route module, in the order a Symbol exported under
 * several names takes its extKind from. The `unstable_` names are the middleware exports before
 * React Router 7.9 made them stable.
 */
export const ROUTE_EXPORTS: ReadonlyMap<string, RouteExportRole> = new Map([
  ["loader", "loader"],
  ["action", "action"],
  ["clientLoader", "client-loader"],
  ["clientAction", "client-action"],
  ["middleware", "middleware"],
  ["unstable_middleware", "middleware"],
  ["clientMiddleware", "client-middleware"],
  ["unstable_clientMiddleware", "client-middleware"],
  ["default", "component"],
  ["Layout", "layout"],
  ["ErrorBoundary", "error-boundary"],
  ["HydrateFallback", "hydrate-fallback"],
  ["meta", "meta"],
  ["links", "links"],
  ["headers", "headers"],
  ["shouldRevalidate", "should-revalidate"],
])

/** The roles React renders, which a module exports as components. */
export const COMPONENT_ROLES: ReadonlySet<RouteExportRole> = new Set<RouteExportRole>([
  "component",
  "layout",
  "error-boundary",
  "hydrate-fallback",
])

/** The roles that are arrays of functions rather than functions. */
export const MIDDLEWARE_ROLES: ReadonlySet<RouteExportRole> = new Set<RouteExportRole>([
  "middleware",
  "client-middleware",
])

/** Which middleware export runs ahead of each data function. */
export const MIDDLEWARE_OF: ReadonlyMap<RouteExportRole, "server" | "client"> = new Map([
  ["loader", "server"],
  ["action", "server"],
  ["client-loader", "client"],
  ["client-action", "client"],
])

/** The exports React Router reads off route modules alone: the data functions and the middleware. */
export const DATA_EXPORTS: ReadonlySet<string> = new Set(
  [...ROUTE_EXPORTS].flatMap(([name, role]) =>
    MIDDLEWARE_OF.has(role) || MIDDLEWARE_ROLES.has(role) ? [name] : [],
  ),
)
