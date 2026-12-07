import type {
  InjectionToken,
  Symbol as IRSymbol,
  ProviderRegistration,
  SymbolId,
} from "@aburi/types"
import type { Providers } from "./call-site"
import { compareBy } from "./order"

export interface RegistrationSources {
  /** Every Symbol, kept or dropped, by id. */
  readonly allById: ReadonlyMap<SymbolId, IRSymbol>
  readonly providers: Providers
  /** The declaration of any kind, dropped or kept, a name binds to where the declaration is written. */
  readonly bindName: (declaration: IRSymbol, name: string) => IRSymbol | null
  readonly isTestFile: (file: string) => boolean
}

interface Registration {
  readonly module: IRSymbol
  readonly provides: ProviderRegistration["provides"]
}

/** What a dependency-injection container constructs for each token the workspace's modules register. */
export class ContainerRegistrations {
  readonly #sources: RegistrationSources
  #byToken: ReadonlyMap<string, readonly Registration[]> | null = null
  readonly #answers = new Map<string, readonly IRSymbol[] | null>()

  constructor(sources: RegistrationSources) {
    this.#sources = sources
  }

  /**
   * In Symbol id order: the classes the container constructs for the token as the declaration's
   * file writes it, or `null` where no module registers it or one hands what names no class.
   */
  classesFor(
    declaration: IRSymbol,
    token: InjectionToken,
    inTests: boolean,
  ): readonly IRSymbol[] | null {
    const key = this.#keyOf(declaration, token)
    if (key === null) return null
    const answerKey = `${inTests ? "tests" : "source"}\0${key}`
    const known = this.#answers.get(answerKey)
    if (known !== undefined) return known
    const classes = this.#gather(key, inTests, new Set())
    const answer =
      classes === null || classes.size === 0
        ? null
        : [...classes.values()].sort(compareBy((owner) => owner.id))
    this.#answers.set(answerKey, answer)
    return answer
  }

  // A token registered to another brings that one's registrations, and to one no module registers,
  // a registration the scan did not read; a chain of them that comes round again adds nothing
  // where it would.
  #gather(key: string, inTests: boolean, seen: Set<string>): Map<SymbolId, IRSymbol> | null {
    const classes = new Map<SymbolId, IRSymbol>()
    if (seen.has(key)) return classes
    seen.add(key)
    let registered = false
    for (const { module, provides } of this.#index().get(key) ?? []) {
      // A test's fake is registered for the tests alone.
      if (!inTests && this.#sources.isTestFile(module.source.file)) continue
      registered = true
      if (provides === null) return null
      if (provides.class !== undefined) {
        const bound = this.#sources.bindName(module, provides.class)
        if (bound?.kind !== "class") return null
        classes.set(bound.id, bound)
        continue
      }
      const aliased = this.#keyOf(module, provides.token)
      const reached = aliased === null ? null : this.#gather(aliased, inTests, seen)
      if (reached === null) return null
      for (const [id, owner] of reached) classes.set(id, owner)
    }
    return registered ? classes : null
  }

  #index(): ReadonlyMap<string, readonly Registration[]> {
    if (this.#byToken !== null) return this.#byToken
    const byToken = new Map<string, Registration[]>()
    for (const [moduleId, providers] of this.#sources.providers) {
      const module = this.#sources.allById.get(moduleId)
      if (module === undefined) continue
      for (const { token, provides } of providers) {
        const key = this.#keyOf(module, token)
        if (key === null) continue
        const registered = byToken.get(key)
        if (registered === undefined) byToken.set(key, [{ module, provides }])
        else registered.push({ module, provides })
      }
    }
    this.#byToken = byToken
    return byToken
  }

  // A string is compared by its value, and a name by the declaration it binds to, so two files
  // that import one constant under different names register and inject the same token.
  #keyOf(declaration: IRSymbol, token: InjectionToken): string | null {
    if (token.literal !== undefined) return `literal\0${token.literal}`
    const bound = this.#sources.bindName(declaration, token.name)
    return bound === null ? null : `symbol\0${bound.id}`
  }
}
