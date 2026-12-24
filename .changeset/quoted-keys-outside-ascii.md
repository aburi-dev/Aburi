---
"@aburi/lang-typescript": patch
---

Taking the quotes off a key that needs none no longer reads as a change when the key is outside ASCII. Prettier and Biome write `{ "名前": 1, "ä": 2 }` as `{ 名前: 1, ä: 2 }`, and since only an ASCII name was read as one that needs no quotes, a formatter run moved `logic`, `syntax` and `shape` and tripped `--fail-on logic-changed`. A quoted key is now read bare by the rule a Symbol's own name follows.

The `logic`, `syntax` and `shape` fingerprints of a Symbol that quotes such a key move once.
