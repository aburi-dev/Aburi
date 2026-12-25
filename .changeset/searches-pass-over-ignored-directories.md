---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/cli": minor
"@aburi/lang-rust": minor
"@aburi/lang-go": minor
"@aburi/lang-python": minor
---

A project the scan searches the tree for is no Component when it sits in a directory `ignore` names. With `vendor/**` in `ignore`, as the guide recommends for third-party code a repository commits, every crate under `vendor/` was still a Component of its own, holding no Symbol and read as TypeScript. The nx, Cargo, Go and Python searches now pass over the directories `ignore` names, as they pass over what `.gitignore` excludes. A member that a manifest declares stays one, and a pattern that names files, such as `**/*.toml`, leaves out no project.

`@aburi/types` adds `configIgnore` to `WorkspaceDetectionContext` and `ImportResolverContext`, and `findWorkspaceManifests` of `@aburi/core` takes it, so a language plugin of your own can do the same. `detectManagers` takes the patterns as `ignore`.

A warning a scan repeats word for word is printed once. A `Cargo.toml`, a `go.mod` or a `pyproject.toml` that could not be parsed was warned about twice, by the search for Components and by the one that resolves imports.
