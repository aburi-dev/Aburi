---
"@aburi/mcp": patch
---

The MCP server resolves the workspace's `@aburi/cli` from the disk for each run with `module.findPackageJSON`, instead of through `require`, which kept the first path it found. A workspace CLI removed while the server runs gives way to the server's own CLI rather than failing every later call with `ENOENT`, and one updated to another store directory is run instead of the old one. A package directory left with no `package.json` fails the call saying the workspace's CLI is gone, and a `package.json` that does not parse is named with `does not parse`. Under Yarn PnP, which only `require` reads, the server still resolves through `require` and so sees the workspace's dependencies as they were when it started: restart it after an install. A call whose CLI is gone there says so and to restart.
