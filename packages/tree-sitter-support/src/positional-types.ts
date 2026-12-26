import type { Signature } from "@aburi/types"

/** A type a signature writes, and how it reads without the parameter names nothing compares. */
export type PositionalType = NonNullable<Signature["positionalTypes"]>[number]

/** The field a signature says its `types` with, each text once and only where the two differ. */
export function positionalTypesOf(
  types: readonly PositionalType[],
): Pick<Signature, "positionalTypes"> {
  const differing = new Map(
    types.filter(({ type, positional }) => type !== positional).map((entry) => [entry.type, entry]),
  )
  return differing.size === 0 ? {} : { positionalTypes: [...differing.values()] }
}
