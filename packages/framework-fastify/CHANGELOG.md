# @aburi/framework-fastify

## 0.2.0

### Minor Changes

- c166827: The options of a middleware are part of its name, so changing one is a logic change. `cors({ origin: "https://app.example.com", credentials: true })` was `cors(…)`, and rewriting its `origin` to `"*"` or a rate limit from 5 to 5000 was listed under Other code changes, where `--fail-on logic-changed` does not look. The name now holds what the middleware is handed: `cors({ credentials: true, origin: "*" })`. It is composed from the syntax tree, with an object's members in key order and strings in double quotes, so a formatter, a comment or two keys swapped change nothing. A function among the options is `…`, since its body is read as code of the route. The report cuts a name past 200 characters around the option that changed.
  
  A route handler, page, data function or server action in Next.js, a route module's export in React Router, a `load`, handler, action or hook in SvelteKit, and a Nitro route name the functions of your own they are wrapped in, each with its options: `export const POST = withAuth(async (req) => { … }, { role: "admin" })` lists `withAuth(…, { role: "admin" })` as its middleware. Handing the wrapper another role is a logic change, where it was a change of syntax. In Next.js, React Router and SvelteKit a function handed to a wrapper by name (`withAuth(listUsers)`) is called by the symbol too, so its effects reach the route.
  
  `@aburi/core` exports `wrappingOf` and `wrappingOfDeclared`, which give a framework plugin the names of such wrappers and the calls that go with them, and `wrapperName`, `curriedArguments`, `heldValue` and `canonicalNumber`, which read one call, one binding and one number.
  
  The stored `logic` fingerprint of a symbol with such middleware moves, so a diff against an IR an earlier release wrote reports those symbols as changed once.
- a80e796: **framework-fastify** declares the URL each route is served at, through the prefixes of every file that registers its plugin. A plugin in `routes/users.ts` registered with `{ prefix: "/users" }` by a file the server registers with `{ prefix: "/v1" }` has `GET /v1/users/{id}` in its `routes`, a `fetch` of that URL gets an edge to it, and a prefix changed in either file changes it. Plugins are followed through an import, `import("./users")`, `require("./users")`, `module.exports`, `fastify-plugin` and a call that hands a function the instance (`registerUsers(app)`).
  
  What registers a plugin by reference names it in its `middleware` after its full prefix (`"register /users" users`) and with whatever else its options hand it (`"register" rateLimit, { max: 100 }`), so taking a plugin out, moving its prefix or raising the limit is a logic change of the code that registers it. Against a stored IR each such registration is reported changed once. A function that makes the instance itself (`function build() { const app = Fastify(); … }`) is classified `framework:fastify:factory` and read as a plugin is, and a path or a prefix named by a `const` string is read as that string.
  
  **core** exports `loadedModule`, the module a `require(…)` or an `import(…)` loads, and the readings of what a function's own scope binds (`callsRunBy`, `namesBoundIn`, `namesDeclaredBy`).

### Patch Changes

- Updated dependencies: `@aburi/core@0.13.0`, `@aburi/types@0.13.0`

## 0.1.1

### Patch Changes

- 565d05b: Express routes registered in a function are read. A function that registers on an app or a router it is handed (`export function registerRoutes(app: Express) { … }`, `export default (app) => { … }`) or makes itself (`createApp()`) is a `framework:express:registrar`. Its `middleware` names each route and `use` it registers with what guards it, `"delete /users/:id" requireAdmin`, it calls the handlers it names, and it serves its routes where the module hands it the app. Removing `requireAdmin` from such a route was reported as syntax-only, and `--fail-on logic-changed` passed it.
  
  A diff against a stored IR reports these functions as logic changes once, and the effects of the handlers they name as added. The impact report counts such a function as an entry point. A function that only hands the app on to another gains a `framework:express:handed:` entry in `derivedBy` and no extKind.
  
  For plugin authors: `@aburi/core` exports `declaredFunction`, the function a Symbol declares, `statementCall`, the call a statement makes, and `importBindsLocal`.
- 565d05b: A file of a few thousand Express, Hono or Fastify registrations is scanned in time proportional to its length. Each registration used to read the whole module again, so past about 2,000 routes a file ran out of `parseTimeoutMs` and left the IR whole, with a warning and exit 3.
  
  For plugin authors: `@aburi/core` exports `oncePerModule`, which reads a module for the first of a file's Symbols and remembers the answer for the rest, and `oncePerFile`, the same for what needs no syntax node. `asSyntaxNode` no longer reads a node's `text`, `children` and `namedChildren` to check them, only that they are there.
- 353b1ff: Every first-party plugin's manifest now carries the version of the package it ships in, where each said `0.0.0`. The IR's `generator.plugins[]`, `aburi vocab` and `aburi doctor` name the release that ran, and `aburi diff --base <ir> --head <ir>` warns when the two sides loaded different releases of a plugin, whose changed classification otherwise read as edits. A stored extraction cache is filled again once, since its entries are checked against the manifests.
  
  `defineEffectsManifest` of `@aburi/plugin-registry/plugin-input` takes the plugin's version as a required third argument, and `EffectsPluginManifest["version"]` is a `string`. A call without it is refused when the plugin loads.
- f071b6b: `@aburi/lang-typescript` reads a call with type arguments that an `await` or a prefix operator is written before as TypeScript reads it. The grammar binds the operator to the callee alone (`await axios.get<User>(url)` is `(await axios.get)<User>(url)` to it, and so are `void`, `!`, `typeof`, `-`, a prefix `++` or `--`, and several of them stacked), so such a call was recorded as a call to `<computed>`: no effects plugin saw it, a workspace callee did not resolve, and nothing propagated to the caller. The callee is now what the operators are written before (`axios.get`), and each call of the chain written on its result is on the line that callee starts on. An `await` nearest the callee sets `inAwait` on the end of that chain, as it does on an untyped chain, and a `return` of it keeps its `return` rule and its text. Statements and values read as the untyped code does: a statement registers where one `await` or one `void` is the only operator written, declares a test where one `await` is, and a `const` holds the awaited call where one `await` is.
  
  `@aburi/core` exports `calledNode`, the callee a call is made on read past such operators, `prefixBoundToCallee` and `prefixOperand`, which find the outermost operator and what an operator applies to, and `TYPED_CALLEE_PREFIX_TYPES`, the node types the grammar binds there. `calleeName`, `calleeText` and `walkReceiverChain` read through `calledNode`. `@aburi/framework-express`, `@aburi/framework-fastify` and `@aburi/framework-hono` read a registration's callee through it, so `await app.register<Opts>(plugin, opts)`, `await app.get<Ctx>("/users", handler)` and `void app.route<P>("/users").get(auth, handler)` are classified, with their prefixes, hooks and middleware, as the same statements without type arguments are.
  
  A stored IR of code written this way reports the Symbols holding such calls as changed: their calls, effects and rules now say what the code does. An awaited or `void` registration statement written with type arguments at a file's top level is now a registration Symbol of its own, reported as added, and the `<module>` that held its call as changed.
- Updated dependencies: `@aburi/core@0.12.0`, `@aburi/types@0.12.0`

## 0.1.0

### Minor Changes

- 67196dd: Add `@aburi/framework-fastify`. It classifies Fastify instances, routes (the shorthand methods and `route()`), hooks, plugin registrations with their prefixes, error and not-found handlers, and plugin functions. A plugin function is one written in place in a `register`, one wrapped by `fastify-plugin`, one typed `FastifyPluginAsync` / `FastifyPluginCallback`, or one that registers on its first parameter.
  
  A route's middleware names the `onRequest`, `preParsing`, `preValidation` and `preHandler` hooks its context and its options add, in the order Fastify runs them once its plugins have loaded, so a child's own hook runs ahead of one its parent adds after the child's `register`. What a route's options may add and are not read leaves a mark (`...name` for a spread or options held in a name, `<computed>` for a computed key). A plugin names each route it serves as `"<method> <path>" <name>`, the route quoted so that renaming a handler and its path together is no rename, under the full path a prefix written in the same file gives it. A plugin the file declares and registers by name takes the prefix and hooks of where it is registered, a const holding `fastify-plugin`'s wrapper or a function handed to it adding its hooks to its parent's routes, and `fastify-plugin`'s `encapsulate: true` is honoured. Each route calls the hooks and the handler Fastify runs for it, so their effects reach it.
  
  `@aburi/lang-typescript` now reads a top-level `register`, `addHook`, `setErrorHandler` or `setNotFoundHandler` as a registration Symbol of its own, where it used to read it as a statement of `<module>`. A registration's body now holds the functions an object or array argument written in place holds, as well as those it is handed directly, so a hook among a route's options is read where the handler is inline too; and a top-level registration written after `void` is read as one written after `await` is.
  
  `@aburi/core` exports `isHandlerShaped`, the check a framework plugin makes of what may be a route's handler, which `@aburi/framework-express` now uses. `middlewareNames` and `referenceCalls` read a property written as its name alone (`{ handler }`) as that name, and `middlewareNames` leaves a method written among options out as it leaves an inline function out.
  
  The impact walk now stops at a Fastify route, hook, plugin, error handler or not-found handler.
  
  `aburi init` proposes the plugin for a workspace that depends on `fastify`.

### Patch Changes

- Updated dependencies: `@aburi/core@0.11.0`, `@aburi/types@0.11.0`
