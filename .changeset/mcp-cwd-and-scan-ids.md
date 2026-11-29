---
"@aburi/mcp": patch
---

A `--cwd` that is missing, not a directory, or cannot be read makes `aburi-mcp` exit 2 at startup. Once that directory goes away or is replaced by a file, each call that starts a run fails naming the directory rather than the Node binary. A scan's files now live in a directory named after its id, so a `diff` of `scan-1` and `scan-2` names those two in its title whatever ran between them, and a scan after a failed one is `scan-1` in `scan-1/`. Every failed call now carries a structured result that conforms to its tool's output schema, a call whose run cannot start included (its directory is at fault, or the workspace's `@aburi/cli` does not load): those schemas mark `scan` and `components` optional.
