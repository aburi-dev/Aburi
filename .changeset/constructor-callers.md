---
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/types": minor
---

A changed constructor now says who builds its class. `new GitError(args)` resolves to the class, so the constructor's own entry read "**Callers**: none resolved" however many places built it, and the Slice View listed it among the standalone changes. Its callers and entry points are now read off its class as well as itself, and `slices[]` joins a changed constructor to the changed code that builds its class, which the Slice View draws one under the other.

`@aburi/types` exports `constructedClass`, the class a constructor's id is nested in, and `constructorsOf`, the constructors of a list of Symbols by the class each builds.
