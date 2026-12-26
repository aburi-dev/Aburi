---
"@aburi/cli": minor
"@aburi/core": minor
---

`aburi watch --diff` reports a file moved with its text unchanged as moved, as `aburi diff` does from git's renames. A function with a one-word name in a moved file was listed as removed and added.

`scan` of `@aburi/core` answers `contentHashes`, a hash of the text of each file it read, by path.
