export const KOA_EXT_KINDS = [
  "framework:koa:app",
  "framework:koa:router",
  "framework:koa:route",
  "framework:koa:middleware",
  "framework:koa:mount",
  "framework:koa:registrar",
  "framework:koa:middleware-definition",
] as const

export type KoaExtKind = (typeof KOA_EXT_KINDS)[number]

export const KOA_PREFIX = "framework:koa"
