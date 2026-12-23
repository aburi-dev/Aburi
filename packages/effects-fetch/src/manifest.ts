import {
  defineEffectsManifest,
  type EffectsPluginManifest,
} from "@aburi/plugin-registry/plugin-input"
import packageManifest from "../package.json" with { type: "json" }
import { EFFECTS_FETCH_DERIVED_BY_PREFIX, EFFECTS_FETCH_PLUGIN_NAME } from "./constants"

export const effectsFetchManifest: EffectsPluginManifest<
  typeof EFFECTS_FETCH_PLUGIN_NAME,
  typeof EFFECTS_FETCH_DERIVED_BY_PREFIX
> = defineEffectsManifest(
  EFFECTS_FETCH_PLUGIN_NAME,
  EFFECTS_FETCH_DERIVED_BY_PREFIX,
  packageManifest.version,
)
