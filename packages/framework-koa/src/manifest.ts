import { type FrameworkManifest, PLUGIN_SCHEMA_URL, type SymbolKind } from "@aburi/types"
import packageManifest from "../package.json" with { type: "json" }
import { KOA_PREFIX, type KoaExtKind } from "./ext-kinds"

interface KoaExtKindEntry {
  id: KoaExtKind
  baseKind: SymbolKind
  description: string
}

const EXT_KIND_ENTRIES: KoaExtKindEntry[] = [
  {
    id: "framework:koa:app",
    baseKind: "const",
    description:
      "Koa app — a const bound to `new Koa()`, whatever the chain on it registers, or to a call that is handed one in place and hands it back.",
  },
  {
    id: "framework:koa:router",
    baseKind: "const",
    description:
      "Koa router — a const bound to a router of `@koa/router` or `koa-router`, whatever the chain on it registers, under the prefix it is made with or `prefix()` sets.",
  },
  {
    id: "framework:koa:route",
    baseKind: "call",
    description:
      "Route registration — a module-level `router.<method>(name?, path, ...handlers)` call where <method> is one of get/post/put/patch/delete/del/head/options/all, or `router.register(path, methods, middleware)`, or `router.redirect(source, destination)`; an `app.use(route.get(path, handler))` of `koa-route` is one too.",
  },
  {
    id: "framework:koa:middleware",
    baseKind: "call",
    description:
      "Middleware registration — a module-level `app.use(middleware)` or `router.use(path?, ...middleware)` call.",
  },
  {
    id: "framework:koa:mount",
    baseKind: "call",
    description:
      "Mount — a module-level `use` of a router's `routes()`, of an app through `koa-mount` or of routers through `koa-combine-routers`; a const bound to such a middleware is one too.",
  },
  {
    id: "framework:koa:registrar",
    baseKind: "function",
    description:
      "Registrar — a function that registers on the app or the router it is handed, or on one it makes.",
  },
  {
    id: "framework:koa:middleware-definition",
    baseKind: "const",
    description:
      "Middleware definition — a const or a function typed as Koa's middleware, by its own type or by those of the context and the `next` it takes, or a const bound to a `compose([...])` of middleware.",
  },
]

export const frameworkKoaManifest: FrameworkManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: "framework-koa",
  version: packageManifest.version,
  type: "framework",
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: EXT_KIND_ENTRIES,
    extKindPrefixes: [KOA_PREFIX],
    derivedByPrefixes: [KOA_PREFIX],
    frameworks: ["koa"],
  },
}
