import type { Symbol as IRSymbol, SymbolChange, SymbolId } from "@aburi/types"
import { servesOtherRoutes } from "./routes"

export type SymbolStatus = "unchanged" | "moved" | "changed" | "moved+changed" | "dropped-toggled"

export function classifyStatus(base: IRSymbol, head: IRSymbol): SymbolStatus {
  if (base.dropped !== head.dropped) return "dropped-toggled"
  const pathChanged = isMoved(base, head)
  const contentChanged =
    routesChanged(base, head) ||
    base.fingerprint.api !== head.fingerprint.api ||
    base.fingerprint.logic !== head.fingerprint.logic ||
    base.fingerprint.syntax !== head.fingerprint.syntax ||
    shapeChanged(base, head) ||
    confidenceChanged(base, head)
  if (pathChanged && contentChanged) return "moved+changed"
  if (pathChanged) return "moved"
  if (contentChanged) return "changed"
  return "unchanged"
}

function isMoved(base: IRSymbol, head: IRSymbol): boolean {
  return base.source.file !== head.source.file || base.id !== head.id
}

/**
 * Whether the pair's move is what gives it other endpoints. Those of a pair that stayed put change
 * only with the mount or the controller above it, which is a change of its own.
 */
export function routesChanged(base: IRSymbol, head: IRSymbol): boolean {
  return isMoved(base, head) && servesOtherRoutes(base, head)
}

export function shapeChanged(base: IRSymbol, head: IRSymbol): boolean {
  return (base.fingerprint.shape ?? null) !== (head.fingerprint.shape ?? null)
}

/** Of a pair dropped on both sides, a reviewer is asked to read the members alone. */
export function confidenceChanged(base: IRSymbol, head: IRSymbol): boolean {
  return !head.dropped && base.confidence !== head.confidence
}

export function componentChanged(base: IRSymbol, head: IRSymbol): boolean {
  return (base.component ?? null) !== (head.component ?? null)
}

export type DropDirection = "to-dropped" | "to-kept"

export function dropDirection(head: IRSymbol): DropDirection {
  return head.dropped ? "to-dropped" : "to-kept"
}

export function headIdsByBaseId(changes: readonly SymbolChange[]): ReadonlyMap<SymbolId, SymbolId> {
  const out = new Map<SymbolId, SymbolId>()
  for (const change of changes) {
    if ("before" in change) out.set(change.before.id, change.after.id)
  }
  return out
}
