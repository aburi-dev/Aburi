import {
  defineEffectsManifest,
  type EffectsPluginManifest,
} from "@aburi/plugin-registry/plugin-input"
import packageManifest from "../package.json" with { type: "json" }
import { EFFECTS_AWS_DERIVED_BY_PREFIX, EFFECTS_AWS_PLUGIN_NAME } from "./constants"

export const effectsAwsManifest: EffectsPluginManifest<
  typeof EFFECTS_AWS_PLUGIN_NAME,
  typeof EFFECTS_AWS_DERIVED_BY_PREFIX
> = defineEffectsManifest(
  EFFECTS_AWS_PLUGIN_NAME,
  EFFECTS_AWS_DERIVED_BY_PREFIX,
  packageManifest.version,
)
