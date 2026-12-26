---
"@aburi/cli": patch
---

A plugin whose manifest declares no `type`, or whose `name` or `type` is not a string, is refused with a message naming that field. It was reported as a module with no export carrying a `manifest`.
