import { type FrameworkManifest, PLUGIN_SCHEMA_URL } from "@aburi/types"
import packageManifest from "../package.json" with { type: "json" }

export const NITRO_DERIVED_BY_PREFIX = "framework:nitro"

export type NitroRole = "route" | "middleware"

export type NitroExtKind = `${typeof NITRO_DERIVED_BY_PREFIX}:${NitroRole}`

export const frameworkNitroManifest: FrameworkManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: "framework-nitro",
  version: packageManifest.version,
  type: "framework",
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: [
      {
        id: "framework:nitro:route",
        baseKind: "function",
        description:
          "Nitro server route — the default export of a file under server/api (served under /api) or server/routes, in a Nuxt app (and each local layer's server/) or a Nitro project (whose api/ and routes/ may also lie at its root); a .get / .post / … suffix restricts it to that request method, and in a Nitro project .query does too and .ws makes it a WebSocket handler, as Nitro 3 reads them. Its kind is const where the value is a definer's result (defineEventHandler(…)).",
      },
      {
        id: "framework:nitro:middleware",
        baseKind: "function",
        description:
          "Nitro server middleware — the default export of a file under server/middleware (or a Nitro project's middleware/), run ahead of every route.",
      },
    ],
    extKindPrefixes: [NITRO_DERIVED_BY_PREFIX],
    derivedByPrefixes: [NITRO_DERIVED_BY_PREFIX],
    // Match the identifiers `@aburi/core`'s Component autodetect records for nitropack / nitro and nuxt.
    frameworks: ["nitro", "nuxt"],
  },
}
