import { createRequire } from "node:module"
import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { loadPlugins } from "../../src"
import {
  DEPENDENCY_TO_EFFECTS_PLUGIN,
  FRAMEWORK_TO_PLUGIN,
  LANGUAGE_TO_PLUGIN,
} from "../../src/plugin-catalog"

const require = createRequire(import.meta.url)

type PluginField = "languages" | "frameworks" | "effects"

const listed = (field: PluginField, names: Iterable<string>) =>
  [...new Set(names)].map((name) => [field, name] as const)

const BUNDLED_EFFECTS = [
  "effects-axios",
  "effects-bullmq",
  "effects-drizzle",
  "effects-fetch",
  "effects-kysely",
  "effects-mongoose",
  "effects-nest",
  "effects-otel",
  "effects-pino",
  "effects-prisma",
  "effects-redis",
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
    "in %s, %s names the plugin schema by the URL Aburi writes",
    async (field, name) => {
      const loaded = await loadPlugins({
        config: { [field]: [name] },
        workspaceRoot: process.cwd(),
      })
      const [plugin] = loaded[field]
      expect(plugin?.manifest.name).toBe(name)
      expect(plugin?.manifest.$schema).toBe(PLUGIN_SCHEMA_URL)
    },
  )

  it.each(BUNDLED)(
    "in %s, %s gives the version of the package it ships in",
    async (field, name) => {
      const loaded = await loadPlugins({
        config: { [field]: [name] },
        workspaceRoot: process.cwd(),
      })
      const { version } = require(`@aburi/${name}/package.json`) as { version: string }
      expect(loaded[field][0]?.manifest.version).toBe(version)
    },
  )

  it("is written by aburi init for some dependency, when it is an effects plugin", () => {
    expect(new Set(DEPENDENCY_TO_EFFECTS_PLUGIN.values())).toEqual(new Set(BUNDLED_EFFECTS))
  })
})
