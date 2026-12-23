---
"@aburi/mcp": patch
---

`aburi-mcp --cwd <dir> --config <path>` looks for a relative `--config` from `<dir>`, as `aburi --cwd` does. It was resolved against the directory the MCP client started the server in, so every call failed with `No config file at` a path under that directory.
