---
"@aburi/diff": patch
---

`aburi diff` no longer takes time that grows with the square of what moved when git gives it no rename information, as with `--base` / `--head` IR files or in a shallow clone. Classes, constants and methods that only call something share one group per kind there, and every one of the base was scored by name against every one of the head. Names of the same words are now paired off in id order, and any other pair is scored only where the two share one of their rarest words, which every pair near enough to be taken does. The pairs are the ones that were made before. 10,000 Symbols a side, all moved, now take 1.0 second where they took 9.
