import {
  defineEffectsManifest,
  type EffectsPluginManifest,
} from "@aburi/plugin-registry/plugin-input"
import packageManifest from "../package.json" with { type: "json" }
import { EFFECTS_SUPABASE_DERIVED_BY_PREFIX, EFFECTS_SUPABASE_PLUGIN_NAME } from "./constants"

export const effectsSupabaseManifest: EffectsPluginManifest<
  typeof EFFECTS_SUPABASE_PLUGIN_NAME,
  typeof EFFECTS_SUPABASE_DERIVED_BY_PREFIX
> = defineEffectsManifest(
  EFFECTS_SUPABASE_PLUGIN_NAME,
  EFFECTS_SUPABASE_DERIVED_BY_PREFIX,
  packageManifest.version,
)
