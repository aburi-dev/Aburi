import { AsyncLocalStorage } from "node:async_hooks"
import type { ModuleLayout } from "@aburi/types"
import type { ExtractionEvent } from "./extraction-events"

/** What the import resolver answered: the paths it gave, or what it threw. */
export type ResolverAnswer = readonly string[] | { readonly fault: string }

/**
 * Something a file's extraction learned from outside the file: what a later scan has to find again
 * before it can take that extraction from the cache instead of running it.
 */
export type CacheFact =
  /** A workspace module's content digest; null where it is not a file the scan can read. */
  | { readonly kind: "source"; readonly path: string; readonly digest: string | null }
  /**
   * The discovered file a specifier written in a directory leads to, or null for none, probed with
   * `layout`, absent for the ECMAScript one.
   */
  | {
      readonly kind: "probe"
      readonly from: string
      readonly specifier: string
      readonly layout?: ModuleLayout
      readonly found: string | null
    }
  /** Whether a language's import resolver was created, and what creating it said. */
  | { readonly kind: "resolver"; readonly plugin: string; readonly created: string }
  /** What the import resolver of the file's language maps a specifier written in it to. */
  | {
      readonly kind: "resolve"
      readonly from: string
      readonly specifier: string
      readonly answer: ResolverAnswer
    }
  /** The sources the import resolver gives for a package's built output. */
  | {
      readonly kind: "sources"
      readonly plugin: string
      readonly output: string
      readonly answer: ResolverAnswer
    }
  /** Whether a `package.json` at or above a file depends on a package outside the workspace. */
  | {
      readonly kind: "dependency"
      readonly from: string
      readonly name: string
      readonly declared: boolean
    }

function factKey(fact: CacheFact): string {
  switch (fact.kind) {
    case "source":
      return JSON.stringify([fact.kind, fact.path])
    case "probe":
      return JSON.stringify([fact.kind, fact.from, fact.specifier, fact.layout ?? null])
    case "resolver":
      return JSON.stringify([fact.kind, fact.plugin])
    case "resolve":
      return JSON.stringify([fact.kind, fact.from, fact.specifier])
    case "sources":
      return JSON.stringify([fact.kind, fact.plugin, fact.output])
    case "dependency":
      return JSON.stringify([fact.kind, fact.from, fact.name])
  }
}

/** Where what a computation learns and says goes. */
interface Sink {
  learn(fact: CacheFact): void
  record(event: ExtractionEvent): void
}

/**
 * What one computation learned and said. A computation whose answer is remembered keeps its own,
 * so every later reader of the answer learns and says it too, as it would had it run first. An
 * event reaches a record once however many answers that carry it are read.
 */
export class Learned implements Sink {
  readonly #facts = new Map<string, CacheFact>()
  readonly #said = new Set<ExtractionEvent>()
  readonly #forward: ((event: ExtractionEvent) => void) | null

  /** `forward` takes the events in place of this record, so they keep their place among others. */
  constructor(forward: ((event: ExtractionEvent) => void) | null = null) {
    this.#forward = forward
  }

  get facts(): readonly CacheFact[] {
    return [...this.#facts.values()]
  }

  /** In the order they were said; empty where they were forwarded. */
  get events(): readonly ExtractionEvent[] {
    return this.#forward === null ? [...this.#said] : []
  }

  learn(fact: CacheFact): void {
    this.#facts.set(factKey(fact), fact)
  }

  record(event: ExtractionEvent): void {
    if (this.#said.has(event)) return
    this.#said.add(event)
    this.#forward?.(event)
  }

  passOn(to: Sink): void {
    for (const fact of this.#facts.values()) to.learn(fact)
    for (const event of this.#said) to.record(event)
  }
}

/** Which record the computation running now learns into: async work carries it across awaits. */
export class Learning {
  readonly #current = new AsyncLocalStorage<Sink>()
  readonly #outside: Sink

  /** `outside` takes what is learned and said where no computation has set a record of its own. */
  constructor(outside: Sink) {
    this.#outside = outside
  }

  get sink(): Sink {
    return this.#current.getStore() ?? this.#outside
  }

  within<T>(sink: Sink, run: () => T): T {
    return this.#current.run(sink, run)
  }
}

type Settled<V> = { readonly learned: Learned } & (
  | { readonly ok: true; readonly value: V }
  | { readonly ok: false; readonly error: unknown }
)

/** One computation per key, as `AsyncMemo` runs it, whose readers each learn what it learned. */
export class LearningMemo<K, V> {
  readonly #entries = new Map<K, Promise<Settled<V>>>()
  readonly #learning: Learning

  constructor(learning: Learning) {
    this.#learning = learning
  }

  async get(key: K, compute: () => Promise<V>): Promise<V> {
    let entry = this.#entries.get(key)
    if (entry === undefined) {
      const learned = new Learned()
      entry = this.#learning
        .within(learned, async () => compute())
        .then(
          (value): Settled<V> => ({ learned, ok: true, value }),
          (error: unknown): Settled<V> => ({ learned, ok: false, error }),
        )
      this.#entries.set(key, entry)
    }
    const settled = await entry
    settled.learned.passOn(this.#learning.sink)
    if (!settled.ok) throw settled.error
    return settled.value
  }

  prime(key: K, value: V, learned: Learned): void {
    if (!this.#entries.has(key)) {
      this.#entries.set(key, Promise.resolve({ learned, ok: true, value }))
    }
  }
}
