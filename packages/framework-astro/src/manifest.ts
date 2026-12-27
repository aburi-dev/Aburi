import { type FrameworkManifest, PLUGIN_SCHEMA_URL, type SymbolKind } from "@aburi/types"
import packageManifest from "../package.json" with { type: "json" }
import { ASTRO_ROLES, type AstroRole } from "./roles"

export const ASTRO_PREFIX = "framework:astro"

export type AstroExtKind = `${typeof ASTRO_PREFIX}:${AstroRole}`

interface Described {
  readonly baseKind: SymbolKind
  readonly description: string
}

// Keyed by role, so a role added to AstroRole without a description fails to compile.
const DESCRIBED: Readonly<Record<AstroRole, Described>> = {
  endpoint: {
    baseKind: "function",
    description:
      "What a .js or .ts module under src/pages exports under a request method's name (GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS, QUERY), or as ALL for the methods it does not name: the endpoint's handler.",
  },
  "static-paths": {
    baseKind: "function",
    description:
      "The getStaticPaths export of an endpoint: the parameters a dynamic route is built for ahead of time.",
  },
  "page-option": {
    baseKind: "const",
    description:
      "The prerender export of an endpoint: whether it is built ahead of time or answers each request.",
  },
  middleware: {
    baseKind: "function",
    description:
      "The onRequest export of src/middleware.{js,ts} or src/middleware/index.{js,ts}: what runs ahead of every page, endpoint and action of the site.",
  },
  "middleware-definition": {
    baseKind: "const",
    description:
      "A middleware another module of the site makes, with `defineMiddleware(…)` or `sequence(…)`, or typed `MiddlewareHandler`, for `onRequest` to run.",
  },
  actions: {
    baseKind: "const",
    description:
      "The server export of src/actions.{js,ts} or src/actions/index.{js,ts}: the object of the site's actions, each served under /_actions. An object another module keeps actions in is one too.",
  },
  action: {
    baseKind: "const",
    description:
      "A const bound to `defineAction(…)`, or to a call that is handed one: an action the browser calls on the server.",
  },
}

export const frameworkAstroManifest: FrameworkManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: "framework-astro",
  version: packageManifest.version,
  type: "framework",
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: ASTRO_ROLES.map((role) => ({ id: `${ASTRO_PREFIX}:${role}`, ...DESCRIBED[role] })),
    extKindPrefixes: [ASTRO_PREFIX],
    derivedByPrefixes: [ASTRO_PREFIX],
    frameworks: ["astro"],
  },
}
