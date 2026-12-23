---
"@aburi/cli": minor
"@aburi/core": minor
---

A scan passes over a graph view Aburi wrote wherever it stands in the workspace. Only the view under the run's own output directory was, so one written with `--output-dir reports`, left by an `output.dir` the config has moved since, or published under another name was read as JavaScript by the next scan: its `viewer.js` and data chunks became Symbols, and `aburi diff` against a commit reported them as added. A directory that holds an `index.html` carrying Aburi's marker beside a `viewer.js` is now passed over at any depth, with the directories a view is staged in: by `scan`, `watch`, `serve` and both sides of a ref diff, by the components `doctor` resolves, and by the language census `init` takes, which wrote `lang-typescript` into the config of a small Python workspace that held a view. An IR that recorded such a view's scripts loses them once. A directory whose `index.html` cannot be read is scanned as source, and a warning says so.

`ScanOptions` of `@aburi/cli` no longer has `graphViewDir`, which named the one other directory whose view a scan passed over. Leave it out.

`scan`, `detectComponents` and `discoverFiles` of `@aburi/core` take `passesOverDirectory`, asked of each directory the walk lists below the root with the names it holds. A rejection ends the walk, naming the directory.
