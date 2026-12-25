---
"@aburi/lang-go": patch
---

An import path through a module no longer names a package in a directory that has a `go.mod` of its own. `example.com/app/legacy/store` resolved into `legacy/store` although `legacy/go.mod` makes that directory another module, which the go tool does not find under `example.com/app`. The same holds where the `go.work` leaves the inner module out, or its `go.mod` does not parse.

A method called on what a package's function gives back, `store.New().Save(v)`, now resolves to the method. It did only when a variable held the result.
