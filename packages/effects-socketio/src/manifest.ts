import {
  defineEffectsManifest,
  type EffectsPluginManifest,
} from "@aburi/plugin-registry/plugin-input"
import packageManifest from "../package.json" with { type: "json" }
import { EFFECTS_SOCKETIO_DERIVED_BY_PREFIX, EFFECTS_SOCKETIO_PLUGIN_NAME } from "./constants"

export const effectsSocketioManifest: EffectsPluginManifest<
  typeof EFFECTS_SOCKETIO_PLUGIN_NAME,
  typeof EFFECTS_SOCKETIO_DERIVED_BY_PREFIX
> = defineEffectsManifest(
  EFFECTS_SOCKETIO_PLUGIN_NAME,
  EFFECTS_SOCKETIO_DERIVED_BY_PREFIX,
  packageManifest.version,
)
