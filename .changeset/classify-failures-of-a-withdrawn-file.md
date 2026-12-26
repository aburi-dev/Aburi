---
"@aburi/core": minor
"@aburi/cli": patch
---

What effect plugins got wrong on a file is reported when a later plugin call throws and withdraws the file. A `classify()` that threw or overran its budget was counted in `stats.effectClassifyFailures` or `stats.effectClassifyTimeouts` only while the file stayed in the IR, so a plugin that failed on every call of a file could go unmentioned beside the one that ended it. This holds for a scan on worker threads too, where a result that cannot be sent back keeps what can.

`@aburi/core` exports `EffectPluginFaults`, the two lists together. `runFilePipeline` takes both in its input and fills them, as it does `treeReleaseFailures`, so a caller has them whether or not the file's result returns.
