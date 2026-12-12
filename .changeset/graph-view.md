---
"@aburi/graph-view": minor
"@aburi/cli": minor
"@aburi/types": minor
---

Add the graph view. `aburi scan --graph` and `aburi diff --graph` write `graph/` into the output
directory: static files a browser opens from disk, with no server and no network request. It draws
the Component graph with the effects each Component's Symbols perform, lists a Component's
boundaries with every effect each reaches, walks a Symbol's callers and calls a level at a time,
traces an effect from a route down to the code that performs it, and searches Symbols by name.
The view of a diff marks each change on its Symbol with the lines `diff.md` gives it, and lists
the Slices and the removed Symbols. Symbols load a Component at a time, so a large workspace opens
as fast as a small one.

`@aburi/graph-view` is the new package that writes it. `@aburi/types` exports `headSymbolOf`, the
Symbol a change leaves in the head.
