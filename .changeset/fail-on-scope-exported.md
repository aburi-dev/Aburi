---
"@aburi/cli": minor
"@aburi/mcp": minor
"@aburi/github-action": minor
---

`aburi diff --fail-on-scope exported` makes every `--fail-on` clause count only the changes to what another module can reach by name: a Symbol whose `visibility` is `public` and whose every enclosing class or object is too. Deleting an unexported helper, a `private` or `protected` method, or a method of a class its module keeps to itself no longer trips `--fail-on removed`. A pair counts when either revision exports the Symbol, so un-exporting a function still counts as a change. The value may now be a comma-separated list, and `non-test,exported` narrows both ways; the tripped line says `among exported Symbols` and `outside test files` for what it left out. `all` beside another name, an empty name and any other name exit 2. The action's `fail-on-scope` input and the MCP server's `failOnScope` take the new values, and `FailOnScope` in `@aburi/cli`'s API is now `{ nonTest, exported }` rather than a string, with `changeScope` building the `ChangeScope` that `evaluateFailOn` takes.
