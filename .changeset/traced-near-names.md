---
"@aburi/diff": minor
---

`aburi diff --log-level debug` says why two Symbols of one name were not paired when their signatures kept them apart: `diff/stage4: ts:src/a.ts#getUser and ts:src/b.ts#getUser are not paired: they scored 0.9, under 0.95`. Such a pair is reported as removed and added under one name, and nothing said why.
