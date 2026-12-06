/**
 * The codes `@aburi/plugin-registry`'s input guards raise when a language plugin's output breaks
 * the contract an effect plugin reads it under. They are matched by code, not by class, as two
 * copies of the registry would not share one.
 */
export const PLUGIN_INPUT_ERROR_CODES = [
  /** `CallCandidate.target` is empty or has an empty segment. */
  "unnormalized-callee",
  /** `ImportEdge.source` is empty. */
  "unnormalized-import-source",
  /** An `ImportEdge.symbols` entry has an empty half. */
  "unnormalized-import-binding",
  /** `ImportEdge.namespaceBinding` is empty. */
  "unnormalized-namespace-binding",
] as const

export type PluginInputErrorCode = (typeof PLUGIN_INPUT_ERROR_CODES)[number]
