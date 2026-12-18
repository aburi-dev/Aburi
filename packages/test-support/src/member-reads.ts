export type MemberRead<T> = (instance: T, member: string, value: unknown) => void

/**
 * Runs `run` with every accessor and method `prototype` defines reporting to `onRead` the instance it
 * was called on, its name and what it gave back, so a test can count work rather than time it,
 * which would measure the machine as much as the code.
 */
export async function readingMembersOf<T extends object, R>(
  prototype: T,
  onRead: MemberRead<T>,
  run: () => Promise<R>,
): Promise<R> {
  const originals = Object.getOwnPropertyDescriptors(prototype)
  // A read the prototype makes inside another (a node's `text` reads its `endIndex`), or that
  // `onRead` makes of the instance it is handed, is not a read of the code under test.
  let depth = 0
  const read = (instance: T, member: string, take: () => unknown): unknown => {
    depth += 1
    let value: unknown
    try {
      value = take()
    } finally {
      depth -= 1
    }
    if (depth > 0) return value
    depth += 1
    try {
      onRead(instance, member, value)
    } finally {
      depth -= 1
    }
    return value
  }
  for (const [member, descriptor] of Object.entries(originals)) {
    if (member === "constructor") continue
    const get = descriptor.get
    const method: unknown = descriptor.value
    if (get !== undefined) {
      Object.defineProperty(prototype, member, {
        ...descriptor,
        get(this: T) {
          return read(this, member, () => get.call(this))
        },
      })
    } else if (typeof method === "function") {
      Object.defineProperty(prototype, member, {
        ...descriptor,
        value(this: T, ...args: unknown[]): unknown {
          return read(this, member, () => method.apply(this, args))
        },
      })
    }
  }
  try {
    return await run()
  } finally {
    for (const [member, descriptor] of Object.entries(originals)) {
      Object.defineProperty(prototype, member, descriptor)
    }
  }
}
