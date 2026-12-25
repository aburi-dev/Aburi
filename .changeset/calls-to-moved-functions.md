---
"@aburi/diff": minor
---

A call to a function that moved file or was renamed in the same change is no longer reported as changed in its caller. The callee's new id read as a new resolution, so an untouched call was written as `# now resolves to reasonOf`, or as removed and added where its line had moved, a function's call to itself included. An effect propagated from such a function reads the same way. `computeSymbolDelta` takes the ids the pairing gave as an optional fourth argument.
