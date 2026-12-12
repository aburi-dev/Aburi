---
"@aburi/mcp": patch
---

The MCP server's runs share one extraction cache in the server's directory, so a `scan`, or a `diff` that scans, takes every file an earlier call extracted and the workspace has not changed since, where each run kept a cache of its own that no later run read. A scan of an unchanged workspace now extracts no file again, and the server's directory no longer holds a copy of the cache for every scan it keeps. A run whose link to the shared cache cannot be made keeps a cache of its own, as before, and the server says so once on its stderr.
