import type { ImportEdge } from "@aburi/types"
import type { SpecifierTarget } from "./callgraph-specifier"
import { reexportsAny } from "./import-edge"

export interface ImportReachSources {
  readonly importsByFile: ReadonlyMap<string, readonly ImportEdge[]>
  readonly targetOf: (language: string, file: string, specifier: string) => SpecifierTarget | null
}

/**
 * Which modules a file's values can come from: its own, each its imports name, of any kind, and
 * those they re-export from through any chain of re-exports, since a barrel hands on what they
 * declare. What a module hands on is walked once, for every file that imports it.
 */
export class ImportReach {
  readonly #sources: ImportReachSources
  readonly #imported = new Map<string, readonly string[]>()
  readonly #handedOn = new Map<string, ReadonlySet<string>>()
  // By the files asked about, then by module: whether it hands on one of them.
  readonly #answers = new WeakMap<ReadonlySet<string>, Map<string, boolean>>()

  constructor(sources: ImportReachSources) {
    this.#sources = sources
  }

  /** `files` is read by identity, so a set asked about again must not have changed. */
  reachesAny(language: string, file: string, files: ReadonlySet<string>): boolean {
    if (files.has(file)) return true
    return this.#importedBy(language, file).some((module) =>
      this.#handsOnAny(language, module, files),
    )
  }

  #handsOnAny(language: string, module: string, files: ReadonlySet<string>): boolean {
    let answers = this.#answers.get(files)
    if (answers === undefined) {
      answers = new Map()
      this.#answers.set(files, answers)
    }
    const key = `${language}\0${module}`
    let answer = answers.get(key)
    if (answer === undefined) {
      answer = haveOneInCommon(files, this.#handedOnBy(language, module))
      answers.set(key, answer)
    }
    return answer
  }

  #importedBy(language: string, file: string): readonly string[] {
    const key = `${language}\0${file}`
    let imported = this.#imported.get(key)
    if (imported === undefined) {
      const edges = this.#sources.importsByFile.get(file) ?? []
      imported = this.#targetsOf(language, file, edges)
      this.#imported.set(key, imported)
    }
    return imported
  }

  #handedOnBy(language: string, module: string): ReadonlySet<string> {
    const key = `${language}\0${module}`
    const known = this.#handedOn.get(key)
    if (known !== undefined) return known
    const reached = new Set([module])
    // A set's iteration takes in what is added to it on the way.
    for (const from of reached) {
      const edges = this.#sources.importsByFile.get(from)?.filter(reexportsAny) ?? []
      for (const target of this.#targetsOf(language, from, edges)) reached.add(target)
    }
    this.#handedOn.set(key, reached)
    return reached
  }

  #targetsOf(language: string, file: string, edges: readonly ImportEdge[]): readonly string[] {
    const targets = edges.flatMap(
      (edge) => this.#sources.targetOf(language, file, edge.source)?.file ?? [],
    )
    return [...new Set(targets)]
  }
}

function haveOneInCommon(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  const [fewer, more] = a.size <= b.size ? [a, b] : [b, a]
  for (const value of fewer) if (more.has(value)) return true
  return false
}
