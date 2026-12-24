import { type FrameworkManifest, PLUGIN_SCHEMA_URL, type SymbolKind } from "@aburi/types"
import packageManifest from "../package.json" with { type: "json" }
import { HONO_DERIVED_BY_PREFIX, type HonoExtKind } from "./ext-kinds"

interface HonoExtKindEntry {
  id: HonoExtKind
  baseKind: SymbolKind
  description: string
}

const EXT_KIND_ENTRIES: HonoExtKindEntry[] = [
  {
    id: "framework:hono:app",
    baseKind: "const",
    description:
      "Hono app — a const bound to `new Hono()` (or `new OpenAPIHono()`, or a factory's `createApp()`) through a chain of Hono's methods that hands the app back, whatever that chain registers, or to another app's `basePath(path)`; served from the root where the module exports it by default or hands it to a server or adapter.",
  },
  {
    id: "framework:hono:route",
    baseKind: "call",
    description:
      "Route registration — a module-level `app.<method>(path?, ...handlers)` call where <method> is one of get/post/put/patch/delete/options/all, or `app.on(methods, paths, ...handlers)`; a const bound to such a chain on an app it does not make is one too.",
  },
  {
    id: "framework:hono:middleware",
    baseKind: "call",
    description:
      "Middleware registration — a module-level `app.use(path?, ...middleware)` call; `*` where it writes no path.",
  },
  {
    id: "framework:hono:mount",
    baseKind: "call",
    description:
      "Sub-app mount — a module-level `app.route(path, subApp)` call, serving the sub-app's routes under the path.",
  },
  {
    id: "framework:hono:error-handler",
    baseKind: "call",
    description: "Error handler — a module-level `app.onError(handler)` call.",
  },
  {
    id: "framework:hono:not-found-handler",
    baseKind: "call",
    description: "Not-found handler — a module-level `app.notFound(handler)` call.",
  },
  {
    id: "framework:hono:middleware-definition",
    baseKind: "const",
    description:
      "Middleware definition — a const bound to `createMiddleware(handler)` from `hono/factory`, to `defineMiddleware(handler)` from `hono/handler`, to a factory's `createMiddleware(handler)` or `defineMiddleware(handler)`, or annotated as Hono's `MiddlewareHandler`.",
  },
]

export const frameworkHonoManifest: FrameworkManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: "framework-hono",
  version: packageManifest.version,
  type: "framework",
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: EXT_KIND_ENTRIES,
    extKindPrefixes: [HONO_DERIVED_BY_PREFIX],
    derivedByPrefixes: [HONO_DERIVED_BY_PREFIX],
    frameworks: ["hono"],
  },
}
