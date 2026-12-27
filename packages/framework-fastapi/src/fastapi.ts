import {
  aheadBy,
  answeringBy,
  argumentOf,
  argumentsOf,
  bracedSegment,
  type CallArguments,
  canonicalText,
  entriesOf,
  methodsOf,
  namedAhead,
  type PythonFile,
  type Registration,
  type RouterFramework,
  type RouterMaker,
  referredName,
  textPieces,
  writtenPath,
  writtenPrefix,
} from "@aburi/python-support"
import { type Ahead, joinAhead, NOTHING_AHEAD } from "@aburi/tree-sitter-support"
import { listedDependencies, parameterDependencies } from "./dependencies"
import { FASTAPI_PREFIX } from "./ext-kinds"

const APP: RouterMaker = { role: "app", root: true }
const ROUTER: RouterMaker = { role: "router", root: false }

const OPERATIONS: ReadonlySet<string> = new Set([
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
])

/** How FastAPI registers a route on an app or a router. */
export const FASTAPI: RouterFramework = {
  id: "fastapi",
  readsAlike: ["flask"],
  module: "fastapi",
  prefix: FASTAPI_PREFIX,
  makers: new Map([
    ["fastapi.FastAPI", APP],
    ["fastapi.applications.FastAPI", APP],
    ["fastapi.APIRouter", ROUTER],
    ["fastapi.routing.APIRouter", ROUTER],
  ]),
  prefixOf: (made, file) => writtenPrefix(argumentOf(made, "prefix"), file, bracedSegment),
  aheadOf: (made, file) =>
    joinAhead([listedMiddleware(made, file), listedDependencies(made, file)]),
  aheadOfRoute: parameterDependencies,
  registrationOf,
}

function registrationOf(
  method: string,
  args: CallArguments,
  file: PythonFile,
): Registration | null {
  if (OPERATIONS.has(method)) return routeOf(args, [method.toUpperCase()], "decorated", file)
  switch (method) {
    case "api_route":
    case "route":
      return routeOf(args, methodsOf(args, file), "decorated", file)
    case "add_api_route":
      return routeOf(
        args,
        methodsOf(args, file),
        answeringBy(argumentOf(args, "endpoint", 1), file),
        file,
      )
    case "add_route":
      return routeOf(
        args,
        methodsOf(args, file),
        answeringBy(argumentOf(args, "route", 1), file),
        file,
      )
    case "include_router":
      return {
        kind: "mount",
        path: writtenPrefix(argumentOf(args, "prefix"), file, bracedSegment) ?? "/",
        replacesPrefix: false,
        mounted: referredName(argumentOf(args, "router", 0)),
        ahead: listedDependencies(args, file),
      }
    case "mount": {
      const path = argumentOf(args, "path", 0)
      // An HTTP client's session mounts an adapter on a URL.
      if (path !== null && textPieces(path, file)[0]?.includes("://") === true) return null
      return {
        kind: "mount",
        path: writtenPrefix(path, file, bracedSegment) ?? "/",
        replacesPrefix: false,
        mounted: referredName(argumentOf(args, "app", 1)),
        ahead: NOTHING_AHEAD,
      }
    }
    case "add_middleware":
      return { kind: "ahead", path: "/", ahead: middlewareIn(args, file) }
    case "websocket":
    case "websocket_route":
      return { ...routeOf(args, null, "decorated", file), isSocket: true }
    case "add_api_websocket_route":
    case "add_websocket_route": {
      const endpoint = argumentOf(args, method === "add_websocket_route" ? "route" : "endpoint", 1)
      return { ...routeOf(args, null, answeringBy(endpoint, file), file), isSocket: true }
    }
    case "middleware":
      return { kind: "role", role: "middleware" }
    case "exception_handler":
      return { kind: "role", role: "exception-handler" }
    case "on_event":
      return { kind: "role", role: "event-handler" }
    default:
      return null
  }
}

function routeOf(
  args: CallArguments,
  methods: readonly string[] | null,
  answeredBy: Extract<Registration, { kind: "route" }>["answeredBy"],
  file: PythonFile,
): Extract<Registration, { kind: "route" }> {
  const path = argumentOf(args, "path", 0)
  return {
    kind: "route",
    methods,
    path: path === null ? null : writtenPath(path, file, bracedSegment),
    answeredBy,
    ahead: listedDependencies(args, file),
  }
}

/** The `Middleware(…)` entries an app is made with. */
function listedMiddleware(made: CallArguments, file: PythonFile): Ahead {
  const listed = argumentOf(made, "middleware")
  if (listed === null) return NOTHING_AHEAD
  const entries = entriesOf(listed, file)
  if (entries === null) return namedAhead(listed)
  return joinAhead(
    entries.map((entry) =>
      entry.type === "call" ? middlewareIn(argumentsOf(entry), file) : namedAhead(entry),
    ),
  )
}

/** A middleware class and what it is made with, spelled as the call that makes it. */
function middlewareIn({ positional, keywords }: CallArguments, file: PythonFile): Ahead {
  const [made = keywords.get("middleware_class"), ...options] = positional
  if (made === undefined) return NOTHING_AHEAD
  const handed = [
    ...options.map((option) => canonicalText(option)),
    ...[...keywords]
      .filter(([name]) => name !== "middleware_class")
      .map(([name, value]) => `${name}=${canonicalText(value)}`),
  ]
  const ahead = aheadBy([made], file, { ofClass: ["dispatch", "__call__"] })
  return handed.length === 0
    ? ahead
    : { ...ahead, names: ahead.names.map((name) => `${name}(${handed.join(", ")})`) }
}
