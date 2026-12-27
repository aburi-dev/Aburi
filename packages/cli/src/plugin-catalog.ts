export const LANGUAGE_TO_PLUGIN: ReadonlyMap<string, string> = new Map([
  ["ts", "lang-typescript"],
  ["tsx", "lang-typescript"],
  ["js", "lang-typescript"],
  ["jsx", "lang-typescript"],
  ["vue", "lang-typescript"],
  ["svelte", "lang-typescript"],
  ["py", "lang-python"],
  ["go", "lang-go"],
  ["rs", "lang-rust"],
])

/** Those whose workspace detectors find projects Aburi's own do not. */
export const PROJECT_DETECTING_PLUGINS: ReadonlySet<string> = new Set([
  "lang-go",
  "lang-python",
  "lang-rust",
])

/** A language server `aburi init` writes under `lsp.servers`, for the language plugin it serves. */
export interface LanguageServer {
  /** The plugin's language id, which keys `lsp.servers`. */
  readonly language: string
  readonly command: string
  readonly args: readonly string[]
  /** The package that installs the command. */
  readonly package: string
  /** Whether an earlier release of the package installs the command, and no server with it. */
  readonly commandPredatesServer: boolean
}

const TYPESCRIPT_LANGUAGE_SERVER: LanguageServer = {
  language: "ts",
  command: "typescript-language-server",
  args: ["--stdio"],
  package: "typescript-language-server",
  commandPredatesServer: false,
}

const TYPESCRIPT_NATIVE_SERVER: LanguageServer = {
  language: "ts",
  command: "tsc",
  args: ["--lsp", "--stdio"],
  package: "typescript",
  commandPredatesServer: true,
}

/**
 * The server `aburi init` writes for a language plugin, `null` for one with none, given whether the
 * workspace holds a TypeScript that ships `lib/tsserver.js`: typescript-language-server drives one,
 * and TypeScript 7, which ships none and is what a workspace without one installs, serves the
 * protocol itself.
 */
export function languageServerOf(plugin: string, shipsTsserver: boolean): LanguageServer | null {
  if (plugin !== "lang-typescript") return null
  return shipsTsserver ? TYPESCRIPT_LANGUAGE_SERVER : TYPESCRIPT_NATIVE_SERVER
}

export const FRAMEWORK_TO_PLUGIN: ReadonlyMap<string, string> = new Map([
  ["nestjs", "framework-nestjs"],
  ["nextjs", "framework-next"],
  ["react", "framework-react"],
  ["react-router", "framework-react-router"],
  ["remix", "framework-react-router"],
  ["express", "framework-express"],
  ["fastify", "framework-fastify"],
  ["hono", "framework-hono"],
  ["trpc", "framework-trpc"],
  ["nuxt", "framework-nitro"],
  ["nitro", "framework-nitro"],
  ["sveltekit", "framework-sveltekit"],
  ["fastapi", "framework-fastapi"],
  ["flask", "framework-flask"],
  ["django", "framework-django"],
  ["gin", "framework-gin"],
  ["axum", "framework-axum"],
  ["koa", "framework-koa"],
  ["astro", "framework-astro"],
])

/**
 * The packages each effects plugin's import gate opens on, by the name a manifest depends on. A
 * Prisma driver adapter, client extension or generated client is installed beside `@prisma/client`.
 */
export const DEPENDENCY_TO_EFFECTS_PLUGIN: ReadonlyMap<string, string> = new Map([
  ["@prisma/client", "effects-prisma"],
  ["drizzle-orm", "effects-drizzle"],
  ["kysely", "effects-kysely"],
  ["@nestjs/event-emitter", "effects-nest"],
  ["eventemitter2", "effects-nest"],
  ["@nestjs/cqrs", "effects-nest"],
  ["@trpc/client", "effects-trpc"],
  ["@trpc/react-query", "effects-trpc"],
  ["@trpc/next", "effects-trpc"],
  ["@trpc/tanstack-react-query", "effects-trpc"],
  ["undici", "effects-fetch"],
  ["node-fetch", "effects-fetch"],
  ["cross-fetch", "effects-fetch"],
  ["ofetch", "effects-fetch"],
  ["hono", "effects-fetch"],
  ["openapi-fetch", "effects-fetch"],
  ["oazapfts", "effects-fetch"],
  ["@oazapfts/runtime", "effects-fetch"],
  ["got", "effects-fetch"],
  ["ky", "effects-fetch"],
  ["ky-universal", "effects-fetch"],
  ["axios", "effects-axios"],
  ["@nestjs/axios", "effects-axios"],
  ["typeorm", "effects-typeorm"],
  ["@nestjs/typeorm", "effects-typeorm"],
  ["mongoose", "effects-mongoose"],
  ["@nestjs/mongoose", "effects-mongoose"],
  ["@typegoose/typegoose", "effects-mongoose"],
  ["pg", "effects-sql"],
  ["pg-pool", "effects-sql"],
  ["@neondatabase/serverless", "effects-sql"],
  ["postgres", "effects-sql"],
  ["mysql2", "effects-sql"],
  ["mysql", "effects-sql"],
  ["better-sqlite3", "effects-sql"],
  ["sqlite3", "effects-sql"],
  ["sqlite", "effects-sql"],
  ["mongodb", "effects-mongodb"],
  ["knex", "effects-knex"],
  ["sequelize", "effects-sequelize"],
  ["@sequelize/core", "effects-sequelize"],
  ["sequelize-typescript", "effects-sequelize"],
  ["@nestjs/sequelize", "effects-sequelize"],
  ["kafkajs", "effects-messaging"],
  ["@confluentinc/kafka-javascript", "effects-messaging"],
  ["amqplib", "effects-messaging"],
  ["amqp-connection-manager", "effects-messaging"],
  ["@supabase/supabase-js", "effects-supabase"],
  ["@supabase/ssr", "effects-supabase"],
  ["@supabase/auth-helpers-nextjs", "effects-supabase"],
  ["@supabase/auth-helpers-react", "effects-supabase"],
  ["@supabase/auth-helpers-remix", "effects-supabase"],
  ["@supabase/auth-helpers-sveltekit", "effects-supabase"],
  ["@supabase/postgrest-js", "effects-supabase"],
  ["@supabase/storage-js", "effects-supabase"],
  ["@supabase/functions-js", "effects-supabase"],
  ["@supabase/realtime-js", "effects-supabase"],
  ["@nuxtjs/supabase", "effects-supabase"],
  ["@aws-sdk/lib-dynamodb", "effects-aws"],
  ["@aws-sdk/lib-storage", "effects-aws"],
  ["aws-sdk", "effects-aws"],
  ["stripe", "effects-stripe"],
  ["@stripe/stripe-js", "effects-stripe"],
  ["@stripe/react-stripe-js", "effects-stripe"],
  ["socket.io", "effects-socketio"],
  ["socket.io-client", "effects-socketio"],
  ["nodemailer", "effects-mail"],
  ["@nestjs-modules/mailer", "effects-mail"],
  ["resend", "effects-mail"],
  ["@sendgrid/mail", "effects-mail"],
  ["postmark", "effects-mail"],
  ["mailgun.js", "effects-mail"],
  ["bullmq", "effects-bullmq"],
  ["@taskforcesh/bullmq-pro", "effects-bullmq"],
  ["ioredis", "effects-redis"],
  ["iovalkey", "effects-redis"],
  ["redis", "effects-redis"],
  ["@redis/client", "effects-redis"],
  ["@upstash/redis", "effects-redis"],
  ["pino", "effects-pino"],
  ["pino-http", "effects-pino"],
  ["nestjs-pino", "effects-pino"],
  ["winston", "effects-winston"],
  ["logform", "effects-winston"],
  ["winston-transport", "effects-winston"],
  ["winston-daily-rotate-file", "effects-winston"],
  ["nest-winston", "effects-winston"],
  ["@opentelemetry/api", "effects-otel"],
  ["@opentelemetry/api-logs", "effects-otel"],
  ["@types/node", "effects-node"],
  ["fs-extra", "effects-node"],
  ["graceful-fs", "effects-node"],
  ["execa", "effects-node"],
  ["zx", "effects-node"],
  ["cross-spawn", "effects-node"],
  ["dotenv", "effects-node"],
  ["ws", "effects-node"],
  ["isomorphic-ws", "effects-node"],
])

// AWS gives each of its services a package of its own.
const AWS_CLIENT_PREFIX = "@aws-sdk/client-"

/** The effects plugin that reads a package a manifest depends on, if one does. */
export function effectsPluginForDependency(name: string): string | undefined {
  if (name.startsWith(AWS_CLIENT_PREFIX)) return "effects-aws"
  return DEPENDENCY_TO_EFFECTS_PLUGIN.get(name)
}

/**
 * The effects plugins of what a stack's server code reaches with no dependency to show for it: the
 * runtime's own `fetch`, and the modules and globals of Node.js.
 */
export const FRAMEWORK_TO_EFFECTS_PLUGINS: ReadonlyMap<string, readonly string[]> = new Map([
  ["framework-express", ["effects-node"]],
  ["framework-fastify", ["effects-node"]],
  ["framework-koa", ["effects-node"]],
  ["framework-nestjs", ["effects-node"]],
  ["framework-next", ["effects-fetch", "effects-node"]],
  ["framework-nitro", ["effects-fetch", "effects-node"]],
  ["framework-react-router", ["effects-fetch", "effects-node"]],
  ["framework-sveltekit", ["effects-fetch", "effects-node"]],
  ["framework-astro", ["effects-fetch", "effects-node"]],
])

export function pluginForDetectorId(
  field: "languages" | "frameworks",
  id: string,
): string | undefined {
  return (field === "languages" ? LANGUAGE_TO_PLUGIN : FRAMEWORK_TO_PLUGIN).get(id)
}

const FIRST_PARTY_PLUGINS: ReadonlySet<string> = new Set([
  ...LANGUAGE_TO_PLUGIN.values(),
  ...FRAMEWORK_TO_PLUGIN.values(),
  ...DEPENDENCY_TO_EFFECTS_PLUGIN.values(),
])

/** The framework ids a first-party plugin provides, `null` for a name that is no such plugin's. */
export function frameworkIdsForPlugin(name: string): string[] | null {
  if (!FIRST_PARTY_PLUGINS.has(name)) return null
  return [...FRAMEWORK_TO_PLUGIN].flatMap(([id, plugin]) => (plugin === name ? [id] : []))
}
