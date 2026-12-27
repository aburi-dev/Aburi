---
"@aburi/framework-gin": minor
"@aburi/framework-axum": minor
"@aburi/types": minor
"@aburi/core": minor
"@aburi/markdown-projection": minor
"@aburi/cli": minor
"@aburi/lang-go": patch
"@aburi/lang-rust": patch
---

**framework-gin** and **framework-axum** are new: they read the routes, the middleware and the handlers of a Go or a Rust service, which until now were plain functions. Each route is declared at the URL it is served at, through `Group` and the functions a group is handed to, or through `nest`, `merge` and the functions that give a router, in whichever file they are written, so a `fetch("/api/users/42")` in a TypeScript front end gets an edge to the handler that answers it. The function that registers a route names what runs ahead of it, in the order a request meets it: gin's middleware as each group had it by then, axum's layers from the outermost in. Taking one out, or moving a route past it, is a logic change of that function. An axum handler names the workspace's own extractors it asks for, so taking `user: AuthUser` out of one is a logic change too, and what the extractor reads from the database reaches the handler.

`aburi init` writes the two for a module that requires gin and a package that depends on axum, and the report names a Slice of such a handler by its method and path. `aburi diff --fail-on middleware-removed` reads what guarded one: what a gin engine or group uses, what a gin route is handed ahead of its handler, and an axum router's layers.

**types** and **core**: a call a framework plugin adds, a route's `handler` and a mount can be a member of a value the Symbol holds (`users.List` beside `users := NewUsers()`), which `receiverType` or `receiverCall` says the type or the origin of. A handler, a middleware or a mount that is a member of what another module exports (`ctl.Users.List`, `app.get("/users", controllers.users.list)`) now reaches the method of the class that value is of, as a call through it does, so its effects reach the route.

**lang-go** and **lang-rust** share what they read off a syntax tree with the two plugins. What a scan records of a file is unchanged, and a Rust file with a very long chain of calls is read in time that grows with the chain, not with its square.
