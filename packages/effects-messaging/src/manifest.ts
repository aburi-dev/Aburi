import {
  defineEffectsManifest,
  type EffectsPluginManifest,
} from "@aburi/plugin-registry/plugin-input"
import packageManifest from "../package.json" with { type: "json" }
import { EFFECTS_MESSAGING_DERIVED_BY_PREFIX, EFFECTS_MESSAGING_PLUGIN_NAME } from "./constants"

export const effectsMessagingManifest: EffectsPluginManifest<
  typeof EFFECTS_MESSAGING_PLUGIN_NAME,
  typeof EFFECTS_MESSAGING_DERIVED_BY_PREFIX
> = defineEffectsManifest(
  EFFECTS_MESSAGING_PLUGIN_NAME,
  EFFECTS_MESSAGING_DERIVED_BY_PREFIX,
  packageManifest.version,
)
