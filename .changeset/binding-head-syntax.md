---
"@aburi/core": minor
"@aburi/lang-typescript": patch
---

A binding holding a function now carries what it is declared with in its normalized string: its `let`, `const` or `var`, its type annotation, and the assertions its value is read through to the function (`as T`, `satisfies T`, `!`), the last also on a class field's or an object entry's function. The function's own signature reads none of these, so `export const h: (a: number) => number = (a) => …` → `(a: string) => number`, `(…) as ByNumber` → `as ByString` and `export let k` → `export const k` moved no fingerprint and the diff left them out. Each is now a syntax-only change. The keyword is what tells such a binding from a function declaration of its name, so rewriting `export function f() {…}` as `export const f = () => {…}` is now a syntax-only change too, which `--fail-on syntax-changed` counts. Every binding holding a function carries its keyword, so a stored IR reports each such binding as a syntax-only change once, as it does a field's or an object entry's function behind `as`, `satisfies` or `!`.

`@aburi/core` exports `VALUE_WRAPPER_TYPES`, the node types `unwrapValue` reads a value through, which lang-typescript reads a holder's assertions by.
