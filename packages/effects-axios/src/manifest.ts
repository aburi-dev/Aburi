import {
  defineEffectsManifest,
  type EffectsPluginManifest,
} from "@aburi/plugin-registry/plugin-input"
import packageManifest from "../package.json" with { type: "json" }
import { EFFECTS_AXIOS_DERIVED_BY_PREFIX, EFFECTS_AXIOS_PLUGIN_NAME } from "./constants"

export const effectsAxiosManifest: EffectsPluginManifest<
  typeof EFFECTS_AXIOS_PLUGIN_NAME,
  typeof EFFECTS_AXIOS_DERIVED_BY_PREFIX
> = defineEffectsManifest(
  EFFECTS_AXIOS_PLUGIN_NAME,
  EFFECTS_AXIOS_DERIVED_BY_PREFIX,
  packageManifest.version,
)
