---
"@aburi/types": minor
"@aburi/plugin-registry": minor
"@aburi/core": minor
"@aburi/cli": minor
---

A language plugin can now detect its language's workspaces. Its manifest declares `provides.workspaceDetectors` (`{ "tool": "cargo", "markers": ["Cargo.toml"] }`), and Component detection asks its new `detectWorkspaces(ctx)` about each declared tool whose marker files the workspace root holds. Each member it answers becomes a Component, named by what the plugin read or else by its directory, with the `publicApi` and `frameworks` it carries; a member at the directory of a package Aburi detects merges with it, and the tool is recorded in `workspace.managers[]`. Aburi's own pnpm, `package.json` workspaces, turbo and nx detectors run through the same contract, and a tool one of them, or another loaded plugin, already detects is refused at startup as a `duplicate-id`. `aburi scan` and `aburi doctor` ask on every run, and `aburi init` asks the catalog's language plugins installed at the workspace root, warning instead when they cannot be loaded. A detector that throws (`workspace-detector-failed`) or answers something Aburi cannot use (`workspace-detector-invalid`) ends either command at exit 3, naming the plugin. `@aburi/types` exports `WorkspaceDetector`, `WorkspaceDetectionContext`, `DetectedWorkspace` and `WorkspaceMember`; `@aburi/core` exports `CORE_WORKSPACE_TOOLS` and `CORE_DETECTION_VOCAB`, the options `@aburi/plugin-registry`'s `VocabRegistry` takes for Aburi's own detection tables.
