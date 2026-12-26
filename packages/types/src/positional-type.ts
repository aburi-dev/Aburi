import type { Signature } from "./generated/ir"

/**
 * One of a signature's types as it is compared with another's: without the parameter names its
 * language does not compare, where the signature says how the type reads without them.
 */
export function typeByPosition(signature: Signature, type: string): string {
  return signature.positionalTypes?.find((entry) => entry.type === type)?.positional ?? type
}
