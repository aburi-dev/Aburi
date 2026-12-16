/**
 * Aburi's own table: a dependency a `package.json` names → the framework id Component detection
 * records for that package. Registered plugins extend it and never override it.
 */
export const CORE_FRAMEWORK_DETECTION: ReadonlyMap<string, string> = new Map([
  ["@nestjs/core", "nestjs"],
  ["next", "nextjs"],
  ["@react-router/dev", "react-router"],
  ["@remix-run/dev", "remix"],
  ["react", "react"],
  ["vue", "vue"],
  ["express", "express"],
  ["fastify", "fastify"],
  ["koa", "koa"],
  ["hono", "hono"],
  ["astro", "astro"],
  ["svelte", "svelte"],
  ["@sveltejs/kit", "sveltekit"],
  ["solid-js", "solid"],
  ["@trpc/server", "trpc"],
  ["nuxt", "nuxt"],
  ["nitropack", "nitro"],
  ["nitro", "nitro"],
])

/** What `provides.frameworks[]` and `Component.frameworks[]` hold, unanchored so that a message can quote it. */
export const FRAMEWORK_ID_GRAMMAR = "[a-z][a-z0-9-]*"

export const FRAMEWORK_ID_PATTERN: RegExp = new RegExp(`^${FRAMEWORK_ID_GRAMMAR}$`)

/** A name as a `package.json`'s dependency fields key it: no version range, alias or subpath. */
export const NPM_DEPENDENCY_PATTERN: RegExp = /^(@[^/@:\s]+\/)?[^/@:\s]+$/
