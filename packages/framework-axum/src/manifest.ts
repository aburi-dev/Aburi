import { type FrameworkManifest, PLUGIN_SCHEMA_URL, type SymbolKind } from "@aburi/types"
import packageManifest from "../package.json" with { type: "json" }
import { AXUM_PREFIX, type AxumExtKind } from "./ext-kinds"

interface AxumExtKindEntry {
  id: AxumExtKind
  baseKind: SymbolKind
  description: string
}

const EXT_KIND_ENTRIES: AxumExtKindEntry[] = [
  {
    id: "framework:axum:handler",
    baseKind: "function",
    description:
      "Handler — an async function that takes axum's extractors, gives one of its responses, or is registered on a route of its own file.",
  },
  {
    id: "framework:axum:middleware",
    baseKind: "function",
    description: "Middleware — an async function that is handed axum's `Next`, for `from_fn`.",
  },
  {
    id: "framework:axum:extractor",
    baseKind: "method",
    description:
      "Extractor — the `from_request_parts` or `from_request` a type a handler takes is read from a request by.",
  },
  {
    id: "framework:axum:registrar",
    baseKind: "function",
    description:
      "Registrar — a function or method that builds a `Router` or a `MethodRouter`, or adds routes or layers to one it is handed or holds.",
  },
]

export const frameworkAxumManifest: FrameworkManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: "framework-axum",
  version: packageManifest.version,
  type: "framework",
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: EXT_KIND_ENTRIES,
    extKindPrefixes: [AXUM_PREFIX],
    derivedByPrefixes: [AXUM_PREFIX],
    frameworks: ["axum"],
  },
}
