import { type FrameworkManifest, PLUGIN_SCHEMA_URL } from "@aburi/types"
import packageManifest from "../package.json" with { type: "json" }
import { SVELTEKIT_ROLES, type SvelteKitRole, VALUE_ROLES } from "./roles"

export const SVELTEKIT_DERIVED_BY_PREFIX = "framework:sveltekit"

export type SvelteKitExtKind = `${typeof SVELTEKIT_DERIVED_BY_PREFIX}:${SvelteKitRole}`

// Keyed by role, so a role added to SvelteKitRole without a description fails to compile.
const DESCRIPTIONS: Readonly<Record<SvelteKitRole, string>> = {
  endpoint:
    "What a +server.{js,ts} module under src/routes exports under a request method's name (GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD, QUERY), or as fallback for the methods it does not name: the server route's handler.",
  "page-load":
    "The load export of +page.{js,ts}: the page's universal data function, run on the server and in the browser.",
  "layout-load":
    "The load export of +layout.{js,ts}: the layout's universal data function, run on the server and in the browser.",
  "page-server-load": "The load export of +page.server.{js,ts}: the page's server data function.",
  "layout-server-load":
    "The load export of +layout.server.{js,ts}: the layout's server data function.",
  actions:
    "The actions export of +page.server.{js,ts}: the object of the page's form actions, each a member SvelteKit calls when a form posts to it.",
  action:
    "A function the actions object of +page.server.{js,ts} holds as a member: the form action SvelteKit calls when a form posts to it.",
  entries:
    "The entries export of +page.{js,ts}, +page.server.{js,ts} or +server.{js,ts}: the parameters of a dynamic route's pages to prerender.",
  "page-option":
    "A page option a route module exports: prerender, ssr, csr, trailingSlash or config (prerender, trailingSlash and config of a +server module).",
  handle:
    "The handle export of the server hooks (src/hooks.server.{js,ts}): what runs ahead of every request.",
  "handle-fetch":
    "The handleFetch export of the server hooks: what a load function's server-side fetch goes through.",
  "handle-error":
    "The handleError export of the server or client hooks (and handleValidationError of SvelteKit 2's server hooks): what an error passes through on its way to the error page, an unexpected one in SvelteKit 2 and every one in SvelteKit 3, those error() throws and a URL no route serves included.",
  init: "The init export of the server or client hooks: what runs once as the server or the app starts.",
  reroute:
    "The reroute export of the universal hooks (src/hooks.{js,ts}): which route a URL is served by.",
  transport:
    "The transport export of the universal hooks: how custom types cross between server and browser.",
}

export const frameworkSvelteKitManifest: FrameworkManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: "framework-sveltekit",
  version: packageManifest.version,
  type: "framework",
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: SVELTEKIT_ROLES.map((role) => ({
      id: `${SVELTEKIT_DERIVED_BY_PREFIX}:${role}`,
      baseKind: VALUE_ROLES.has(role) ? "const" : role === "action" ? "method" : "function",
      description: DESCRIPTIONS[role],
    })),
    extKindPrefixes: [SVELTEKIT_DERIVED_BY_PREFIX],
    derivedByPrefixes: [SVELTEKIT_DERIVED_BY_PREFIX],
    // The identifier `@aburi/core`'s Component autodetect uses for `@sveltejs/kit`.
    frameworks: ["sveltekit"],
    // Each throws on every call: error and redirect from SvelteKit 2 on, invalid from 2.47.3.
    exitCalls: [{ module: "@sveltejs/kit", exports: ["error", "redirect", "invalid"] }],
  },
}
