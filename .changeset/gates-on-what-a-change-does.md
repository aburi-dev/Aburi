---
"@aburi/cli": minor
"@aburi/diff": minor
"@aburi/types": minor
"@aburi/core": minor
"@aburi/markdown-projection": minor
"@aburi/github-action": minor
"@aburi/mcp": minor
---

`aburi diff --fail-on` takes clauses for what a change does to the database, to a route's guards and to the callers of an endpoint:

- `effect-added` and `effect-removed` count the Symbols that gained or lost an effect, and `effect-added:db.write` those of one kind. A client renamed, or a write wrapped in a transaction, is no new effect.
- `middleware-removed` counts the routes left without a middleware that ran ahead of them: a guard deleted from a route, an `app.use` or a Fastify hook deleted or narrowed, or a guarded endpoint registered again without its guard. A guard moved between a route, its router and its mount is still there.
- `route-removed` counts the endpoints nothing serves any more, those under a router whose mount path changed included, and `route-changed` the Symbols that answer another endpoint than before. A line on stderr names a framework whose routes no scan records a path for.

The line a tripped clause prints says what was gained, lost or moved.

The gate can be written in the config, as `diff.failOn` and `diff.failOnScope`, and applies wherever `aburi diff` runs without `--fail-on` and `--fail-on-scope`, in the GitHub Action and the MCP server too. A diff of two refs reads it from the base revision, with the `testFiles` it goes by, so a pull request is not judged by a gate it edits; one that edits what the scans read is warned about. `aburi doctor` checks it.
