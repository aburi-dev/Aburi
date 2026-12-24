import {
  defineEffectsManifest,
  type EffectsPluginManifest,
} from "@aburi/plugin-registry/plugin-input"
import packageManifest from "../package.json" with { type: "json" }
import { EFFECTS_KYSELY_DERIVED_BY_PREFIX, EFFECTS_KYSELY_PLUGIN_NAME } from "./constants"

export const effectsKyselyManifest: EffectsPluginManifest<
  typeof EFFECTS_KYSELY_PLUGIN_NAME,
  typeof EFFECTS_KYSELY_DERIVED_BY_PREFIX
> = defineEffectsManifest(
  EFFECTS_KYSELY_PLUGIN_NAME,
  EFFECTS_KYSELY_DERIVED_BY_PREFIX,
  packageManifest.version,
)
