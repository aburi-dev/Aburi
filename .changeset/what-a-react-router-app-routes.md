---
"@aburi/core": minor
"@aburi/framework-react-router": minor
"@aburi/lang-typescript": minor
---

**framework-react-router** declares what a route module serves: its `loader` answers `GET` and its `action` `POST`, `PUT`, `PATCH` and `DELETE` at each path the route config or the module's file name routes it at. A `fetch("/shop/orders/42", { method: "POST" })` gets an edge to the `action`, and a data function whose file route moved to another URL is an API change that shows both.

The route config is a Symbol of its own, `framework:react-router:routes`, whose `middleware` lists each path with the modules a request to it goes through (`"route /orders/:id" shell order`). A route moved to another URL in `app/routes.ts`, taken out of it, or put under another layout was in no section of the report; it is now a logic change of the config.

**lang-typescript** reads a default export written as an array (`export default [ … ]`) as the `const` `<default>`, as it reads one written as an object or a call, with the functions written in it as its bodies. An edit to such a file, a route config or an ESLint flat config, moved no Symbol. Against a stored IR each is reported added once.

**core** exports `routePathsOfSegments`, the paths a route of literal, parameter and optional segments is served at.
