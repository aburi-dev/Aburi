---
"@aburi/core": minor
"@aburi/framework-fastify": minor
"@aburi/markdown-projection": minor
---

**framework-fastify** declares the URL each route is served at, through the prefixes of every file that registers its plugin. A plugin in `routes/users.ts` registered with `{ prefix: "/users" }` by a file the server registers with `{ prefix: "/v1" }` has `GET /v1/users/{id}` in its `routes`, a `fetch` of that URL gets an edge to it, and a prefix changed in either file changes it. Plugins are followed through an import, `import("./users")`, `require("./users")`, `module.exports`, `fastify-plugin` and a call that hands a function the instance (`registerUsers(app)`).

What registers a plugin by reference names it in its `middleware` after its full prefix (`"register /users" users`) and with whatever else its options hand it (`"register" rateLimit, { max: 100 }`), so taking a plugin out, moving its prefix or raising the limit is a logic change of the code that registers it. Against a stored IR each such registration is reported changed once. A function that makes the instance itself (`function build() { const app = Fastify(); … }`) is classified `framework:fastify:factory` and read as a plugin is, and a path or a prefix named by a `const` string is read as that string.

**core** exports `loadedModule`, the module a `require(…)` or an `import(…)` loads, and the readings of what a function's own scope binds (`callsRunBy`, `namesBoundIn`, `namesDeclaredBy`).
