import type { ImportEdge } from "./plugins"

/**
 * Whether `whole` is the submodule reading of a name `named` imports in the same statement, as
 * Python's `from a import b` writes `a` naming `b` and `a.b` bound whole to `b`: two static edges on
 * one line, the second binding the whole module to the `local` the first binds by name.
 */
export function isSubmoduleReading(whole: ImportEdge, named: ImportEdge, local: string): boolean {
  return (
    whole !== named &&
    whole.symbols === "*" &&
    named.symbols !== "*" &&
    !whole.dynamic &&
    !named.dynamic &&
    whole.line === named.line &&
    whole.namespaceBinding === local
  )
}
