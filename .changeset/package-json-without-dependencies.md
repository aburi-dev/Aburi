---
"@aburi/types": minor
"@aburi/core": minor
---

A nested `package.json` that declares no dependency no longer decides which framework plugins read the files below it. One written only to set `"type": "commonjs"` recorded no framework, and an empty record asks every plugin, so in an Express API a function named `useSeed` below it was classified as a React hook. Its files now take the frameworks of the nearest `package.json` above it that declares a dependency. A plugin sees which one that is in the new `frameworksFrom` of `nearestPackage`.
