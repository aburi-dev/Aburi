---
"@aburi/core": minor
"@aburi/lang-typescript": minor
"@aburi/types": minor
---

A call into a workspace package by its name now reaches the package's sources when its manifest
names only built output the scan does not read (`"exports": "./dist/index.mjs"`). The scan follows
each such file to the source it is built from: first the one the language plugin's build
configuration says, through the new optional `ImportResolver.sourcesOf`, which the TypeScript
plugin answers from the nearest config's `outDir`, `declarationDir` and `rootDir`; then, at
`medium` confidence, where such sources are commonly kept (`dist`, `build`, `lib` or `out`
replaced by `src`, then by the package's directory, a format directory such as `esm` dropped too,
the output's extension left for the probe). A call through a workspace package's name that still
reaches no file is bucketed `no-match` instead of `external`, so it stays in the census's
reachable rate. A Component's `publicApi` entry naming such a file is written as the source it is
built from, so `packages/core/dist/index.mjs` and `packages/core/dist/index.d.mts` become the one
entry `packages/core/src/index.ts`; a diff whose base IR an older version wrote reports that
Component's `publicApi` as changed once.
