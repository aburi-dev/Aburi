import {
  defineEffectsManifest,
  type EffectsPluginManifest,
} from "@aburi/plugin-registry/plugin-input"
import packageManifest from "../package.json" with { type: "json" }
import { EFFECTS_MONGODB_DERIVED_BY_PREFIX, EFFECTS_MONGODB_PLUGIN_NAME } from "./constants"

export const effectsMongodbManifest: EffectsPluginManifest<
  typeof EFFECTS_MONGODB_PLUGIN_NAME,
  typeof EFFECTS_MONGODB_DERIVED_BY_PREFIX
> = defineEffectsManifest(
  EFFECTS_MONGODB_PLUGIN_NAME,
  EFFECTS_MONGODB_DERIVED_BY_PREFIX,
  packageManifest.version,
)
