---
"@aburi/lang-typescript": patch
---

Parentheses a formatter takes off a type or a type assertion no longer read as an API or a logic change. Prettier and Biome write `x: (Id | null)` as `x: Id | null`, `Array<(A | B)>` as `Array<A | B>`, `(keyof T) | null` as `keyof T | null` and `<any>(x)` as `<any>x`, and only the parentheses around a name or another type that binds tighter than any operator were left out, so such a run moved `api`, `shape`, `logic` or `syntax`. A type is now recorded without the parentheses its position does not need, and with the ones formatters add to spell out a grouping (`A & B | C` as `(A & B) | C`, `typeof x[]` as `(typeof x)[]`, `A | infer U extends B` as `A | (infer U extends B)`), so either spelling records one text.

The `api`, `shape`, `logic` and `syntax` fingerprints of a Symbol whose types or assertions are written this way move once. So does the `syntax` of one that writes `readonly A[] | B`, whose `readonly` the parser placed over the whole union.
