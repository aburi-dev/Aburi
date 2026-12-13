---
"@aburi/types": minor
"@aburi/markdown-projection": minor
"@aburi/cli": minor
"@aburi/mcp": minor
"@aburi/github-action": minor
---

Add `aburi diff <base>..<head> --base-config <path>`, which scans the base with a config of its own: a file, or `base` for the base revision's own copy of the config the head reads. A branch's `aburi.json` edits then show in the diff. When the two configs differ, `diff.json` records each side's under `base.config` and `head.config`, `diff.md` notes it under the Summary, each scan's `pluginOptions` warning is labelled by side, and a warning names each plugin only one config lists. A base copy that is missing, is not a file, or does not load is refused before anything is checked out.

The MCP server's `diff` tool takes `baseConfig`, and the GitHub Action takes `base-config`, both forwarded to `--base-config`.
