---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/lang-typescript": minor
"@aburi/cli": minor
---

A name a package's entry point stops exporting is an API change. `export { save, load } from "./db"` that lost `load`, an `export *` removed and a re-export pointed at another file's function each left an empty report and passed `--fail-on api-changed`, because the functions themselves had not changed. The report now lists them under **📤 Package exports**, its Summary and the line on stdout count them (`· 1 package export changed`), and `api-changed` stops on them, naming the export and what became of it.

The IR records what each entry point exports in the optional `components[].publicModules`: every name, its re-exports followed, with the Symbols, the package or the file it leads to. The diff compares them in `components.changed[].delta.publicNames`. A name gained together with the new Symbol it leads to is listed and not counted, and neither is one that may come through a file a side could not parse. An entry point that is deleted loses every name it exported. A base IR stored by an earlier version has no `publicModules`, so against one the exports are not compared.

A `publicApi` read from `package.json` now says what `exports` says: the `*` of a subpath pattern crosses slashes (`./src/*.ts` is written `src/**/*.ts`), and a file a `null` keeps private is taken out by a `!` entry. A `!` entry of a configured `publicApi` does the same, where it made every other file in the workspace public. The first diff against an IR an earlier version stored lists the rewritten entries as a change of the component.

`ImportEdge` gains `typeReexports` and `typeReexportsAll`, and `ParseResult` gains `exportedNames`, all optional and set by lang-typescript: what a module exports as a type alone, and the names it exports a value under that no Symbol stands for.
