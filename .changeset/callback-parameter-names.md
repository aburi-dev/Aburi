---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/diff": minor
"@aburi/lang-typescript": minor
"@aburi/lang-go": minor
"@aburi/lang-rust": minor
---

Renaming a parameter inside a type no longer reads as an API change. `cb: (x: string) => void` → `cb: (item: string) => void`, a tuple's label, an index signature's key, a method's parameter in an object type, and a parameter a TypeScript return type reads by name (`(a: Pet): a is Cat` → `(pet: Pet): pet is Cat`) moved the `api` fingerprint and tripped `--fail-on api-changed`, although no caller can tell the two apart; in a parameter's type each is now a syntax-only change. Go's function types (`func(ctx context.Context) error`) and Rust's function pointers (`fn(id: i32) -> bool`) are read the same way.

A signature carries the reading the fingerprint hashes in a new optional field, `positionalTypes`: for each type that names a parameter, the `type` as recorded and the `positional` one without the names. `@aburi/types` exports `typeByPosition`, which gives it. The diff compares types by it when it pairs a renamed symbol by its signature and when it explains a logic change by a renamed parameter.

Compared with a stored IR, each symbol whose signature names a parameter in a type reports an API change once.
