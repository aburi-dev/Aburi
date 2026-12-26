# @aburi/framework-hono

## 0.1.2

### Patch Changes

- Updated dependencies: `@aburi/core@0.13.0`, `@aburi/types@0.13.0`

## 0.1.1

### Patch Changes

- db941f4: Source that nests thousands of levels deep no longer overflows the stack. A union of thousands of members, a string concatenated from thousands of lines, a long `&&` condition and a long `else if` chain each nest one level per term in the syntax tree, and the plugins read them one call per level, so such a file was withdrawn with every Symbol in it and `aburi scan` exited 3. The four language plugins now read a tree of any depth, and so do the Express, Hono, React and React Router plugins that classify what it declares.
  
  A long chain of calls is read once instead of once per call: a chain of 1,000 calls took a Go file 14 seconds, past the default `parseTimeoutMs`, and takes a tenth of a second. Resolving the calls of such a chain neither overflows the stack nor grows with the cube of its length.
  
  `@aburi/core` exports what the plugins read deep source with: `walkNodes`, a walk down a tree of any depth; `Descent`, `descend` and `resultOf`, for a walk that goes on with a level once what is below it is read; and `isStringValue`, whether an expression is a string however many `+` join it.
  
  What the IR holds of a file that was read before is unchanged, but for two things in Rust. A body that ends with a block or a `match`, a comment and then a `;` no longer has its last value read as what the function returns. An `if` whose block returns, panics or exits only from inside the value an inner loop's `break` carries (`break match it.next() { Some(v) => v, None => return 0 }`) is a `guard` rather than a `branch`.
  
  A Python annotation that joins names with an operator other than `|` (`a + b`, `Optional[A & B]`) names no type, where it withdrew the file.
- 565d05b: A file of a few thousand Express, Hono or Fastify registrations is scanned in time proportional to its length. Each registration used to read the whole module again, so past about 2,000 routes a file ran out of `parseTimeoutMs` and left the IR whole, with a warning and exit 3.
  
  For plugin authors: `@aburi/core` exports `oncePerModule`, which reads a module for the first of a file's Symbols and remembers the answer for the rest, and `oncePerFile`, the same for what needs no syntax node. `asSyntaxNode` no longer reads a node's `text`, `children` and `namedChildren` to check them, only that they are there.
- 353b1ff: Every first-party plugin's manifest now carries the version of the package it ships in, where each said `0.0.0`. The IR's `generator.plugins[]`, `aburi vocab` and `aburi doctor` name the release that ran, and `aburi diff --base <ir> --head <ir>` warns when the two sides loaded different releases of a plugin, whose changed classification otherwise read as edits. A stored extraction cache is filled again once, since its entries are checked against the manifests.
  
  `defineEffectsManifest` of `@aburi/plugin-registry/plugin-input` takes the plugin's version as a required third argument, and `EffectsPluginManifest["version"]` is a `string`. A call without it is refused when the plugin loads.
- d165e36: A route path with an optional part is served at both of its spellings. Express's and NestJS's `/items/:id?` and `/users{/:id}/posts` declared no route at all, so a request to `/items` or `/items/42` joined nothing, and an Express mount at such a path served its router under a prefix no file says. The route now lists `/items` and `/items/{id}`. A path with more than four optional parts, an escaped character, a repeated parameter or a regular expression still declares none.
  
  `@aburi/core` exports `routePathsOfPattern`, which gives every path a pattern is served at. `routePathOfPattern` still gives the one path of a pattern that has one, and `null` for a pattern that has several.
- f071b6b: `@aburi/lang-typescript` reads a call with type arguments that an `await` or a prefix operator is written before as TypeScript reads it. The grammar binds the operator to the callee alone (`await axios.get<User>(url)` is `(await axios.get)<User>(url)` to it, and so are `void`, `!`, `typeof`, `-`, a prefix `++` or `--`, and several of them stacked), so such a call was recorded as a call to `<computed>`: no effects plugin saw it, a workspace callee did not resolve, and nothing propagated to the caller. The callee is now what the operators are written before (`axios.get`), and each call of the chain written on its result is on the line that callee starts on. An `await` nearest the callee sets `inAwait` on the end of that chain, as it does on an untyped chain, and a `return` of it keeps its `return` rule and its text. Statements and values read as the untyped code does: a statement registers where one `await` or one `void` is the only operator written, declares a test where one `await` is, and a `const` holds the awaited call where one `await` is.
  
  `@aburi/core` exports `calledNode`, the callee a call is made on read past such operators, `prefixBoundToCallee` and `prefixOperand`, which find the outermost operator and what an operator applies to, and `TYPED_CALLEE_PREFIX_TYPES`, the node types the grammar binds there. `calleeName`, `calleeText` and `walkReceiverChain` read through `calledNode`. `@aburi/framework-express`, `@aburi/framework-fastify` and `@aburi/framework-hono` read a registration's callee through it, so `await app.register<Opts>(plugin, opts)`, `await app.get<Ctx>("/users", handler)` and `void app.route<P>("/users").get(auth, handler)` are classified, with their prefixes, hooks and middleware, as the same statements without type arguments are.
  
  A stored IR of code written this way reports the Symbols holding such calls as changed: their calls, effects and rules now say what the code does. An awaited or `void` registration statement written with type arguments at a file's top level is now a registration Symbol of its own, reported as added, and the `<module>` that held its call as changed.
- Updated dependencies: `@aburi/core@0.12.0`, `@aburi/types@0.12.0`

## 0.1.0

### Minor Changes

- bb2a2c4: New package `@aburi/framework-hono` classifies a Hono app's apps, routes, middleware, sub-app mounts, error and not-found handlers and middleware definitions as `framework:hono:<role>`: a const bound to `new Hono()` (from `hono`, `hono/tiny` or `hono/quick`, under any name or through a namespace), `new OpenAPIHono()` or a factory's `createApp()` is an `app`, through any chain of Hono's methods that hands the app back, and so is a `basePath()` view of one; a top-level `get` / `post` / `put` / `patch` / `delete` / `options` / `all` or `on` registration is a `route`, `use` a `middleware`, `route(path, subApp)` a `mount`, `onError` an `error-handler` and `notFound` a `not-found-handler`, a chain of them one Symbol, read up to the first call that is none of Hono's registrations; a const defined with `createMiddleware` from `hono/factory`, `defineMiddleware` from `hono/handler`, a factory's `createMiddleware` or `defineMiddleware`, or typed `MiddlewareHandler` is a `middleware-definition`. A registration on a name bound by another package's import (`chai.use(x)`), or in a file that imports Express or Fastify, is left alone, as is any file importing neither router in a package that depends on Hono and on one of them.
  
  Each route names the handlers ahead of its last as its middleware and calls every handler it hands Hono, what a spread array, `composeHandlers`, `defineHandler` or a factory's `createHandlers` is handed included, so removing a guard is a logic change and a handler's effects reach the route. A first argument is the path where it is a string or a `const` the module binds to one, a handler where the module binds it to a function or a call, and otherwise a path the module does not spell when more arguments follow it. Where a chain makes more than one registration, each name follows every method and path the registration answers, written as one string literal (`"get /a" requireUser`), so a guard moving between two routes of one chain is a logic change.
  
  Each route declares where Hono serves it, behind every `basePath` and under every `route()` mount the scan reads (under `*/` where the mount's path is not spelled), an optional last parameter as two paths, so a `fetch` or axios request is matched to the route that serves it; an app the module exports by default, writes as its default export's `fetch`, or hands to `serve` or `handle` is served from the root, and an app and its views share their routes wherever either is mounted. The report counts Hono apps, routes, middleware and error and not-found handlers as entry points, and names a Slice after the route or app it starts from, by its methods in code-unit order and the path the scan serves it at (`DELETE /api/orders/{id}`), or, where that is no one path known from the root, the path its registration writes, which a Symbol registering one route at one path records with its methods in `derivedBy`.
  
  `@aburi/lang-typescript` promotes top-level `onError` and `notFound` calls to registration Symbols on any receiver, as it does every other registration method, so such a call on another library's object (`socket.onError(cb)`) gets a Symbol of its own instead of being part of `<module>`. It also promotes `on` where it is handed a path and then a handler: a string starting `/`, `*` alone, a name a module-level `const` binds to one of those, or an array of them. An `on` handed an event and a listener (`process.on("SIGTERM", h)`) stays the module's.
  
  `@aburi/core` exports `packageName` and `isRelativeSpecifier`, and places the scopes inside a ring of mounts through the scope the ring closes at, so what a ring's member mounts is served under the member's prefixes rather than wherever the walk first met the ring.
  
  `aburi init` writes `framework-hono` for a `hono` dependency, and writes `framework-express`, which reads a route call on any receiver, after every other framework plugin but those of the frameworks another detected one is built on, so in a package depending on Hono and Express a Hono app's routes are not taken as Express's.

### Patch Changes

- Updated dependencies: `@aburi/core@0.11.0`, `@aburi/types@0.11.0`
