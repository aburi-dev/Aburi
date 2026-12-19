export const HONO_EXT_KINDS = [
  "framework:hono:app",
  "framework:hono:route",
  "framework:hono:middleware",
  "framework:hono:mount",
  "framework:hono:error-handler",
  "framework:hono:not-found-handler",
  "framework:hono:middleware-definition",
] as const

export type HonoExtKind = (typeof HONO_EXT_KINDS)[number]

export const HONO_DERIVED_BY_PREFIX = "framework:hono"
