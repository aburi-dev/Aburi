import type { DeclinedCall, PublicName, ShapeMember } from "@aburi/types"

export function compareCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function compareBy<T>(key: (value: T) => string): (a: T, b: T) => number {
  return (a, b) => compareCodeUnit(key(a), key(b))
}

export function stringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

export function compareDeclinedCalls(a: DeclinedCall, b: DeclinedCall): number {
  return (
    compareCodeUnit(a.symbolId, b.symbolId) ||
    a.line - b.line ||
    compareCodeUnit(a.target, b.target) ||
    compareCodeUnit(a.plugin, b.plugin)
  )
}

export function compareShapeMembers(a: ShapeMember, b: ShapeMember): number {
  return compareCodeUnit(a.name, b.name) || compareCodeUnit(a.text, b.text)
}

// Several `*` can stand side by side, one for each module the scan did not read.
export function comparePublicNames(a: PublicName, b: PublicName): number {
  return (
    compareCodeUnit(a.name, b.name) ||
    compareCodeUnit(a.package ?? "", b.package ?? "") ||
    compareCodeUnit(a.file ?? "", b.file ?? "")
  )
}
