---
"@aburi/core": patch
---

An `ignore` or `testFiles` pattern may open with `/`, as a line of `.gitignore` does, and so may one given to `--ignore`: `/fixtures/**` is `fixtures/**` at the workspace root. It matched nothing, with no warning. An `ignore` entry that spells an absolute path inside the workspace still works.
