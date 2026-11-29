---
"@aburi/cli": patch
---

`FORCE_COLOR` set beside `NO_COLOR` or `NODE_DISABLE_COLORS` no longer puts Node's own warning that the second is ignored on stderr. The CLI and each worker thread it starts make Node's colour check before anything else loads, and drop that warning. Neither variable is removed from the environment, so a process the run starts, such as a plugin's parser, reads both as the user set them.
