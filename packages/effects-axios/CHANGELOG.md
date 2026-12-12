# @aburi/effects-axios

## 0.1.0

### Minor Changes

- 491e976: New package `@aburi/effects-axios` classifies an axios request as `network.http` at `high`: a method of the default instance (`axios.get(…)`, `http.post(…)` after `import http from "axios"`) and a call of it (`axios(config)`, `axios(url, config)`), a method of an instance `axios.create(…)` makes, in the same module or in a workspace module it is imported from, of a receiver declared as `AxiosInstance`, `AxiosStatic` or `Axios`, and of `@nestjs/axios`'s `HttpService`. The receiver is placed by what the source says it is, never by its name. `derivedBy` is `effects-plugin:axios:<METHOD>:<url>`, spelled as `effects-fetch` spells a request; an instance's `baseURL` is not joined to the URL. `aburi init` now writes `effects-axios` for a workspace that depends on `axios` or `@nestjs/axios`.
  
  An effect plugin can now read what a name imported from a workspace module holds. `SymbolCandidate` gains `valueCall`, the call an unannotated `const` or a module's default export holds the result of, which `@aburi/lang-typescript` fills; `ImportEdge` gains `values`, which the scan fills, for each name a call's receiver imports, with the package export the declaring module's `valueType`, or else its `valueCall`, reaches (`ImportedValue`, `PackageReference`). The scan reads them only where a loaded effect plugin sets `readsImportedValues`, so a scan without one does the same work as before. `CallCandidate` gains `objectTemplateArgs`, the templates an object literal argument's members hold, which `@aburi/lang-typescript` fills. `@aburi/plugin-registry` adds `packagePathOf`, `packagePathOfReference` and `importedReceiverOf`, which read a name back to the package export it reaches, and `spelledArgument`, `spelledMember` and `capSpelling`, which spell a request's URL as `effects-fetch` does.
  
  `effects-fetch` spells its URL through those helpers, unchanged.

### Patch Changes

- 529253b: `@aburi/plugin-registry/plugin-input` exports `exportedNamesOf`, which reads a package path past CommonJS's module object (`["default", "Queue"]` as `["Queue"]`), and `headMayBeImported`, which tells whether a call's leading name can be one an import binds. `effects-axios` and `effects-typeorm` read their receivers through them, as they did before.
- Updated dependencies: `@aburi/plugin-registry@0.10.0`, `@aburi/types@0.11.0`
