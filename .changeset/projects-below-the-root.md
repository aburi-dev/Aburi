---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/plugin-registry": minor
"@aburi/lang-go": minor
"@aburi/lang-python": minor
"@aburi/lang-rust": minor
"@aburi/cli": minor
---

Go modules, Cargo packages and Python projects are Components wherever in the repository they are. They were found only while the workspace root held a `go.mod`, a `Cargo.toml` or a `pyproject.toml`, so a Go service beside an npm workspace had Symbols in no Component, and two Poetry projects under `services/` were one Component named after the checkout. A Python project that belongs to no uv, Hatch or Poetry workspace is a Component too, under the manager `python`, where the root declares no Python project itself.

Where such a search is all that finds a Component, the workspace root is one as well if it holds source files of its own.

The files no Component holds are no longer passed over in silence. `aburi init` lists the plugins for their languages and names the files, `aburi scan` warns when no loaded plugin reads them, and so does `aburi doctor`, all from ten files of a language up.

A diff against a stored IR of such a repository reports the new Components as added once, with the Symbols moving into them. A config that lists `components[]` keeps its list, and a scan names each project the list leaves out.

For plugin authors: a `workspaceDetectors[]` entry may set `search: true` to be asked whatever the root holds, and `DetectedWorkspace.manifest` is optional, absent where no file declares the members. `UnreadLanguage.component` is `null` for the files no Component holds, and `@aburi/core` exports `languagesInNoComponent`.
