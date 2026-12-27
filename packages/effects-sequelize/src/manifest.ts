import {
  defineEffectsManifest,
  type EffectsPluginManifest,
} from "@aburi/plugin-registry/plugin-input"
import packageManifest from "../package.json" with { type: "json" }
import { EFFECTS_SEQUELIZE_DERIVED_BY_PREFIX, EFFECTS_SEQUELIZE_PLUGIN_NAME } from "./constants"

export const effectsSequelizeManifest: EffectsPluginManifest<
  typeof EFFECTS_SEQUELIZE_PLUGIN_NAME,
  typeof EFFECTS_SEQUELIZE_DERIVED_BY_PREFIX
> = defineEffectsManifest(
  EFFECTS_SEQUELIZE_PLUGIN_NAME,
  EFFECTS_SEQUELIZE_DERIVED_BY_PREFIX,
  packageManifest.version,
)
