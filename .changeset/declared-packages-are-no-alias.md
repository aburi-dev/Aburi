---
"@aburi/core": minor
---

A scan no longer warns that a specifier "maps to no file the scan read" when a `package.json` at or above the importing file declares the package, or the specifier is a Node.js builtin. The warning is for a path alias the scan cannot read, but any project with its own `Logger` or `Client` that also imports one from a declared package got it on every scan.

`resolveCallGraph` takes the test as `isKnownPackage`, and leaves the packages it names out of `foreignNamesakes`.
