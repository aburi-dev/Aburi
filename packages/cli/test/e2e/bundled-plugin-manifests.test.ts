import { createRequire } from "node:module"
import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { loadPlugins } from "../../src"
import {
  DEPENDENCY_TO_EFFECTS_PLUGIN,
  FRAMEWORK_TO_PLUGIN,
  LANGUAGE_TO_PLUGIN,
  PROJECT_DETECTING_PLUGINS,
} from "../../src/plugin-catalog"

const require = createRequire(import.meta.url)

type PluginField = "languages" | "frameworks" | "effects"

const listed = (field: PluginField, names: Iterable<string>) =>
  [...new Set(names)].map((name) => [field, name] as const)

const BUNDLED_EFFECTS = [
  "effects-aws",
  "effects-axios",
  "effects-bullmq",
  "effects-drizzle",
  "effects-fetch",
  "effects-kysely",
  "effects-mail",
  "effects-mongoose",
  "effects-sql",
  "effects-mongodb",
  "effects-knex",
  "effects-sequelize",
  "effects-messaging",
  "effects-nest",
  "effects-node",
  "effects-otel",
  "effects-pino",
  "effects-prisma",
  "effects-redis",
  "effects-socketio",
  "effects-stripe",
  "effects-supabase",
  "effects-trpc",
  "effects-typeorm",
  "effects-winston",
]

const BUNDLED = [
  ...listed("languages", LANGUAGE_TO_PLUGIN.values()),
  ...listed("frameworks", FRAMEWORK_TO_PLUGIN.values()),
  ...listed("effects", BUNDLED_EFFECTS),
]

describe("a bundled plugin, loaded the way aburi scan loads it", () => {
  it.each(BUNDLED)(
    "in %s, %s names the schema URL Aburi writes and the version of the package it ships in",
    async (field, name) => {
      const loaded = await loadPlugins({
        config: { [field]: [name] },
        workspaceRoot: process.cwd(),
      })
      const { version } = require(`@aburi/${name}/package.json`) as { version: string }
      expect(loaded[field][0]?.manifest).toMatchObject({
        $schema: PLUGIN_SCHEMA_URL,
        name,
        version,
      })
    },
  )

  it("is one aburi init says to install for its detectors, when it declares any", async () => {
    const { languages } = await loadPlugins({
      config: { languages: [...new Set(LANGUAGE_TO_PLUGIN.values())] },
      workspaceRoot: process.cwd(),
    })
    const detecting = languages
      .map(({ manifest }) => manifest)
      .filter(({ provides }) => (provides.workspaceDetectors ?? []).length > 0)
      .map(({ name }) => name)
    expect(new Set(detecting)).toEqual(PROJECT_DETECTING_PLUGINS)
  })

  it("is written by aburi init for some dependency, when it is an effects plugin", () => {
    expect(new Set(DEPENDENCY_TO_EFFECTS_PLUGIN.values())).toEqual(new Set(BUNDLED_EFFECTS))
  })
})
