# @aburi/framework-react-router

## 0.2.0

### Minor Changes

- c166827: The options of a middleware are part of its name, so changing one is a logic change. `cors({ origin: "https://app.example.com", credentials: true })` was `cors(…)`, and rewriting its `origin` to `"*"` or a rate limit from 5 to 5000 was listed under Other code changes, where `--fail-on logic-changed` does not look. The name now holds what the middleware is handed: `cors({ credentials: true, origin: "*" })`. It is composed from the syntax tree, with an object's members in key order and strings in double quotes, so a formatter, a comment or two keys swapped change nothing. A function among the options is `…`, since its body is read as code of the route. The report cuts a name past 200 characters around the option that changed.
  
  A route handler, page, data function or server action in Next.js, a route module's export in React Router, a `load`, handler, action or hook in SvelteKit, and a Nitro route name the functions of your own they are wrapped in, each with its options: `export const POST = withAuth(async (req) => { … }, { role: "admin" })` lists `withAuth(…, { role: "admin" })` as its middleware. Handing the wrapper another role is a logic change, where it was a change of syntax. In Next.js, React Router and SvelteKit a function handed to a wrapper by name (`withAuth(listUsers)`) is called by the symbol too, so its effects reach the route.
  
  `@aburi/core` exports `wrappingOf` and `wrappingOfDeclared`, which give a framework plugin the names of such wrappers and the calls that go with them, and `wrapperName`, `curriedArguments`, `heldValue` and `canonicalNumber`, which read one call, one binding and one number.
  
  The stored `logic` fingerprint of a symbol with such middleware moves, so a diff against an IR an earlier release wrote reports those symbols as changed once.
- a80e796: **framework-react-router** declares what a route module serves: its `loader` answers `GET` and its `action` `POST`, `PUT`, `PATCH` and `DELETE` at each path the route config or the module's file name routes it at. A `fetch("/shop/orders/42", { method: "POST" })` gets an edge to the `action`, and a data function whose file route moved to another URL is an API change that shows both.
  
  The route config is a Symbol of its own, `framework:react-router:routes`, whose `middleware` lists each path with the modules a request to it goes through (`"route /orders/:id" shell order`). A route moved to another URL in `app/routes.ts`, taken out of it, or put under another layout was in no section of the report; it is now a logic change of the config.
  
  **lang-typescript** reads a default export written as an array (`export default [ … ]`) as the `const` `<default>`, as it reads one written as an object or a call, with the functions written in it as its bodies. An edit to such a file, a route config or an ESLint flat config, moved no Symbol. Against a stored IR each is reported added once.
  
  **core** exports `routePathsOfSegments`, the paths a route of literal, parameter and optional segments is served at.

### Patch Changes

- Updated dependencies: `@aburi/core@0.13.0`, `@aburi/types@0.13.0`

## 0.1.1

### Patch Changes

- db941f4: Source that nests thousands of levels deep no longer overflows the stack. A union of thousands of members, a string concatenated from thousands of lines, a long `&&` condition and a long `else if` chain each nest one level per term in the syntax tree, and the plugins read them one call per level, so such a file was withdrawn with every Symbol in it and `aburi scan` exited 3. The four language plugins now read a tree of any depth, and so do the Express, Hono, React and React Router plugins that classify what it declares.
  
  A long chain of calls is read once instead of once per call: a chain of 1,000 calls took a Go file 14 seconds, past the default `parseTimeoutMs`, and takes a tenth of a second. Resolving the calls of such a chain neither overflows the stack nor grows with the cube of its length.
  
  `@aburi/core` exports what the plugins read deep source with: `walkNodes`, a walk down a tree of any depth; `Descent`, `descend` and `resultOf`, for a walk that goes on with a level once what is below it is read; and `isStringValue`, whether an expression is a string however many `+` join it.
  
  What the IR holds of a file that was read before is unchanged, but for two things in Rust. A body that ends with a block or a `match`, a comment and then a `;` no longer has its last value read as what the function returns. An `if` whose block returns, panics or exits only from inside the value an inner loop's `break` carries (`break match it.next() { Some(v) => v, None => return 0 }`) is a `guard` rather than a `branch`.
  
  A Python annotation that joins names with an operator other than `|` (`a + b`, `Optional[A & B]`) names no type, where it withdrew the file.
- 353b1ff: Every first-party plugin's manifest now carries the version of the package it ships in, where each said `0.0.0`. The IR's `generator.plugins[]`, `aburi vocab` and `aburi doctor` name the release that ran, and `aburi diff --base <ir> --head <ir>` warns when the two sides loaded different releases of a plugin, whose changed classification otherwise read as edits. A stored extraction cache is filled again once, since its entries are checked against the manifests.
  
  `defineEffectsManifest` of `@aburi/plugin-registry/plugin-input` takes the plugin's version as a required third argument, and `EffectsPluginManifest["version"]` is a `string`. A call without it is refused when the plugin loads.
- Updated dependencies: `@aburi/core@0.12.0`, `@aburi/types@0.12.0`

## 0.1.0

### Minor Changes

- 903957d: New package `@aburi/framework-react-router` classifies the exports of a React Router (framework mode) or Remix route module: `loader`, `action`, `clientLoader`, `clientAction`, `middleware`, `clientMiddleware`, the component, `ErrorBoundary`, `HydrateFallback`, `meta`, `links`, `headers`, `shouldRevalidate`, and the root module's `Layout`, each as `framework:react-router:<role>`. A module is a route module where it is the root module, the route config in `app/routes.ts` names it (`route`, `index`, `layout` and `prefix`, route objects, and `flatRoutes()`, followed through the config's own bindings), it is a file route of the directory `flatRoutes()` reads (`app/routes/` in a Remix app with no config), or it imports its generated `./+types/` types; where the config holds what the plugin cannot read, a module exporting a data function or middleware is one at low confidence. `derivedBy` names that evidence and each `route-path:<path>` the module is routed at. A loader and an action name what the module's `middleware` export holds, and a client loader and action what `clientMiddleware` holds, with a call to each, so a middleware's effects reach them and removing one is a logic change. Every role counts as an entry point in the report. Component detection now records `react-router` for `@react-router/dev` and `remix` for `@remix-run/dev`, each implying `react`, and `aburi init` writes `framework-react-router` for them, ahead of `framework-react`: `init` now writes the plugin of a framework built on another before the other's.
  
  A framework plugin can name other files of the workspace it reads to classify a file, in the new optional `companionFiles(ctx)`. The core parses each once per file with the language that reads it, hands it to every plugin as `FrameworkClassifyContext.companions` (`CompanionFile`, or `null` where no such file is found), releases the trees after classification, and records each one's content, or its absence, as a fact of the file's extraction, so an edit to a route table extracts again the files that read it and the cache keeps the rest; an extraction whose companion did not parse is not kept. Companion paths are workspace-relative POSIX paths normalised as `FileComponent.root` is, and `null` does not prove a file absent (`ignore` and the size limit give it too). `FrameworkFileContext` is the context `companionFiles` is asked with. `FrameworkClassifyContext.companions` is a required member, so a test or tool that builds the context by hand has to add it (an empty map). `@aburi/core` exports `syntaxTreeRoot`, which reads the root node of a parsed tree, `CORE_IMPLIED_FRAMEWORKS` (Aburi's own rule of which framework is built on which), and `projectRoot`, the directory a framework's conventions are read from: the nearest `package.json`'s, or the Component's root where the Component is rooted below it outside those conventions' directories.

### Patch Changes

- ef36b40: `ignoredRouteFiles` is matched with minimatch 11, out of the range of the minimatch advisories GHSA-g3hv-75wg-m249 (denial of service through globparts amplification) and GHSA-c859-jr93-m5j4 (`escape()` output that matches more or less than its input). A glob holding more than one `**` with sections of different lengths between them, such as `routes/a/**/b/**`, now leaves out every file it names; under minimatch 10 it missed some.
- Updated dependencies: `@aburi/core@0.11.0`, `@aburi/types@0.11.0`
