import { type FrameworkManifest, PLUGIN_SCHEMA_URL, type SymbolKind } from "@aburi/types"
import packageManifest from "../package.json" with { type: "json" }
import { DJANGO_PREFIX, type DjangoExtKind } from "./ext-kinds"

interface DjangoExtKindEntry {
  id: DjangoExtKind
  baseKind: SymbolKind
  description: string
}

const EXT_KIND_ENTRIES: DjangoExtKindEntry[] = [
  {
    id: "framework:django:urlconf",
    baseKind: "variable",
    description:
      "URLconf — `urlpatterns`, or another list a module builds of `path(…)` and `re_path(…)`.",
  },
  {
    id: "framework:django:root-urlconf",
    baseKind: "variable",
    description:
      "Root URLconf — the `ROOT_URLCONF` setting, whose patterns are served from the root.",
  },
  {
    id: "framework:django:view",
    baseKind: "function",
    description:
      "View — a function under `@api_view` or `@require_http_methods`, one that is handed a `request` and returns a response, or a class that inherits from Django's `View` or REST framework's `APIView`, by itself or through a generic view.",
  },
  {
    id: "framework:django:view-method",
    baseKind: "method",
    description: "View method — `get`, `post` and the like of a class view.",
  },
  {
    id: "framework:django:viewset",
    baseKind: "class",
    description: "Viewset — a class that inherits from one of REST framework's viewsets.",
  },
  {
    id: "framework:django:viewset-method",
    baseKind: "method",
    description:
      "Viewset action — `list`, `create`, `retrieve`, `update`, `partial_update` or `destroy` of a viewset, or a method under `@action`.",
  },
  {
    id: "framework:django:router",
    baseKind: "variable",
    description:
      "Router — a variable bound to a router of REST framework's or one that inherits from it.",
  },
  {
    id: "framework:django:registrar",
    baseKind: "module",
    description: "Registrar — a module whose statements register viewsets on a router.",
  },
  {
    id: "framework:django:middleware",
    baseKind: "variable",
    description:
      "Middleware — the `MIDDLEWARE` setting, or the default guards of `REST_FRAMEWORK`: what runs ahead of every view.",
  },
]

export const frameworkDjangoManifest: FrameworkManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: "framework-django",
  version: packageManifest.version,
  type: "framework",
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: EXT_KIND_ENTRIES,
    extKindPrefixes: [DJANGO_PREFIX],
    derivedByPrefixes: [DJANGO_PREFIX],
    frameworks: ["django"],
  },
}
