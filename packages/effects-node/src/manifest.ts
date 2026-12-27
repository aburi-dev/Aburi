import {
  defineEffectsManifest,
  type EffectsPluginManifest,
} from "@aburi/plugin-registry/plugin-input"
import packageManifest from "../package.json" with { type: "json" }
import { EFFECTS_NODE_DERIVED_BY_PREFIX, EFFECTS_NODE_PLUGIN_NAME } from "./constants"

export const effectsNodeManifest: EffectsPluginManifest<
  typeof EFFECTS_NODE_PLUGIN_NAME,
  typeof EFFECTS_NODE_DERIVED_BY_PREFIX
> = defineEffectsManifest(
  EFFECTS_NODE_PLUGIN_NAME,
  EFFECTS_NODE_DERIVED_BY_PREFIX,
  packageManifest.version,
)
