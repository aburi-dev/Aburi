---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/framework-nestjs": minor
---

A NestJS controller serves the routes it inherits. With `@Get("list")` on a `BaseCrud` that `@Controller("birds") class BirdsController extends BaseCrud` extends, the method served nothing, since its own class has no `@Controller`, and a request to `/birds/list` joined no handler. `BaseCrud.list` now lists the path of every controller of the workspace that has the method, in whatever file, and a controller that overrides it serves what the override's decorators say instead.

A framework plugin says this with two new fields of a route declaration: an endpoint's `member`, for one an instance method serves wherever a class that is served has it, and a scope's `at`, the paths a class is served at.
