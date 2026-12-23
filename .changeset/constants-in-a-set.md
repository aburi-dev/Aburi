---
"@aburi/lang-typescript": minor
"@aburi/lang-python": minor
"@aburi/lang-rust": minor
---

The literal a constant hands to a collection's constructor is read as the constant's value. `export const ADMIN_ROLES = new Set(["owner"])` gained `"guest"`, or `Object.freeze({ attempts: 3 })` became `attempts: 0`, as a syntax-only change, where the same edit to a plain array or object is a logic change that `--fail-on logic-changed` stops at.

- TypeScript: `new Set`, `new Map`, `new WeakSet` and `new WeakMap` of an array give one `value` rule per element, so an entry added at the end of a long table is read too. `Object.freeze` gives the rules its argument would without it, at any depth, and an object entry such as `roles: new Set(["admin"])` is a value of its own.
- Python: `frozenset`, `set`, `list`, `tuple`, `dict`, `deque`, `OrderedDict` and `MappingProxyType` of a literal, by name or through their module (`collections.deque`), and `dict(a=1)` and `OrderedDict(a=1)`, give one per element, entry or keyword.
- Rust: `HashSet::from([…])` and the `from` of the other collections, in a `LazyLock` or out of one, give one per element.

An element that calls or holds a function is left out, and what any other call is handed (`createClient({ retries: 3 })`) is read as before, by `syntax` alone. The `logic` fingerprint of each such constant moves once.
