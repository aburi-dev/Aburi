---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/plugin-registry": minor
"@aburi/lang-go": minor
"@aburi/lang-python": minor
"@aburi/lang-rust": minor
"@aburi/cli": minor
---

Go modules and Cargo packages are Components wherever in the repository they are, unless a `go.work` or a Cargo workspace at the root says which are, and so are Python projects below a root that declares none. They were found only while the workspace root held a `go.mod`, a `Cargo.toml` or a `pyproject.toml`, so a Go service beside an npm workspace had Symbols in no Component, and two Poetry projects under `services/` were one Component named after the checkout. A Python project that belongs to no uv, Hatch or Poetry workspace is a Component too, under the manager `python`, where the root declares neither a Python project nor a uv or Hatch workspace. A `go.mod` below the root that does not parse is passed over with a warning, where it used to end the scan.

Where such a search is all that finds a Component, the workspace root is one as well if it holds source files of its own.

The files no Component holds are no longer passed over in silence. `aburi init` lists the plugins for their languages and says how many files of each there are, `aburi scan` warns when no loaded plugin reads them, and so does `aburi doctor`. Each speaks of a language with at least ten files, and at least 5% of those in no Component.

A diff against a stored IR of such a repository reports the new Components as added once, with the Symbols moving into them. A config that lists `components[]` keeps its list, and a scan names each project the list leaves out.

For plugin authors: a `workspaceDetectors[]` entry may set `search: true` to be asked whatever the root holds, and `DetectedWorkspace` is a union: a `DeclaredWorkspace`, with the `manifest` that declares its members, or a `SearchedWorkspace`, with neither `manifest` nor `patterns`. `UnreadLanguage.component` is `null` for the files no Component holds, and `@aburi/core` exports `languagesInNoComponent`.
