---
"@aburi/core": minor
"@aburi/cli": minor
"@aburi/lang-typescript": patch
---

`aburi diff <base>..<head>` and `aburi serve` enrich both sides from the same language server. The base is scanned in a checkout with no `node_modules`, so a server installed as a dev dependency was found for the head alone, and calls only a server resolves (`this.save()` in a class that extends a mixin's result) were reported as `logic changed` in code nobody touched, unless the package manager had put `node_modules/.bin` on `PATH`. The GitHub Action and the MCP server always met this.

- The server is looked for and started in the working tree, for every revision that is checked out.
- While `lsp.enabled` is on, a checkout gets links to the working tree's installed packages, so the server resolves imports in it as it does in the working tree. A workspace package leads to the checkout's own copy.
- Where one side still loses the server, the language is left out of both sides and one warning says so, instead of the difference being reported as changes.

`scan()` from `@aburi/core` takes `withoutLspFor` and returns `lspAnsweredLanguages`, and a `ServerFactory`'s third argument is the directory to start the server in: `installedRoot` when the scan has one.
