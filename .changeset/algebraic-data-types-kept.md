---
"@aburi/core": minor
---

Keep a `type` or `interface` Symbol whose `extKind` lies under `fp:adt:` instead of dropping it as `type alias` or `interface (data model)`. An algebraic data type's variants are the constructors its values are built with, and a language plugin lists them in its `signature.outputs`, so adding, renaming or removing a variant now moves the api fingerprint instead of hashing to the fixed one. Every other drop rule still applies to such a Symbol, the re-export rule included. No first-party plugin emits `fp:adt` yet, so no IR it writes changes.
