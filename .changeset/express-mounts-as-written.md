---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/framework-express": minor
"@aburi/markdown-projection": minor
---

An Express `use` is a mount wherever it mounts a Router. Only `use(path, x)` with a literal path and exactly two arguments was one, so `app.use("/admin", requireAuth, adminRouter)`, `app.use(["/v1", "/v2"], api)`, `app.use(API_PREFIX, api)` and `app.use(api)` were `framework:express:middleware`, and putting a guard ahead of a router changed what the registration was. A Router the module binds, or a factory's call, now makes the `use` a mount wherever it stands, and after a path so does a last handler that is a name the module does not declare as a function, or a `require(…)`.

A route registered at a path the module holds in a `const` is served there: `const ITEMS = "/api/items"` beside `app.get(ITEMS, listItems)` declared no route, while `app.use(ITEMS, items)` already read the name.

A router a `use` loads in place is served where it is mounted: `app.use("/users", require("./users"))` and `require("./users").router` left the router's routes under `*/`, a prefix no file says. A framework plugin's mount declaration says so with the new `module`, the specifier of the module loaded in place, beside `name`, what is read off it.

Handlers listed in an array are read too, `app.use([requireAuth, audit])`, in a file that imports `express` or on a Router or an app the module binds, so `echarts.use([BarChart])` stays unclassified. A mount is an entry point in the diff report, which names what a changed guard stands ahead of.

A mount a test file writes of the application's router no longer adds a route: `app.use(router)` on a test's own app served the router's routes at `/` as well.

Compared with a stored IR, these registrations report a changed role or changed routes once.
