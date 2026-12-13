---
"@aburi/types": minor
"@aburi/config": minor
"@aburi/cli": minor
"@aburi/markdown-projection": minor
"@aburi/mcp": patch
---

Add `output.format`, `output.compact`, `output.mermaid` and `output.emoji` to `aburi.json`. `format` and `compact` stand in for `--format` and `--compact` when no flag is given, and the new `--no-compact` overrides a `compact: true` for one run. `mermaid: false` lists the Component dependencies of `workspace.md` without a Mermaid graph, and `emoji: false` names every section of `diff.md` in words alone: its heading, the Overview, the size cap's note, the section named beside an entry written elsewhere and a generated file's count of dropped changes. The ⚠ of a badge or warning stays.

`aburi diff` now reads the config with IR files and `--output-dir` too, since the config decides what the report holds: a config there that does not parse or is invalid fails the run with exit 2. The scans of a ref diff and of `aburi explain` keep their IR whatever `output.format` says, and `aburi explain --no-rescan` names a config's `"md"` format when it finds no IR. The MCP server asks every scan and diff for both formats, so a config that leaves one out does not leave a tool without its answer.

`projectDiff` takes `emoji` and `projectWorkspace` takes `mermaid`, both defaulting to `true`.
