---
"@aburi/framework-fastapi": minor
"@aburi/framework-flask": minor
"@aburi/framework-django": minor
"@aburi/types": minor
"@aburi/core": minor
"@aburi/lang-python": minor
"@aburi/markdown-projection": minor
"@aburi/cli": minor
---

**framework-fastapi**, **framework-flask** and **framework-django** are new: they read the routes, views and guards of a Python service, which until now were plain functions and classes. Each route is declared at the URL it is served at, through `include_router`, `register_blueprint`, `include(…)` and `router.register(…)` in whichever file they are written, so a `fetch("/api/users/42")` in a TypeScript front end gets an edge to the `read_user` that answers it. What runs ahead of a route is in its `middleware`: FastAPI's `Depends(…)`, the decorators beneath `@app.route`, Django's decorators and mixins, and REST framework's `permission_classes`. Taking one out is a logic change of the route, and an effect one of them has reaches every route it guards.

`aburi init` writes the three for a project whose `pyproject.toml` depends on their framework, and says to install `@aburi/lang-python` where that is what would tell. The report names a Slice of such a route by its method and path (`GET /api/users/{user_id}`). `aburi diff --fail-on middleware-removed` reads what guarded one: a dependency of its parameters, its router or its `include_router`, a Flask hook, the guard a Django pattern wraps its view in, and an entry of `MIDDLEWARE`.

**lang-python** gives a repository whose root `pyproject.toml` declares a project one Component named by it and recording its frameworks, where it was named by the directory and recorded none. A class a framework plugin classified is kept though its body holds attributes alone, as a viewset's does.

**types** and **core**: a route declaration can name the `handler` that answers it where the Symbol only registers it, a scope the `prefix` its own routes are under, and a mount that its path `replacesPrefix`; an empty `at` is a scope served only where a mount reaches it, and a mount's `module` may be one the file imports nowhere. A call a framework plugin adds that the body makes on the same line is recorded once. `oncePerModule` takes the type of the context its reader asks for.
