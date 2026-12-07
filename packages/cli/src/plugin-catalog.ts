export const LANGUAGE_TO_PLUGIN: ReadonlyMap<string, string> = new Map([
  ["ts", "lang-typescript"],
  ["tsx", "lang-typescript"],
  ["js", "lang-typescript"],
  ["jsx", "lang-typescript"],
])

/** A language server `aburi init` writes under `lsp.servers`, for the language plugin it serves. */
export interface LanguageServer {
  /** The plugin's language id, which keys `lsp.servers`. */
  readonly language: string
  readonly command: string
  readonly args: readonly string[]
  /** What installs the command, the language's own compiler included where the server needs it. */
  readonly packages: readonly string[]
}

export const PLUGIN_TO_LANGUAGE_SERVER: ReadonlyMap<string, LanguageServer> = new Map([
  [
    "lang-typescript",
    {
      language: "ts",
      command: "typescript-language-server",
      args: ["--stdio"],
      packages: ["typescript-language-server", "typescript"],
    },
  ],
])

export const FRAMEWORK_TO_PLUGIN: ReadonlyMap<string, string> = new Map([
  ["nestjs", "framework-nestjs"],
  ["nextjs", "framework-next"],
  ["react", "framework-react"],
  ["express", "framework-express"],
  ["trpc", "framework-trpc"],
])

/**
 * The packages each effects plugin's import gate opens on, by the name a manifest depends on. A
 * Prisma driver adapter, client extension or generated client is installed beside `@prisma/client`.
 */
export const DEPENDENCY_TO_EFFECTS_PLUGIN: ReadonlyMap<string, string> = new Map([
  ["@prisma/client", "effects-prisma"],
  ["drizzle-orm", "effects-drizzle"],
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
  ["axios", "effects-axios"],
  ["@nestjs/axios", "effects-axios"],
  ["typeorm", "effects-typeorm"],
  ["@nestjs/typeorm", "effects-typeorm"],
])

export function pluginForDetectorId(
  field: "languages" | "frameworks",
  id: string,
): string | undefined {
  return (field === "languages" ? LANGUAGE_TO_PLUGIN : FRAMEWORK_TO_PLUGIN).get(id)
}

export function frameworkIdForPlugin(name: string): string | undefined {
  for (const [id, plugin] of FRAMEWORK_TO_PLUGIN) if (plugin === name) return id
  return undefined
}
