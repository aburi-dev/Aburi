import { readFile } from "node:fs/promises"
import { AWS_PACKAGES_LIST } from "@aburi/effects-aws"
import { AXIOS_MODULES_LIST } from "@aburi/effects-axios"
import { BULLMQ_MODULES_LIST } from "@aburi/effects-bullmq"
import { DRIZZLE_MODULES_LIST } from "@aburi/effects-drizzle"
import { FETCH_CLIENT_PACKAGES_LIST } from "@aburi/effects-fetch"
import { KNEX_MODULE } from "@aburi/effects-knex"
import { KYSELY_MODULES_LIST } from "@aburi/effects-kysely"
import { MAIL_PACKAGES_LIST } from "@aburi/effects-mail"
import { MESSAGING_PACKAGES_LIST } from "@aburi/effects-messaging"
import { MONGODB_MODULE } from "@aburi/effects-mongodb"
import { MONGOOSE_MODULES_LIST } from "@aburi/effects-mongoose"
import { NEST_CQRS_MODULE, NEST_EMITTER_MODULES_LIST } from "@aburi/effects-nest"
import { PLATFORM_PACKAGES_LIST } from "@aburi/effects-node"
import { OTEL_MODULES_LIST } from "@aburi/effects-otel"
import { PINO_MODULES_LIST } from "@aburi/effects-pino"
import { PRISMA_CLIENT_MODULES_LIST } from "@aburi/effects-prisma"
import { REDIS_MODULES_LIST } from "@aburi/effects-redis"
import { SEQUELIZE_PACKAGES_LIST } from "@aburi/effects-sequelize"
import { SOCKETIO_CLIENT_PACKAGE, SOCKETIO_SERVER_PACKAGE } from "@aburi/effects-socketio"
import { SQL_DRIVER_PACKAGES_LIST } from "@aburi/effects-sql"
import { STRIPE_PACKAGES_LIST } from "@aburi/effects-stripe"
import { SUPABASE_PACKAGES_LIST } from "@aburi/effects-supabase"
import { TRPC_CLIENT_MODULES_LIST } from "@aburi/effects-trpc"
import { TYPEORM_MODULES_LIST } from "@aburi/effects-typeorm"
import { WINSTON_MODULES_LIST } from "@aburi/effects-winston"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { runInit } from "../src"
import { DEPENDENCY_TO_EFFECTS_PLUGIN } from "../src/plugin-catalog"
import { installBundled, writeFileAt, writePackageJson } from "./workspace"

const workspace = useScratchWorkspace("init-plugin-refs")

interface WrittenConfig {
  languages: string[]
  frameworks: string[]
  effects: string[]
  components: { languages: string[]; frameworks: string[] }[]
}

async function writeApp(
  dependencies: Record<string, string>,
  field = "dependencies",
): Promise<void> {
  await writePackageJson(workspace.root, { name: "app", private: true, [field]: dependencies })
  await workspace.writeSource("src/a.ts", "export function alpha() {}\n")
}

async function initWithDependencies(dependencies: Record<string, string>, field?: string) {
  await writeApp(dependencies, field)
  const report = await runInit({ cwd: workspace.root })
  const config = JSON.parse(await readFile(report.outputPath, "utf8")) as WrittenConfig
  return { report, config }
}

/** A pnpm workspace of `apps/*` whose root manifest is `root`, and whose `apps/api` is `api`. */
async function writeAppsWorkspace(root: Record<string, unknown>, api: string): Promise<void> {
  await workspace.writeSource("pnpm-workspace.yaml", "packages:\n  - 'apps/*'\n")
  await writePackageJson(workspace.root, { name: "root", private: true, ...root })
  await writeFileAt(workspace.root, "apps/api/package.json", api)
  await writeFileAt(workspace.root, "apps/api/src/a.ts", "export function alpha() {}\n")
}

describe("aburi init — the plugins it writes", () => {
  it.each([
    ["@nestjs/core", "nestjs", "framework-nestjs"],
    ["@trpc/server", "trpc", "framework-trpc"],
    ["fastify", "fastify", "framework-fastify"],
    ["hono", "hono", "framework-hono"],
    ["nuxt", "nuxt", "framework-nitro"],
    ["nitropack", "nitro", "framework-nitro"],
    ["nitro", "nitro", "framework-nitro"],
    ["@sveltejs/kit", "sveltekit", "framework-sveltekit"],
    ["koa", "koa", "framework-koa"],
    ["astro", "astro", "framework-astro"],
  ])(
    "writes the plugin for %s at the top level and its detector id inside components[]",
    async (dependency, framework, plugin) => {
      const { report, config } = await initWithDependencies({ [dependency]: "^10.0.0" })

      expect(config.languages).toEqual(["lang-typescript"])
      expect(config.frameworks).toEqual([plugin])
      expect(config.components).toEqual([
        expect.objectContaining({ languages: ["ts"], frameworks: [framework] }),
      ])
      expect(report.detectedLanguages).toEqual(["ts"])
      expect(report.detectedFrameworks).toEqual([framework])
      expect(report.unmappedFrameworks).toEqual([])
    },
  )

  it.each<[string, Record<string, string>, string[], string[]]>([
    [
      "a SvelteKit app, whose svelte the SvelteKit plugin reads",
      { "@sveltejs/kit": "^2.40.0", svelte: "^5.0.0" },
      ["sveltekit", "svelte"],
      [],
    ],
    ["a Svelte app without SvelteKit", { svelte: "^5.0.0" }, ["svelte"], ["svelte"]],
  ])(
    "warns of no plugin for a framework only where nothing reads it: %s",
    async (_case, dependencies, frameworks, unmapped) => {
      const { report } = await initWithDependencies(dependencies)
      expect(report.detectedFrameworks).toEqual([...frameworks].sort())
      expect(report.unmappedFrameworks).toEqual(unmapped)
    },
  )

  it.each([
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
    ["@aws-sdk/client-s3", "effects-aws"],
    ["@aws-sdk/client-secrets-manager", "effects-aws"],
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
  ])("writes the effects plugin for a dependency on %s, %s", async (dependency, plugin) => {
    const { report, config } = await initWithDependencies({ [dependency]: "^1.0.0" })

    expect(config.effects).toEqual([plugin])
    expect(report.effectsPlugins).toEqual([plugin])
  })

  it.each([
    [
      { next: "^15.0.0", react: "^19.0.0" },
      ["nextjs", "react"],
      ["framework-next", "framework-react"],
    ],
    [
      { "@react-router/dev": "^7.0.0", "react-router": "^7.0.0", react: "^19.0.0" },
      ["react", "react-router"],
      ["framework-react-router", "framework-react"],
    ],
    [
      { "@remix-run/dev": "^2.0.0", "@remix-run/react": "^2.0.0", react: "^18.0.0" },
      ["react", "remix"],
      ["framework-react-router", "framework-react"],
    ],
    [{ "react-router": "^7.0.0", react: "^19.0.0" }, ["react"], ["framework-react"]],
  ])(
    "writes the plugin of a framework built on React before React's, for %o",
    async (dependencies, frameworks, plugins) => {
      const { report, config } = await initWithDependencies(dependencies)

      expect(config.frameworks).toEqual(plugins)
      expect(config.components).toEqual([expect.objectContaining({ frameworks })])
      expect(report.unmappedFrameworks).toEqual([])
    },
  )

  it.each([
    [{ express: "^5.0.0", hono: "^4.6.0" }, ["framework-hono", "framework-express"]],
    [{ express: "^5.0.0", fastify: "^5.0.0" }, ["framework-fastify", "framework-express"]],
    [
      { express: "^5.0.0", next: "^15.0.0", react: "^19.0.0" },
      ["framework-next", "framework-express", "framework-react"],
    ],
  ])(
    "writes Express's plugin, which reads any receiver, after those anchored on their framework, for %o",
    async (dependencies, plugins) => {
      const { config } = await initWithDependencies(dependencies)

      expect(config.frameworks).toEqual(plugins)
    },
  )

  it.each([
    [
      { "@prisma/client": "^5.0.0", "@nestjs/event-emitter": "^2.0.0" },
      ["effects-nest", "effects-prisma"],
    ],
    [{ "@nestjs/cqrs": "^10.0.0", eventemitter2: "^6.0.0" }, ["effects-nest"]],
    [{ "@trpc/server": "^11.0.0", express: "^4.0.0" }, ["effects-node"]],
    [{ "@trpc/server": "^11.0.0" }, []],
    [
      { "@prisma/client": "^5.0.0", "drizzle-orm": "^0.30.0", pg: "^8.0.0", stripe: "^17.0.0" },
      ["effects-stripe", "effects-drizzle", "effects-prisma", "effects-sql"],
    ],
  ])(
    "writes each effects plugin once, by name but for those that read any receiver, for the dependencies %o",
    async (dependencies, plugins) => {
      const { report, config } = await initWithDependencies(dependencies)

      expect(config.effects).toEqual(plugins)
      expect(report.effectsPlugins).toEqual(plugins)
    },
  )

  it.each<[string, Record<string, string>, string[]]>([
    ["Next.js", { next: "^15.0.0", react: "^19.0.0" }, ["effects-fetch", "effects-node"]],
    [
      "React Router",
      { "@react-router/dev": "^7.0.0", react: "^19.0.0" },
      ["effects-fetch", "effects-node"],
    ],
    ["Remix", { "@remix-run/dev": "^2.0.0", react: "^18.0.0" }, ["effects-fetch", "effects-node"]],
    ["Nuxt", { nuxt: "^4.0.0" }, ["effects-fetch", "effects-node"]],
    ["Nitro", { nitropack: "^2.0.0" }, ["effects-fetch", "effects-node"]],
    ["SvelteKit", { "@sveltejs/kit": "^2.40.0" }, ["effects-fetch", "effects-node"]],
    ["Astro", { astro: "^7.0.0" }, ["effects-fetch", "effects-node"]],
    [
      "Next.js beside a fetch client and another library",
      { next: "^15.0.0", undici: "^7.0.0", "@prisma/client": "^5.0.0" },
      ["effects-fetch", "effects-node", "effects-prisma"],
    ],
    ["React alone", { react: "^19.0.0" }, []],
    ["Express", { express: "^5.0.0" }, ["effects-node"]],
    ["Fastify", { fastify: "^5.0.0" }, ["effects-node"]],
    ["Koa", { koa: "^3.0.0" }, ["effects-node"]],
    ["NestJS", { "@nestjs/core": "^11.0.0" }, ["effects-node"]],
    ["Hono, which runs on more than Node.js", { hono: "^4.0.0" }, ["effects-fetch"]],
  ])(
    "writes the plugins of what a framework's server code reaches with no dependency for it: %s",
    async (_case, dependencies, plugins) => {
      const { config } = await initWithDependencies(dependencies)

      expect(config.effects).toEqual(plugins)
    },
  )

  it.each(["devDependencies", "peerDependencies", "optionalDependencies"])(
    "reads a dependency declared in %s",
    async (field) => {
      const { report } = await initWithDependencies({ "drizzle-orm": "^0.30.0" }, field)

      expect(report.effectsPlugins).toEqual(["effects-drizzle"])
    },
  )

  it.each([
    ["a workspace package's manifest", {}, { devDependencies: { "drizzle-orm": "^0.30.0" } }],
    ["the root manifest alone", { devDependencies: { "drizzle-orm": "^0.30.0" } }, {}],
  ])("reads a dependency in %s of a workspace", async (_, root, api) => {
    await writeAppsWorkspace(root, JSON.stringify({ name: "api", private: true, ...api }))

    const report = await runInit({ cwd: workspace.root })

    expect(report.effectsPlugins).toEqual(["effects-drizzle"])
  })

  it("reads a workspace package's manifest that opens with a byte order mark", async () => {
    const api = {
      name: "api",
      dependencies: { "@nestjs/core": "^10.0.0", "@prisma/client": "^5.0.0" },
    }
    await writeAppsWorkspace({}, `\uFEFF${JSON.stringify(api)}`)

    const report = await runInit({ cwd: workspace.root })

    expect(report.detectedFrameworks).toEqual(["nestjs"])
    expect(report.effectsPlugins).toEqual(["effects-node", "effects-prisma"])
  })

  it("suggests the language plugin, then the framework plugins, then the effects plugins", async () => {
    await writeApp({ "@nestjs/core": "^10.0.0", "@prisma/client": "^5.0.0" })

    const report = await runInit({ cwd: workspace.root, withSuggestions: true })

    expect(report.suggestedPlugins).toEqual([
      "@aburi/lang-typescript",
      "@aburi/framework-nestjs",
      "@aburi/effects-node",
      "@aburi/effects-prisma",
    ])
    expect(report.installCommand).toBe(
      "npm install -D @aburi/lang-typescript @aburi/framework-nestjs @aburi/effects-node @aburi/effects-prisma",
    )
  })

  it("reports a framework it has no plugin for instead of writing a ref nothing resolves", async () => {
    const { report, config } = await initWithDependencies({ svelte: "^4.0.0" })

    expect(config.frameworks).toEqual([])
    expect(report.detectedFrameworks).toContain("svelte")
    expect(report.unmappedFrameworks).toEqual(["svelte"])
    expect(report.unmappedLanguages).toEqual([])
  })

  it("reports a language it has no plugin for, which leaves `languages` empty", async () => {
    await writePackageJson(workspace.root, { name: "app", private: true })
    for (let i = 0; i < 15; i++) {
      await workspace.writeSource(`src/m${i}.rb`, "def f\n  1\nend\n")
    }

    const report = await runInit({ cwd: workspace.root })
    const config = JSON.parse(await readFile(report.outputPath, "utf8")) as WrittenConfig

    expect(report.unmappedLanguages).toEqual(["rb"])
    expect(config.languages).toEqual([])
    expect(config.components[0]?.languages).toContain("rb")
    expect(report.languageServers).toEqual([])
    expect(config).not.toHaveProperty("lsp")
  })

  it.each([
    [
      "Python",
      "pyproject.toml",
      '[project]\nname = "app"\n',
      "py",
      "def f():\n    return 1\n",
      "lang-python",
    ],
    [
      "Go",
      "go.mod",
      "module example.com/app\n",
      "go",
      "package app\n\nfunc F() int { return 1 }\n",
      "lang-go",
    ],
    [
      "Rust",
      "Cargo.toml",
      '[package]\nname = "app"\n',
      "rs",
      "pub fn f() -> u32 { 1 }\n",
      "lang-rust",
    ],
  ])(
    "writes the %s plugin for a workspace of it, with no language server",
    async (_language, manifest, manifestText, extension, source, plugin) => {
      await workspace.writeSource(manifest, manifestText)
      for (let i = 0; i < 12; i++) await workspace.writeSource(`app/m${i}.${extension}`, source)

      const report = await runInit({ cwd: workspace.root, withSuggestions: true })
      const config = JSON.parse(await readFile(report.outputPath, "utf8")) as WrittenConfig

      expect(report.unmappedLanguages).toEqual([])
      expect(config.languages).toEqual([plugin])
      expect(report.installCommand).toBe(`npm install -D @aburi/${plugin}`)
      expect(report.languageServers).toEqual([])
    },
  )

  const PYTHON_MODULE = { "app/main.py": "def f():\n    return 1\n" }
  const pythonProject = (dependency: string): Record<string, string> => ({
    ...PYTHON_MODULE,
    "pyproject.toml": `[project]\nname = "app"\ndependencies = ["${dependency}>=1"]\n`,
  })

  it.each<[framework: string, language: string, project: Record<string, string>]>([
    ["django", "lang-python", pythonProject("django")],
    ["fastapi", "lang-python", pythonProject("fastapi")],
    ["flask", "lang-python", pythonProject("flask")],
    [
      "gin",
      "lang-go",
      {
        "go.mod": "module example.com/app\n\ngo 1.24\n\nrequire github.com/gin-gonic/gin v1.11.0\n",
        "main.go": "package main\n\nfunc main() {}\n",
      },
    ],
    [
      "axum",
      "lang-rust",
      {
        "Cargo.toml": '[package]\nname = "app"\n\n[dependencies]\naxum = "0.8"\n',
        "src/main.rs": "fn main() {}\n",
      },
    ],
  ])(
    "writes the plugin of the %s a project depends on, once %s is installed",
    async (framework, language, project) => {
      await installBundled(workspace.root, language)
      for (const [path, text] of Object.entries(project)) await workspace.writeSource(path, text)

      const report = await runInit({ cwd: workspace.root })
      const config = JSON.parse(await readFile(report.outputPath, "utf8")) as WrittenConfig

      expect(config.frameworks).toEqual([`framework-${framework}`])
      expect(config.components).toEqual([expect.objectContaining({ frameworks: [framework] })])
      expect(report.unmappedFrameworks).toEqual([])
      expect(report.uninstalledComponentDetectors).toEqual([])
    },
  )

  it.each([
    ["Vue", "vue"],
    ["Svelte", "svelte"],
  ])(
    "writes the TypeScript plugin for a workspace of %s components alone",
    async (_framework, language) => {
      for (let i = 0; i < 12; i++) {
        await workspace.writeSource(`src/View${i}.${language}`, "<script>\n</script>\n")
      }

      const report = await runInit({ cwd: workspace.root })
      const config = JSON.parse(await readFile(report.outputPath, "utf8")) as WrittenConfig

      expect(config.components[0]?.languages).toEqual([language])
      expect(report.unmappedLanguages).toEqual([])
      expect(config.languages).toEqual(["lang-typescript"])
    },
  )

  it("writes a plugin for each language of a workspace too small for the census to name one", async () => {
    for (let i = 0; i < 9; i++) {
      await workspace.writeSource(`app/m${i}.py`, "def f():\n    return 1\n")
      if (i < 8) await workspace.writeSource(`web/m${i}.ts`, "export const f = 1\n")
    }

    const report = await runInit({ cwd: workspace.root })
    const config = JSON.parse(await readFile(report.outputPath, "utf8")) as WrittenConfig

    expect(config.components[0]?.languages).toEqual(["py", "ts"])
    expect([...config.languages].sort()).toEqual(["lang-python", "lang-typescript"])
  })
})

describe("the dependencies aburi init writes an effects plugin for", () => {
  it.each<[string, readonly string[]]>([
    ["effects-prisma", PRISMA_CLIENT_MODULES_LIST],
    ["effects-drizzle", DRIZZLE_MODULES_LIST],
    ["effects-kysely", KYSELY_MODULES_LIST],
    ["effects-nest", [...NEST_EMITTER_MODULES_LIST, NEST_CQRS_MODULE]],
    ["effects-trpc", TRPC_CLIENT_MODULES_LIST],
    ["effects-fetch", FETCH_CLIENT_PACKAGES_LIST],
    ["effects-axios", AXIOS_MODULES_LIST],
    ["effects-typeorm", TYPEORM_MODULES_LIST],
    ["effects-mongoose", MONGOOSE_MODULES_LIST],
    ["effects-sql", SQL_DRIVER_PACKAGES_LIST],
    ["effects-mongodb", [MONGODB_MODULE]],
    ["effects-knex", [KNEX_MODULE]],
    ["effects-sequelize", SEQUELIZE_PACKAGES_LIST],
    ["effects-messaging", MESSAGING_PACKAGES_LIST],
    ["effects-supabase", SUPABASE_PACKAGES_LIST],
    ["effects-aws", AWS_PACKAGES_LIST],
    ["effects-stripe", STRIPE_PACKAGES_LIST],
    ["effects-socketio", [SOCKETIO_SERVER_PACKAGE, SOCKETIO_CLIENT_PACKAGE]],
    ["effects-mail", MAIL_PACKAGES_LIST],
    ["effects-bullmq", BULLMQ_MODULES_LIST],
    ["effects-redis", REDIS_MODULES_LIST],
    ["effects-pino", PINO_MODULES_LIST],
    ["effects-winston", WINSTON_MODULES_LIST],
    ["effects-otel", OTEL_MODULES_LIST],
    ["effects-node", PLATFORM_PACKAGES_LIST],
  ])("hold every package %s's import gate opens on", (plugin, modules) => {
    expect(modules.map((name) => [name, DEPENDENCY_TO_EFFECTS_PLUGIN.get(name)])).toEqual(
      modules.map((name) => [name, plugin]),
    )
  })
})
