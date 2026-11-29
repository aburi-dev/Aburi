---
"@aburi/core": minor
"@aburi/cli": minor
---

A scan now names each Component whose files are in a language no loaded plugin reads: `Component "ml" has files no loaded language plugin reads (10 py): none was scanned, and none counts in the IR's stats. Load a plugin for the language, or leave the files out with ignore.` Such files are not counted in `stats.totalFiles` or `stats.skippedFiles`, so in a mixed repository a Python package used to contribute nothing with nothing said. The line names a language whose files the Component holds in the number the census names a language for, at least 10 and at least 5% of the files discovery found in it, counted at every depth and only while `.gitignore` and `ignore` leave them in. So a few `.ts` files in a Component the census falls back to `ts` for warn of nothing, as a few `.py` files do, and `.py` files deeper than the census reads still warn. `ScanResult` gains `unreadLanguages` and `DiscoverResult` gains `unclaimedFiles`.
