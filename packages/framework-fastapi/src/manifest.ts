import { type FrameworkManifest, PLUGIN_SCHEMA_URL, type SymbolKind } from "@aburi/types"
import packageManifest from "../package.json" with { type: "json" }
import { FASTAPI_PREFIX, type FastapiExtKind } from "./ext-kinds"

interface FastapiExtKindEntry {
  id: FastapiExtKind
  baseKind: SymbolKind
  description: string
}

const EXT_KIND_ENTRIES: FastapiExtKindEntry[] = [
  {
    id: "framework:fastapi:app",
    baseKind: "variable",
    description:
      "Application — a module variable bound to `FastAPI(…)`, or to the app a factory of the workspace gives.",
  },
  {
    id: "framework:fastapi:router",
    baseKind: "variable",
    description: "Router — a module variable bound to `APIRouter(…)`.",
  },
  {
    id: "framework:fastapi:route",
    baseKind: "function",
    description:
      "Path operation — a function under `@app.get(path)` or another method's decorator, or `@app.api_route(path, methods=[…])`.",
  },
  {
    id: "framework:fastapi:websocket",
    baseKind: "function",
    description: "WebSocket endpoint — a function under `@app.websocket(path)`.",
  },
  {
    id: "framework:fastapi:middleware",
    baseKind: "function",
    description: 'Middleware — a function under `@app.middleware("http")`.',
  },
  {
    id: "framework:fastapi:exception-handler",
    baseKind: "function",
    description: "Exception handler — a function under `@app.exception_handler(error)`.",
  },
  {
    id: "framework:fastapi:event-handler",
    baseKind: "function",
    description: "Lifecycle handler — a function under `@app.on_event(event)`.",
  },
  {
    id: "framework:fastapi:registrar",
    baseKind: "function",
    description:
      "Registrar — a function, or a module's own statements, that registers routes, routers or middleware on an app or a router it is handed or imports.",
  },
  {
    id: "framework:fastapi:factory",
    baseKind: "function",
    description: "Factory — a function that makes an app or a router and registers on it.",
  },
]

export const frameworkFastapiManifest: FrameworkManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: "framework-fastapi",
  version: packageManifest.version,
  type: "framework",
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: EXT_KIND_ENTRIES,
    extKindPrefixes: [FASTAPI_PREFIX],
    derivedByPrefixes: [FASTAPI_PREFIX],
    frameworks: ["fastapi"],
  },
}
