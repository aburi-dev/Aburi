import type { VocabRegistry } from "@aburi/types"

/** A `VocabRegistry` that owns nothing, for suites whose code under test never consults it. */
export const noopRegistry: VocabRegistry = {
  findEffect: () => null,
  findExtKind: () => null,
  findFramework: () => null,
  findDerivedByOwner: () => null,
  isEffectOwnedBy: () => false,
  isExtKindOwnedBy: () => false,
  listEffects: () => [],
  listExtKinds: () => [],
  listFrameworks: () => [],
  listFrameworkDetection: () => [],
  listPlugins: () => [],
  isHint: () => false,
  isExitCall: () => false,
  assertEffectDeclared: () => {},
  assertExtKindDeclared: () => {},
  assertDerivedByDeclared: () => {},
}
