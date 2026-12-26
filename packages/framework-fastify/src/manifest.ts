import { type FrameworkManifest, PLUGIN_SCHEMA_URL, type SymbolKind } from "@aburi/types"
import packageManifest from "../package.json" with { type: "json" }
import { FASTIFY_DERIVED_BY_PREFIX, type FastifyExtKind } from "./ext-kinds"

interface FastifyExtKindEntry {
  id: FastifyExtKind
  baseKind: SymbolKind
  description: string
}

const EXT_KIND_ENTRIES: FastifyExtKindEntry[] = [
  {
    id: "framework:fastify:instance",
    baseKind: "const",
    description:
      'Fastify instance — a module-level const bound to a call of the `fastify` package\'s factory (`Fastify()`, `require("fastify")()`), past a `withTypeProvider()`.',
  },
  {
    id: "framework:fastify:route",
    baseKind: "call",
    description:
      "Route — a module-level `<instance>.<method>(path, [options,] handler)` (get/head/post/put/delete/options/patch/all) or `<instance>.route({ method, url, handler })`; its middleware names the onRequest, preParsing, preValidation and preHandler hooks its context and its options add.",
  },
  {
    id: "framework:fastify:hook",
    baseKind: "call",
    description: "Hook — a module-level `<instance>.addHook(name, handler)`.",
  },
  {
    id: "framework:fastify:register",
    baseKind: "call",
    description:
      "Plugin registration — a module-level `<instance>.register(plugin, [options])` handed a plugin written elsewhere; its middleware names the plugin under its prefix.",
  },
  {
    id: "framework:fastify:plugin",
    baseKind: "function",
    description:
      "Plugin — a function Fastify runs with an instance: written in place in a module-level `register`, wrapped by `fastify-plugin`, typed as `FastifyPluginAsync` / `FastifyPluginCallback` or with a `FastifyInstance` parameter, or registering on its first parameter; its middleware names each plugin it registers, under its prefix, and each route it serves, under its method and path.",
  },
  {
    id: "framework:fastify:factory",
    baseKind: "function",
    description:
      "Factory — a function that makes an instance itself and registers on it, as a `build()` a server and its tests share does; its middleware names each plugin it registers and each route it serves.",
  },
  {
    id: "framework:fastify:error-handler",
    baseKind: "call",
    description: "Error handler — a module-level `<instance>.setErrorHandler(handler)`.",
  },
  {
    id: "framework:fastify:not-found-handler",
    baseKind: "call",
    description:
      "Handler for unmatched requests — a module-level `<instance>.setNotFoundHandler([options,] handler)`.",
  },
]

export const frameworkFastifyManifest: FrameworkManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: "framework-fastify",
  version: packageManifest.version,
  type: "framework",
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: EXT_KIND_ENTRIES,
    extKindPrefixes: ["framework:fastify"],
    derivedByPrefixes: [FASTIFY_DERIVED_BY_PREFIX],
    frameworks: ["fastify"],
  },
}
