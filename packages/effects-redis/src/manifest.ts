import { PLUGIN_SCHEMA_URL } from "@aburi/types"
import packageManifest from "../package.json" with { type: "json" }
import {
  EFFECTS_REDIS_DERIVED_BY_PREFIX,
  EFFECTS_REDIS_PLUGIN_NAME,
  REDIS_READ,
  REDIS_WRITE,
} from "./constants"

export interface EffectsRedisManifest {
  readonly $schema: typeof PLUGIN_SCHEMA_URL
  readonly name: typeof EFFECTS_REDIS_PLUGIN_NAME
  readonly version: string
  readonly type: "effects"
  readonly engines: { readonly aburi: "*" }
  readonly provides: {
    readonly effects: [
      { readonly id: typeof REDIS_READ; readonly description: string },
      { readonly id: typeof REDIS_WRITE; readonly description: string },
    ]
    readonly effectPrefixes: []
    readonly extKinds: []
    readonly extKindPrefixes: []
    readonly derivedByPrefixes: [typeof EFFECTS_REDIS_DERIVED_BY_PREFIX]
    readonly frameworks: []
  }
}

// The core's `state.*` effects are state inside the process, and Redis is outside it.
export const effectsRedisManifest: EffectsRedisManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: EFFECTS_REDIS_PLUGIN_NAME,
  version: packageManifest.version,
  type: "effects",
  engines: { aburi: "*" },
  provides: {
    effects: [
      { id: REDIS_READ, description: "Redis keyspace read" },
      { id: REDIS_WRITE, description: "Redis keyspace write" },
    ],
    effectPrefixes: [],
    extKinds: [],
    extKindPrefixes: [],
    derivedByPrefixes: [EFFECTS_REDIS_DERIVED_BY_PREFIX],
    frameworks: [],
  },
}
