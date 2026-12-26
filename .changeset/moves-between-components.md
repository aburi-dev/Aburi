---
"@aburi/types": minor
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/cli": minor
---

A Symbol that moves into another Component is said to. A move that changed nothing else was a plain `moved` entry, folded in the report under "no semantic change", so a file moved between two packages was the one responsibility change a diff never named. A `moved` entry now carries `componentChanged`, and the report lists those moves above the fold, under the Component they left and the one they entered. `aburi serve` marks them too.
