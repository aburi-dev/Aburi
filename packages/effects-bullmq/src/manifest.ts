import {
  defineEffectsManifest,
  type EffectsPluginManifest,
} from "@aburi/plugin-registry/plugin-input"
import packageManifest from "../package.json" with { type: "json" }
import { EFFECTS_BULLMQ_DERIVED_BY_PREFIX, EFFECTS_BULLMQ_PLUGIN_NAME } from "./constants"

export const effectsBullmqManifest: EffectsPluginManifest<
  typeof EFFECTS_BULLMQ_PLUGIN_NAME,
  typeof EFFECTS_BULLMQ_DERIVED_BY_PREFIX
> = defineEffectsManifest(
  EFFECTS_BULLMQ_PLUGIN_NAME,
  EFFECTS_BULLMQ_DERIVED_BY_PREFIX,
  packageManifest.version,
)
