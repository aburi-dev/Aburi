import {
  ABSTRACT_DECLARATION_DERIVED_BY,
  type Symbol as IRSymbol,
  type SymbolId,
  type SymbolKind,
} from "@aburi/types"
import type { ClassHeritages, DeclaredInterfaces } from "./call-site"
import { declaresKind } from "./declared-kinds"
import { compareBy } from "./order"

/** The kinds of declaration whose values a class's `implements` or an interface's `extends` can name. */
export const IMPLEMENTED_KINDS: ReadonlySet<SymbolKind> = new Set(["interface", "type"])

/**
 * The kinds whose own declaration lists what a value of them is called with. An enum implements a
 * trait as a class implements an interface, and is extended by nothing.
 */
export const VALUE_KINDS: ReadonlySet<SymbolKind> = new Set(["class", "enum"])

export interface ImplementerSources {
  /** Every Symbol, kept or dropped, by id. */
  readonly allById: ReadonlyMap<SymbolId, IRSymbol>
  readonly declaredInterfaces: DeclaredInterfaces
  readonly classHeritages: ClassHeritages
  /** The class, interface or type alias a name binds to where the declaration is written. */
  readonly bindType: (declaration: IRSymbol, name: string) => IRSymbol | null
  /** The class a class's `extends` binds to where the class is written. */
  readonly superclassOf: (owner: IRSymbol) => IRSymbol | null
}

/**
 * The classes each interface or type alias is implemented by: those whose `implements` names it or
 * an interface that extends it, and every class that extends one of those; and the classes that
 * extend each class.
 */
export class Implementers {
  readonly #sources: ImplementerSources
  #naming: ReadonlyMap<SymbolId, readonly IRSymbol[]> | null = null
  #subclasses: ReadonlyMap<SymbolId, readonly IRSymbol[]> | null = null
  readonly #answers = new Map<SymbolId, readonly IRSymbol[]>()

  constructor(sources: ImplementerSources) {
    this.#sources = sources
  }

  /** In Symbol id order. */
  of(type: IRSymbol): readonly IRSymbol[] {
    const known = this.#answers.get(type.id)
    if (known !== undefined) return known
    const naming = this.#namingIndex()
    const classes = new Map<SymbolId, IRSymbol>()
    // Interfaces extending one another in a cycle end the walk where it would come round again.
    const seen = new Set<SymbolId>([type.id])
    const pending = [type]
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      for (const declaration of naming.get(next.id) ?? []) {
        if (declaresKind(declaration, VALUE_KINDS)) this.#addWithSubclasses(declaration, classes)
        else if (!seen.has(declaration.id)) {
          seen.add(declaration.id)
          pending.push(declaration)
        }
      }
    }
    const answer = [...classes.values()].sort(compareBy((owner) => owner.id))
    this.#answers.set(type.id, answer)
    return answer
  }

  /** Every class that extends the class, directly or through another. */
  subclassesOf(owner: IRSymbol): readonly IRSymbol[] {
    const classes = new Map<SymbolId, IRSymbol>()
    this.#addWithSubclasses(owner, classes)
    classes.delete(owner.id)
    return [...classes.values()]
  }

  #addWithSubclasses(first: IRSymbol, classes: Map<SymbolId, IRSymbol>): void {
    const subclasses = this.#subclassIndex()
    const pending = [first]
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      if (classes.has(next.id)) continue
      classes.set(next.id, next)
      pending.push(...(subclasses.get(next.id) ?? []))
    }
  }

  // By interface or type alias id: the classes and interfaces whose heritage names it.
  #namingIndex(): ReadonlyMap<SymbolId, readonly IRSymbol[]> {
    if (this.#naming !== null) return this.#naming
    const { allById, declaredInterfaces, bindType } = this.#sources
    const naming = new Map<SymbolId, IRSymbol[]>()
    for (const [id, names] of declaredInterfaces) {
      const declaration = allById.get(id)
      if (declaration === undefined) continue
      for (const name of names) {
        const named = bindType(declaration, name)
        if (named === null || !declaresKind(named, IMPLEMENTED_KINDS)) continue
        const declarations = naming.get(named.id)
        if (declarations === undefined) naming.set(named.id, [declaration])
        else if (!declarations.includes(declaration)) declarations.push(declaration)
      }
    }
    this.#naming = naming
    return naming
  }

  // By class id: the classes whose `extends` binds to it.
  #subclassIndex(): ReadonlyMap<SymbolId, readonly IRSymbol[]> {
    if (this.#subclasses !== null) return this.#subclasses
    const { allById, classHeritages, superclassOf } = this.#sources
    const subclasses = new Map<SymbolId, IRSymbol[]>()
    for (const id of classHeritages.keys()) {
      const subclass = allById.get(id)
      const superclass = subclass === undefined ? null : superclassOf(subclass)
      if (subclass === undefined || superclass === null) continue
      const known = subclasses.get(superclass.id)
      if (known === undefined) subclasses.set(superclass.id, [subclass])
      else known.push(subclass)
    }
    this.#subclasses = subclasses
    return subclasses
  }
}

// An abstract member says only that a subclass implements it, so where another implementer reaches
// one that has a body, that one is what runs.
export function soleImplementation(members: readonly IRSymbol[]): IRSymbol | null {
  const concrete = members.filter(
    (member) => !member.derivedBy.includes(ABSTRACT_DECLARATION_DERIVED_BY),
  )
  const [only, ...others] = concrete.length > 0 ? concrete : members
  return only !== undefined && others.length === 0 ? only : null
}
