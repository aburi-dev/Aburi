import {
  defineEffectsManifest,
  type EffectsPluginManifest,
} from "@aburi/plugin-registry/plugin-input"
import packageManifest from "../package.json" with { type: "json" }
import { EFFECTS_MAIL_DERIVED_BY_PREFIX, EFFECTS_MAIL_PLUGIN_NAME } from "./constants"

export const effectsMailManifest: EffectsPluginManifest<
  typeof EFFECTS_MAIL_PLUGIN_NAME,
  typeof EFFECTS_MAIL_DERIVED_BY_PREFIX
> = defineEffectsManifest(
  EFFECTS_MAIL_PLUGIN_NAME,
  EFFECTS_MAIL_DERIVED_BY_PREFIX,
  packageManifest.version,
)
