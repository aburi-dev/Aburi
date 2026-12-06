---
"@aburi/mcp": patch
---

The MCP server looks up the workspace's `@aburi/cli` again for every run, so one updated while the server runs is the one run, where the server kept running the copy it first found (and, once that copy was pruned, failed every call with `ENOENT`). Under Yarn PnP it asks PnP's runtime for every run. A workspace `@aburi/cli` that is there but cannot be run now fails the call, naming its path and what is wrong with it: a directory with no `package.json`, a file, or a link to a directory since removed, each of which fell back to the server's own CLI without a word. A CLI reachable only through `NODE_PATH` or the global folders is no longer run.
