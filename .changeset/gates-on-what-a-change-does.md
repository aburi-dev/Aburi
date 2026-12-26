---
"@aburi/cli": minor
"@aburi/diff": minor
"@aburi/types": minor
"@aburi/markdown-projection": minor
"@aburi/github-action": minor
"@aburi/mcp": minor
---

`aburi diff --fail-on` takes clauses for what a change does to the database, to a route's guards and to the callers of an endpoint:

- `effect-added` and `effect-removed` count the Symbols that gained or lost an effect, and `effect-added:db.write` those of one kind.
- `middleware-removed` counts the routes left without a middleware that ran ahead of them: a guard deleted from a route, an `app.use` or a Fastify hook deleted, or a guarded endpoint registered again without its guard.
- `route-removed` counts the endpoints nothing serves any more, those under a router whose mount path changed included, and `route-changed` the Symbols that answer another endpoint than before.

The line a tripped clause prints says what was gained, lost or moved.

The gate can be written in the config, as `diff.failOn` and `diff.failOnScope`, and applies wherever `aburi diff` runs without `--fail-on` and `--fail-on-scope`, in the GitHub Action and the MCP server too. A diff of two refs reads it from the base revision, so a pull request is not judged by a gate it edits. `aburi doctor` checks it.
