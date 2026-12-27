import {
  defineEffectsManifest,
  type EffectsPluginManifest,
} from "@aburi/plugin-registry/plugin-input"
import packageManifest from "../package.json" with { type: "json" }
import { EFFECTS_KNEX_DERIVED_BY_PREFIX, EFFECTS_KNEX_PLUGIN_NAME } from "./constants"

export const effectsKnexManifest: EffectsPluginManifest<
  typeof EFFECTS_KNEX_PLUGIN_NAME,
  typeof EFFECTS_KNEX_DERIVED_BY_PREFIX
> = defineEffectsManifest(
  EFFECTS_KNEX_PLUGIN_NAME,
  EFFECTS_KNEX_DERIVED_BY_PREFIX,
  packageManifest.version,
)
