---
"@aburi/core": patch
"@aburi/cli": patch
---

A workspace manifest at fault now gets one exit code whichever component search meets it, after `Failed to resolve components:` (`aburi scan`) or `Failed to detect components:` (`aburi init`).

- Exit 2, the reader's to fix: a `pnpm-workspace.yaml` that does not parse, holds a list or a scalar rather than a mapping, or whose `packages:` is not a list of strings; a root `package.json` that does not parse; and a package either declares outside the workspace root (`workspace-root-outside`). These exited 1, except the list or scalar, which was read as declaring no package, as pnpm does not. The YAML error now names the parser's reason with its line and column.
- Exit 1, the machine's: a manifest that is there and cannot be read, such as a directory of that name or one the process may not open. Core now raises `workspace-manifest-unreadable` for it, `Manifest at <path> could not be read:` with the errno, for `pnpm-workspace.yaml` and the root `package.json` as for a package's `package.json` or `project.json`. A package's manifest exited 2 under `workspace-manifest-malformed` before, and the other two exited 1 with the bare errno.
- `aburi init` exits 1 rather than 2 for a detection failure that is no manifest's fault, such as `component-id-collision-unresolved` or an IO error, as `aburi scan` does.
- A throw from a component search that is neither a core error nor an IO one is reported as a bug in Aburi, `Internal error while resolving components:` or `Internal error while detecting components:`, exit 1.
