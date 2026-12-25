---
"@aburi/lang-go": patch
---

An import path through a module no longer names a package in a directory that has a `go.mod` of its own. `example.com/app/legacy/store` resolved into `legacy/store` although `legacy/go.mod` makes that directory another module, which the go tool does not find under `example.com/app`. The same holds where the `go.work` leaves the inner module out, or its `go.mod` does not parse.

A `replace` that names a directory of the workspace is followed. With `replace example.com/app/legacy => ./legacy` in the module's `go.mod`, in that of a module the `go.work` uses or in the `go.work` itself, `example.com/app/legacy/store` is the package at `legacy/store`, whatever path the `go.mod` there declares.

A method called on what a package's function gives back, `store.New().Save(v)`, now resolves to the method. It did only when a variable held the result.
