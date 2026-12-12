---
"@aburi/types": minor
"@aburi/markdown-projection": minor
"@aburi/cli": minor
---

Add `aburi diff <base>..<head> --base-config <path>`, which scans the base with a config of its own: a file, or `base` for the base revision's own copy of the config the head reads. A branch's `aburi.json` edits then show in the diff. When the two configs differ, `diff.json` records each side's under `base.config` and `head.config`, `diff.md` notes it under the Summary, and each scan's `pluginOptions` warning is labelled by side.
