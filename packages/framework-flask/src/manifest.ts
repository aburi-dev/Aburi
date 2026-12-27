import { type FrameworkManifest, PLUGIN_SCHEMA_URL, type SymbolKind } from "@aburi/types"
import packageManifest from "../package.json" with { type: "json" }
import { FLASK_PREFIX, type FlaskExtKind } from "./ext-kinds"

interface FlaskExtKindEntry {
  id: FlaskExtKind
  baseKind: SymbolKind
  description: string
}

const EXT_KIND_ENTRIES: FlaskExtKindEntry[] = [
  {
    id: "framework:flask:app",
    baseKind: "variable",
    description:
      "Application — a module variable bound to `Flask(…)`, or to the app a factory of the workspace gives.",
  },
  {
    id: "framework:flask:blueprint",
    baseKind: "variable",
    description: "Blueprint — a module variable bound to `Blueprint(…)`.",
  },
  {
    id: "framework:flask:route",
    baseKind: "function",
    description:
      "View function — a function under `@app.route(rule)`, or `@app.get(rule)` and the like.",
  },
  {
    id: "framework:flask:view",
    baseKind: "class",
    description: "Class view — a class that inherits from `flask.views`' `MethodView` or `View`.",
  },
  {
    id: "framework:flask:view-method",
    baseKind: "method",
    description:
      "View method — a method of a class view that answers requests: `get` and the like of a `MethodView`, `dispatch_request` of a `View`.",
  },
  {
    id: "framework:flask:middleware",
    baseKind: "function",
    description:
      "Request hook — a function under `@app.before_request` or `@bp.before_app_request`, run ahead of the view.",
  },
  {
    id: "framework:flask:after-request",
    baseKind: "function",
    description:
      "Response hook — a function under `@app.after_request`, `@app.teardown_request` or a blueprint's of either.",
  },
  {
    id: "framework:flask:error-handler",
    baseKind: "function",
    description: "Error handler — a function under `@app.errorhandler(error)`.",
  },
  {
    id: "framework:flask:registrar",
    baseKind: "function",
    description:
      "Registrar — a function, or a module's own statements, that registers views, blueprints or request hooks on an app or a blueprint it is handed or imports.",
  },
  {
    id: "framework:flask:factory",
    baseKind: "function",
    description: "Factory — a function that makes an app or a blueprint and registers on it.",
  },
]

export const frameworkFlaskManifest: FrameworkManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: "framework-flask",
  version: packageManifest.version,
  type: "framework",
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: EXT_KIND_ENTRIES,
    extKindPrefixes: [FLASK_PREFIX],
    derivedByPrefixes: [FLASK_PREFIX],
    frameworks: ["flask"],
  },
}
