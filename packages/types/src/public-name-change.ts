import type { DiffResult, PublicNameChange } from "./generated/diff"
import type { ComponentId } from "./generated/ir"

/**
 * Whether what a package's importers can write changed: a name gone, led elsewhere, or given to a
 * Symbol the base held already. A name gained with its Symbol is that Symbol's addition, and one a
 * side could not read says nothing. The report heads the rest with it and `--fail-on api-changed`
 * counts them, so the two read it here.
 */
export function changesPublicApi(change: PublicNameChange): boolean {
  return change.newSymbols !== true && change.unread === undefined
}

/** A public name that changed, with the Component that exports it. */
export interface ComponentNameChange {
  readonly component: ComponentId
  readonly change: PublicNameChange
}

export function publicNameChanges(diff: DiffResult): ComponentNameChange[] {
  return diff.components.changed.flatMap(({ after, delta }) =>
    (delta.publicNames ?? []).map((change) => ({ component: after.id, change })),
  )
}
