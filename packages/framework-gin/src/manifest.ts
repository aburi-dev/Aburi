import { type FrameworkManifest, PLUGIN_SCHEMA_URL, type SymbolKind } from "@aburi/types"
import packageManifest from "../package.json" with { type: "json" }
import { GIN_PREFIX, type GinExtKind } from "./ext-kinds"

interface GinExtKindEntry {
  id: GinExtKind
  baseKind: SymbolKind
  description: string
}

const EXT_KIND_ENTRIES: GinExtKindEntry[] = [
  {
    id: "framework:gin:engine",
    baseKind: "variable",
    description:
      "Engine — a package variable that holds a `*gin.Engine`, as `gin.Default()` makes one.",
  },
  {
    id: "framework:gin:group",
    baseKind: "variable",
    description: "Group — a package variable that holds a `*gin.RouterGroup`.",
  },
  {
    id: "framework:gin:handler",
    baseKind: "function",
    description:
      "Handler — a function or method that takes a `*gin.Context` alone, or that gives a `gin.HandlerFunc`.",
  },
  {
    id: "framework:gin:middleware",
    baseKind: "function",
    description: "Middleware — such a function that hands the request on with `c.Next()`.",
  },
  {
    id: "framework:gin:registrar",
    baseKind: "function",
    description:
      "Registrar — a function or method that registers routes, groups or middleware on an engine or a group it is handed or holds.",
  },
  {
    id: "framework:gin:factory",
    baseKind: "function",
    description: "Factory — a function or method that makes an engine.",
  },
]

export const frameworkGinManifest: FrameworkManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: "framework-gin",
  version: packageManifest.version,
  type: "framework",
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: EXT_KIND_ENTRIES,
    extKindPrefixes: [GIN_PREFIX],
    derivedByPrefixes: [GIN_PREFIX],
    frameworks: ["gin"],
  },
}
