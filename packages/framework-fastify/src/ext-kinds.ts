export const FASTIFY_EXT_KINDS = [
  "framework:fastify:instance",
  "framework:fastify:route",
  "framework:fastify:hook",
  "framework:fastify:register",
  "framework:fastify:plugin",
  "framework:fastify:factory",
  "framework:fastify:error-handler",
  "framework:fastify:not-found-handler",
] as const

export type FastifyExtKind = (typeof FASTIFY_EXT_KINDS)[number]

export const FASTIFY_DERIVED_BY_PREFIX = "framework:fastify"
