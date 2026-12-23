import {
  defineEffectsManifest,
  type EffectsPluginManifest,
} from "@aburi/plugin-registry/plugin-input"
import packageManifest from "../package.json" with { type: "json" }
import { EFFECTS_MONGOOSE_DERIVED_BY_PREFIX, EFFECTS_MONGOOSE_PLUGIN_NAME } from "./constants"

export const effectsMongooseManifest: EffectsPluginManifest<
  typeof EFFECTS_MONGOOSE_PLUGIN_NAME,
  typeof EFFECTS_MONGOOSE_DERIVED_BY_PREFIX
> = defineEffectsManifest(
  EFFECTS_MONGOOSE_PLUGIN_NAME,
  EFFECTS_MONGOOSE_DERIVED_BY_PREFIX,
  packageManifest.version,
)
