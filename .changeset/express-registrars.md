---
"@aburi/framework-express": minor
"@aburi/markdown-projection": minor
"@aburi/core": minor
"@aburi/framework-fastify": patch
"@aburi/types": patch
---

Express routes registered in a function are read. A function that registers on an app or a router it is handed (`export function registerRoutes(app: Express) { … }`, `export default (app) => { … }`) or makes itself (`createApp()`) is a `framework:express:registrar`. Its `middleware` names each route and `use` it registers with what guards it, `"delete /users/:id" requireAdmin`, it calls the handlers it names, and it serves its routes where the module hands it the app. Removing `requireAdmin` from such a route was reported as syntax-only, and `--fail-on logic-changed` passed it.

A diff against a stored IR reports these functions as logic changes once, and the effects of the handlers they name as added. The impact report counts such a function as an entry point. A function that only hands the app on to another gains a `framework:express:handed:` entry in `derivedBy` and no extKind.

For plugin authors: `@aburi/core` exports `declaredFunction`, the function a Symbol declares, `statementCall`, the call a statement makes, and `importBindsLocal`.
