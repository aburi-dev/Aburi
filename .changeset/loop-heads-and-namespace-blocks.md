---
"@aburi/lang-typescript": patch
---

A name is read off the declaration it means in two more places. `for (row of rows)` assigns a `row` declared around the loop, where it was read as declaring one of its own, so a call through `row` in the loop reads the type `let row = new Row()` gives it. And a block of a namespace sees what the namespace's other blocks in the file export: `new Foo()` in one `namespace N` beside another that exports a class `Foo` is `N.Foo`'s and no longer read as an instance of a `Foo` the module declares.
