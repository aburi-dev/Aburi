---
"@aburi/types": minor
"@aburi/markdown-projection": minor
"@aburi/cli": minor
"@aburi/github-action": minor
---

Add `aburi diff --annotations`, which also writes `annotations.json`: every API, logic and type change, each added Symbol a framework calls or that has effects, and each removal that duplicates nothing, at its Symbol's file and lines, with the report's own summary, diff lines, callers and entry points, and the commit each side was read from. The schema is `aburi.annotations.v1.json`; `@aburi/types` exports its types and `ANNOTATIONS_SCHEMA_URL`, and `@aburi/markdown-projection` exports `projectDiffAnnotations`.

The GitHub Action takes `annotations: check | review` to post them beside the code: as a check run's annotations (`Aburi annotations`, concluding `neutral`) or as a review's line comments, which each push keeps, rewrites or removes. An entry goes on a line only where the pull request's head holds the file the report read. `post-annotations: false` places them for a `workflow_run` companion to post with `scripts/post-annotations.mjs`, as a fork's pull request needs; the outputs `annotations-path` and `annotations-id` say what was placed and posted.
