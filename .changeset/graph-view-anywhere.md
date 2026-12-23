---
"@aburi/cli": patch
"@aburi/core": minor
---

A scan passes over a graph view Aburi wrote wherever it stands in the workspace. Only the view under the run's own output directory was, so one written with `--output-dir reports`, left by an `output.dir` the config has moved since, or published under another name was read as JavaScript by the next scan: its `viewer.js` and data chunks became Symbols, and `aburi diff` against a commit reported them as added. A directory that holds an `index.html` carrying Aburi's marker beside a `viewer.js` is now passed over at any depth, with the directories a view is staged in, on both sides of a ref diff and in the language census. An IR that recorded such a view's scripts loses them once.

`scan`, `detectComponents` and `discoverFiles` of `@aburi/core` take `passesOverDirectory`, asked of each directory the walk lists with the names it holds.
