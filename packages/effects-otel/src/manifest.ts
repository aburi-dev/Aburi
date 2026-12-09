import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import { EFFECTS_OTEL_PLUGIN_NAME } from "./constants"

export interface EffectsOtelManifest {
  readonly $schema: typeof PLUGIN_SCHEMA_URL
  readonly name: typeof EFFECTS_OTEL_PLUGIN_NAME
  readonly version: "0.0.0"
  readonly type: "effects"
  readonly engines: { readonly aburi: "*" }
  readonly provides: {
    readonly effects: []
    readonly effectPrefixes: []
    readonly extKinds: []
    readonly extKindPrefixes: []
    readonly derivedByPrefixes: []
    readonly frameworks: []
  }
}

// It drops calls and classifies none, so it declares no vocabulary.
export const effectsOtelManifest: EffectsOtelManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: EFFECTS_OTEL_PLUGIN_NAME,
  version: "0.0.0",
  type: "effects",
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: [],
    extKindPrefixes: [],
    derivedByPrefixes: [],
    frameworks: [],
  },
}
