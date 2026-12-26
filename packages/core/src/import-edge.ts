import type { Decorator, ImportBinding, ImportEdge } from "@aburi/types"

export type { ImportBinding }

export const DEFAULT_EXPORT_NAME = "default"

// TypeScript's own name for the value `export =` makes the module: no identifier can spell it.
export const EXPORT_ASSIGNMENT_NAME = "export="

export function splitAliasedImportName(raw: string): ImportBinding {
  const marker = " as "
  const idx = raw.indexOf(marker)
  if (idx < 0) {
    const only = raw.trim()
    return { imported: only, local: only }
  }
  const imported = raw.slice(0, idx).trim()
  const local = raw.slice(idx + marker.length).trim()
  return { imported, local }
}

/** Whether a static edge binds `local`: as a named or default import's name, or a whole module's. */
export function importBindsLocal(edge: ImportEdge, local: string): boolean {
  if (edge.dynamic) return false
  if (edge.symbols === "*") return edge.namespaceBinding?.split(".")[0] === local
  return edge.symbols.some((raw) => splitAliasedImportName(raw).local === local)
}

/**
 * For a whole-module edge, the segments of a dotted path read past its binding, none for the
 * binding itself; null where the path does not start with the binding. A binding of several
 * segments, as Python's `import a.b` writes, is reached through the local its first one binds.
 */
export function pastNamespaceBinding(
  edge: ImportEdge,
  segments: readonly string[],
): readonly string[] | null {
  if (edge.symbols !== "*" || edge.namespaceBinding === undefined) return null
  const bound = edge.namespaceBinding.split(".")
  if (bound.length > segments.length) return null
  if (bound.some((segment, index) => segments[index] !== segment)) return null
  return segments.slice(bound.length)
}

// A file's edges are asked again for each call of each Symbol of the file.
const seenByFile = new WeakMap<readonly ImportEdge[], Map<string, readonly ImportEdge[]>>()

/**
 * The edges a Symbol's code reads, given every edge of its file: those binding for the whole
 * module, less the names its own imports bind again, and those binding in the Symbol itself
 * (`ImportEdge.bindsIn`).
 */
export function importsSeenBy(edges: readonly ImportEdge[], symbol: string): readonly ImportEdge[] {
  if (!edges.some((edge) => edge.bindsIn !== undefined)) return edges
  let seen = seenByFile.get(edges)
  if (seen === undefined) {
    seen = new Map()
    seenByFile.set(edges, seen)
  }
  let read = seen.get(symbol)
  if (read === undefined) {
    const hidden = new Set(
      edges.filter((edge) => edge.bindsIn === symbol).flatMap((edge) => localsBoundBy(edge)),
    )
    read = edges.flatMap((edge): ImportEdge[] => {
      if (edge.bindsIn !== undefined) return edge.bindsIn === symbol ? [edge] : []
      return [hidden.size === 0 ? edge : withoutBindings(edge, hidden)]
    })
    seen.set(symbol, read)
  }
  return read
}

function localsBoundBy(edge: ImportEdge): string[] {
  if (edge.dynamic) return []
  if (edge.symbols === "*") {
    const local = edge.namespaceBinding?.split(".")[0]
    return local === undefined ? [] : [local]
  }
  return edge.symbols.map((raw) => splitAliasedImportName(raw).local)
}

/**
 * The edge as it reads where it binds none of `hidden`, which another binding takes: still an import
 * of its module.
 */
export function withoutBindings(edge: ImportEdge, hidden: ReadonlySet<string>): ImportEdge {
  if (edge.dynamic) return edge
  if (edge.symbols === "*") {
    const local = edge.namespaceBinding?.split(".")[0]
    if (local === undefined || !hidden.has(local)) return edge
    const { namespaceBinding: _hidden, typeOnlyLocals: _typeOnly, ...rest } = edge
    return rest
  }
  const symbols = edge.symbols.filter((raw) => !hidden.has(splitAliasedImportName(raw).local))
  if (symbols.length === edge.symbols.length) return edge
  const typeOnlyLocals = edge.typeOnlyLocals?.filter((local) => !hidden.has(local))
  const { typeOnlyLocals: _hidden, ...rest } = edge
  return typeOnlyLocals === undefined || typeOnlyLocals.length === 0
    ? { ...rest, symbols }
    : { ...rest, symbols, typeOnlyLocals }
}

export function reexportsAny(edge: ImportEdge): boolean {
  return edge.reexportsAll === true || (edge.reexports?.length ?? 0) > 0
}

/** `reexportsAny` for what is exported as a type alone, which no value of the edge's module is. */
export function reexportsAnyType(edge: ImportEdge): boolean {
  return edge.typeReexportsAll === true || (edge.typeReexports?.length ?? 0) > 0
}

export interface DecoratorReference {
  /** The local the decorator is read through: its name, or its receiver's first segment. */
  readonly head: string
  /** The name it reads from the module `head` binds, when `head` binds a whole module. */
  readonly member: string
}

/** One reading for the core, which follows the name, and the framework plugins, which grade it. */
export function decoratorReference(
  decorator: Pick<Decorator, "name" | "qualifier">,
): DecoratorReference {
  if (decorator.qualifier === undefined) return { head: decorator.name, member: decorator.name }
  const [head = decorator.qualifier, member = decorator.name] = decorator.qualifier.split(".")
  return { head, member }
}
