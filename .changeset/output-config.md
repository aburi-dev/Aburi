---
"@aburi/types": minor
"@aburi/config": minor
"@aburi/cli": minor
"@aburi/markdown-projection": minor
"@aburi/mcp": patch
---

Add `output.format`, `output.compact`, `output.mermaid` and `output.emoji` to `aburi.json`. `format` and `compact` stand in for `--format` and `--compact` when no flag is given, and the new `--no-compact` overrides a `compact: true` for one run. `mermaid: false` lists the Component dependencies of `workspace.md` without a Mermaid graph, and `emoji: false` writes the section headings of `diff.md` in words alone. The MCP server's scans now ask for both formats, so a config that leaves one out does not leave a tool without its answer.
