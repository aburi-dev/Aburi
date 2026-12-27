---
"@aburi/lang-python": minor
"@aburi/types": minor
"@aburi/plugin-registry": minor
"@aburi/core": minor
"@aburi/lang-go": minor
"@aburi/lang-rust": minor
"@aburi/cli": minor
---

`aburi init` no longer writes a config its own scan warns about. It recorded `fastapi`, `gin` or `axum` for a project in another language, and `aburi scan` then said that the value names nothing. A language plugin's workspace detector now lists the frameworks it can record in its manifest (`provides.workspaceDetectors[].frameworks`), and those count as known.

A Python project whose `pyproject.toml` is at the root of the workspace is now detected like one below it: its Component is named by `project.name` and records the project's frameworks. It used to be named after the directory and record none, so the ids of its Component change once. What a `pyproject.toml` declares does not keep a framework plugin from the TypeScript files beside it: a server that imports Express is read as one whether or not the project also names `fastapi`.
