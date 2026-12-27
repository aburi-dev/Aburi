import {
  defineEffectsManifest,
  type EffectsPluginManifest,
} from "@aburi/plugin-registry/plugin-input"
import packageManifest from "../package.json" with { type: "json" }
import { EFFECTS_SQL_DERIVED_BY_PREFIX, EFFECTS_SQL_PLUGIN_NAME } from "./constants"

export const effectsSqlManifest: EffectsPluginManifest<
  typeof EFFECTS_SQL_PLUGIN_NAME,
  typeof EFFECTS_SQL_DERIVED_BY_PREFIX
> = defineEffectsManifest(
  EFFECTS_SQL_PLUGIN_NAME,
  EFFECTS_SQL_DERIVED_BY_PREFIX,
  packageManifest.version,
)
