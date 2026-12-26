# @aburi/effects-kysely

## 0.1.1

### Patch Changes

- 353b1ff: Every first-party plugin's manifest now carries the version of the package it ships in, where each said `0.0.0`. The IR's `generator.plugins[]`, `aburi vocab` and `aburi doctor` name the release that ran, and `aburi diff --base <ir> --head <ir>` warns when the two sides loaded different releases of a plugin, whose changed classification otherwise read as edits. A stored extraction cache is filled again once, since its entries are checked against the manifests.
  
  `defineEffectsManifest` of `@aburi/plugin-registry/plugin-input` takes the plugin's version as a required third argument, and `EffectsPluginManifest["version"]` is a `string`. A call without it is refused when the plugin loads.
- Updated dependencies: `@aburi/plugin-registry@0.11.0`, `@aburi/types@0.12.0`

## 0.1.0

### Minor Changes

- 53b7d66: New package `@aburi/effects-kysely` classifies the statements Kysely builds: `selectFrom` and `selectNoFrom` as `db.read`; `insertInto`, `updateTable`, `deleteFrom`, `replaceInto` and `mergeInto` as `db.write`; `transaction()` and `startTransaction()` as `db.transaction`; the schema module's changes and a `Migrator`'s runs as `db.migration`. Each statement is one effect, at the call that opens its builder, read past `with`, `withSchema` and the other calls that hand the client on, with the table in `derivedBy` (`effects-plugin:kysely:write:person`); the statement a CTE's callback builds is one of its own. A client is placed by a type `kysely` exports, by what the module it is imported from makes (`export const db = new Kysely<DB>(…)`, whatever the name), or by its name, and a transaction only so, since other libraries open theirs with no argument too. Raw SQL the `sql` tag or `sql.raw` runs or compiles in place, and a `CompiledQuery.raw`, is read by its first keyword, past quoted text and `$$` bodies, and a statement the text does not settle, or one run off a `const`, is declined as `effects-plugin:kysely:raw-sql`. `aburi init` now writes it for a workspace that depends on `kysely`.
  
  `@aburi/lang-typescript` hands a tagged template's tag the arguments JavaScript does: the template's strings, then each substitution's value. `` sql`select 1` `` is one argument whose `literalArgs` entry is `"select 1"`, where it was counted by the template's pieces with no text.
  
  `@aburi/plugin-registry` exports `fileImportGate`, `importGate` answered by the file's imports whole, for a call whose leading name a scope inside the module declares and so no import binds.

### Patch Changes

- Updated dependencies: `@aburi/plugin-registry@0.10.0`, `@aburi/types@0.11.0`
