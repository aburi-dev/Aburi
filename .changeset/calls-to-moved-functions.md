---
"@aburi/diff": minor
"@aburi/core": minor
---

A call to a function that moved file or was renamed in the same change is no longer reported as changed in its caller. The callee's new id read as a new resolution, so an untouched call was written as `# now resolves to reasonOf`, or as removed and added where its line had moved or it was written with the new name, a function's call to itself included. An effect propagated from such a function reads the same way. `symbolIdParts` of `@aburi/core` splits a Symbol id, and `computeSymbolDelta` takes the ids the pairing gave as an optional fourth argument.
