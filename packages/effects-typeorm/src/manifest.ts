import {
  defineEffectsManifest,
  type EffectsPluginManifest,
} from "@aburi/plugin-registry/plugin-input"
import packageManifest from "../package.json" with { type: "json" }
import { EFFECTS_TYPEORM_DERIVED_BY_PREFIX, EFFECTS_TYPEORM_PLUGIN_NAME } from "./constants"

export const effectsTypeormManifest: EffectsPluginManifest<
  typeof EFFECTS_TYPEORM_PLUGIN_NAME,
  typeof EFFECTS_TYPEORM_DERIVED_BY_PREFIX
> = defineEffectsManifest(
  EFFECTS_TYPEORM_PLUGIN_NAME,
  EFFECTS_TYPEORM_DERIVED_BY_PREFIX,
  packageManifest.version,
)
