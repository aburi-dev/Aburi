---
"@aburi/mcp": patch
---

A workspace whose `@aburi/cli` declares a bin that is not there, as in a monorepo that has not built it, fails a call with the path and what to do, `… does not exist (it is build output; build the workspace, or install a published @aburi/cli)`, in place of Node's `MODULE_NOT_FOUND` stack.
