---
"@aburi/lang-go": minor
---

A Go call that instantiates a generic function resolves whatever number of arguments it takes. `list.New[int]()` and `list.Of[int](1, 2)` were read as a call of an element, `list.New.<computed>`, so neither they nor the methods called on their results resolved; only a call with one argument did. A diff against a stored IR reports these calls, and the dependencies and effects they bring, as added once.

A name indexed by a value is an element's call even where the file does not declare the name: `handlers[i](x)`, with `handlers` in another file of the package, was read as the function `handlers` and is `handlers.<computed>`.
