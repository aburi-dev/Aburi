import { type FrameworkManifest, PLUGIN_SCHEMA_URL, type SymbolKind } from "@aburi/types"
import packageManifest from "../package.json" with { type: "json" }
import { EXPRESS_DERIVED_BY_PREFIX, type ExpressExtKind } from "./ext-kinds"

interface ExpressExtKindEntry {
  id: ExpressExtKind
  baseKind: SymbolKind
  description: string
}

const EXT_KIND_ENTRIES: ExpressExtKindEntry[] = [
  {
    id: "framework:express:router",
    baseKind: "const",
    description:
      "Express Router instance produced by a top-level `Router()` or `express.Router()` call bound to a const.",
  },
  {
    id: "framework:express:route",
    baseKind: "call",
    description:
      "Route registration — a module-level `receiver.<method>(path, handler)` call where <method> is one of get/post/put/patch/delete/options/head/all.",
  },
  {
    id: "framework:express:middleware",
    baseKind: "call",
    description:
      "Non-error middleware — a module-level `receiver.use(...)` call handed an arity-3 handler (`req, res, next`), a name, or a middleware factory's call (`cors()`), optionally after a path literal.",
  },
  {
    id: "framework:express:error-middleware",
    baseKind: "call",
    description:
      "Error-handling middleware — a module-level `receiver.use(...)` call whose handler argument has arity 4 (`err, req, res, next`).",
  },
  {
    id: "framework:express:mount",
    baseKind: "call",
    description:
      "Sub-router mount point — a module-level `receiver.use(pathLiteral, x)` call where `x` is a name the module does not declare as a function, a Router factory's call, or a `require(…)`; `high` only for a Router the module binds or makes.",
  },
  {
    id: "framework:express:registrar",
    baseKind: "function",
    description:
      "Function that registers routes or middleware on an app or router it is handed or makes itself: a parameter typed `Express`, `Application`, `Router` or `IRouter`, a first parameter with no type (or `any` or `unknown`) it registers on as Express is, or an app or Router its own statements bind.",
  },
]

export const frameworkExpressManifest: FrameworkManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: "framework-express",
  version: packageManifest.version,
  type: "framework",
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: EXT_KIND_ENTRIES,
    extKindPrefixes: ["framework:express"],
    derivedByPrefixes: [EXPRESS_DERIVED_BY_PREFIX],
    frameworks: ["express"],
  },
}
