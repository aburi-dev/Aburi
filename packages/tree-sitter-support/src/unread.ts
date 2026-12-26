/**
 * What a walk has yet to read. Iterating takes the next until none is left, and what is added on
 * the way is read, in the order given, before what was waiting: a depth-first walk in source order
 * that no depth of nesting overflows.
 */
export class Unread<T extends {}> implements Iterable<T> {
  readonly #waiting: T[] = []

  constructor(first: readonly T[]) {
    this.add(first)
  }

  add(items: readonly T[]): void {
    for (let at = items.length - 1; at >= 0; at--) {
      const item = items[at]
      if (item !== undefined) this.#waiting.push(item)
    }
  }

  [Symbol.iterator](): Iterator<T> {
    return {
      next: () => {
        const value = this.#waiting.pop()
        return value === undefined ? { done: true, value } : { done: false, value }
      },
    }
  }
}
