import {
  aheadBy,
  angledSegment,
  answeringBy,
  argumentOf,
  type CallArguments,
  methodsOf,
  type PythonFile,
  type Registration,
  type RouterFramework,
  type RouterMaker,
  referredName,
  writtenPath,
  writtenPrefix,
} from "@aburi/python-support"
import { NOTHING_AHEAD } from "@aburi/tree-sitter-support"
import { FLASK_PREFIX } from "./ext-kinds"
import { DISPATCH, dispatchesItself } from "./views"

const APP: RouterMaker = { role: "app", root: true }
const BLUEPRINT: RouterMaker = { role: "blueprint", root: false }

const METHOD_DECORATORS: ReadonlySet<string> = new Set(["get", "post", "put", "patch", "delete"])

/** How Flask registers a route on an app or a blueprint. */
export const FLASK_ROUTERS: RouterFramework = {
  id: "flask",
  readsAlike: ["fastapi"],
  module: "flask",
  prefix: FLASK_PREFIX,
  makers: new Map([
    ["flask.Flask", APP],
    ["flask.app.Flask", APP],
    ["flask.Blueprint", BLUEPRINT],
    ["flask.blueprints.Blueprint", BLUEPRINT],
  ]),
  prefixOf: (made, file) => writtenPrefix(argumentOf(made, "url_prefix"), file, angledSegment),
  aheadOf: () => NOTHING_AHEAD,
  aheadOfRoute: () => NOTHING_AHEAD,
  methodAnswering: (method, lineage) =>
    lineage !== null && dispatchesItself(lineage) && !lineage.methodNames.has(method.toLowerCase())
      ? DISPATCH
      : null,
  registrationOf,
}

function registrationOf(
  method: string,
  args: CallArguments,
  file: PythonFile,
): Registration | null {
  if (METHOD_DECORATORS.has(method)) {
    return routeOf(args, [method.toUpperCase()], "decorated", file)
  }
  switch (method) {
    case "route":
      return routeOf(args, methodsOf(args, file), "decorated", file)
    case "add_url_rule": {
      const view = argumentOf(args, "view_func", 2)
      return routeOf(args, methodsOf(args, file), answeringBy(view, file), file)
    }
    case "register_blueprint": {
      const prefix = argumentOf(args, "url_prefix")
      return {
        kind: "mount",
        path: writtenPrefix(prefix, file, angledSegment) ?? "/",
        replacesPrefix: prefix !== null,
        mounted: referredName(argumentOf(args, "blueprint", 0)),
        ahead: NOTHING_AHEAD,
      }
    }
    case "before_request":
    case "before_app_request": {
      const [ahead] = args.positional
      return ahead === undefined
        ? { kind: "role", role: "middleware" }
        : { kind: "ahead", path: "/", ahead: aheadBy([ahead], file) }
    }
    case "after_request":
    case "after_app_request":
    case "teardown_request":
    case "teardown_app_request":
      return { kind: "role", role: "after-request" }
    case "errorhandler":
    case "app_errorhandler":
      return { kind: "role", role: "error-handler" }
    default:
      return null
  }
}

function routeOf(
  args: CallArguments,
  methods: readonly string[] | null,
  answeredBy: Extract<Registration, { kind: "route" }>["answeredBy"],
  file: PythonFile,
): Registration {
  const rule = argumentOf(args, "rule", 0)
  return {
    kind: "route",
    methods,
    path: rule === null ? null : writtenPath(rule, file, angledSegment),
    answeredBy,
    ahead: NOTHING_AHEAD,
  }
}
