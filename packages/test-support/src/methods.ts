/**
 * The public methods an object has, on itself and up its prototype chain to `stop`: each property
 * that holds a function, but `constructor` and a name that starts with `_`. A getter is not called.
 */
export function methodsOf(value: object, stop: object | null = Object.prototype): string[] {
  const names = new Set<string>()
  for (let at: object | null = value; at !== null && at !== stop; at = Object.getPrototypeOf(at)) {
    for (const name of Object.getOwnPropertyNames(at)) {
      if (name === "constructor" || name.startsWith("_")) continue
      if (typeof Object.getOwnPropertyDescriptor(at, name)?.value === "function") names.add(name)
    }
  }
  return [...names]
}
