# @aburi/framework-gin

gin framework plugin for `@aburi/core`, for workspaces read with `@aburi/lang-go`.
Classifies gin's engines and groups, the handlers and the middleware they run and
the functions that register them into `framework:gin:*` extKinds, names what each
route runs behind, links it to the functions gin calls for it, so their effects
reach it, and declares the path each handler is served at, so a `fetch` or axios
request in the workspace is matched to it.

Recognised shapes:

| Source shape | `extKind` | Signal |
|---|---|---|
| `var engine = gin.New()`, `var typed *gin.Engine` | `framework:gin:engine` | a package variable of the type, or made by `gin.New` or `gin.Default` |
| `var api = engine.Group("/api")`, `var typed *gin.RouterGroup` | `framework:gin:group` | a package variable of the type, or made by `Group` |
| `func show(c *gin.Context)`, `func show() gin.HandlerFunc` | `framework:gin:handler` | a function or a method that takes the context alone and gives nothing, or that gives a `gin.HandlerFunc` |
| the same, calling `c.Next()`, or handed a `gin.HandlerFunc` | `framework:gin:middleware` | it hands the request on, or wraps what does |
| `func setup() *gin.Engine { r := gin.Default(); r.GET("/users", list); … }` | `framework:gin:factory` | a function that makes an engine |
| `func register(rg *gin.RouterGroup) { rg.GET("/users", list) }` | `framework:gin:registrar` | a function or a method that registers routes, files or middleware on an engine or a group, or hands one on |

gin is known by its import path, under whatever name the file imports it.

## Confidence

A classification is `high` where the file itself says that a value is gin's: by a
type, by what makes it, or by what a function of the file gives. In Go a struct's
fields are often declared in another file of the package (`s.router.GET(…)` beside
`type Server struct { router *gin.Engine }` elsewhere), and the scan reads one file
at a time. Such a value is read as a router at `medium`, by the calls made on it,
where the file imports gin or its Component records gin and neither Echo nor Fiber,
whose calls read the same; only where a route is registered on it by a path the file
writes and something that can be a handler; and never in a `_test.go` file, whose
HTTP clients have methods of the same names.

## Routes

Each handler is declared at the path gin serves it at:

- `GET`, `POST` and the other methods, `Any`, `Handle("PUT", …)` and
  `Match([]string{…}, …)`; a method the file does not say is any method;
- under the path of every `Group` it is in, constants of the file and `+` read;
- through the functions a router is handed to, across packages:
  `handlers.Register(r.Group("/api"))` puts under `/api` what `Register` registers,
  and so does a method of a value (`users.Register(api)`), by the type the value is
  declared with, by the function that made it, or, for another package's variable
  (`ctl.Users.Register(api)`), by what that package declares it as;
- a name assigned again (`rg = rg.Group("/users", requireUser)`) is what it was last
  given, and a struct that embeds an engine or a group (`type Server struct {
  *gin.Engine }`) registers as that one;
- `:id` is a parameter and `*path` the rest of the path. A path that starts with
  something the file does not say is under a prefix the scan does not know
  (`*/users`), as is what a function registers on an engine or a group when it was
  handed several at different paths;
- `Static`, `StaticFS`, `StaticFile` and `StaticFileFS` are `GET` routes of the
  function that registers them.

The handler is the function that answers: `users.List` and `s.show()` by the type
their value has, `gin.WrapF(show)` and `gin.HandlerFunc(show)` as `show`, and
`timed(show)` as `show` where the file says `show` is a function. A handler written
in place is the registering function's own code, which lists the route itself.

## Middleware

The function that registers routes names what gin runs ahead of each, behind the
route's method and path, and what `Use` puts ahead of everything an engine serves
under `"use /"`:

```go
func setup() *gin.Engine {
	r := gin.Default()
	r.Use(audit)
	api := r.Group("/api", requireUser)
	api.GET("/items", list)
	api.DELETE("/items/:id", requireRole("admin"), remove)
	return r
}
// "use /" audit
// "get /api/items" requireUser
// "delete /api/items/{id}" requireUser
// "delete /api/items/{id}" requireRole("admin")
```

gin gives a route the middleware its group has by the time it is registered, and so
does the plugin: a `Use` written after a route is not named on it. So taking
`requireRole("admin")` off a route, or moving the route above the `Use` that guards
it, is a logic change of the function that registers it.

Each middleware handed by name is a call the registering function makes, so what
`requireUser` reads is a propagated effect of it.

## Not classified today

- A handler's own Symbol does not name the middleware its route runs behind; the
  function that registers it does.
- A path that holds text beside a parameter (`/files/:name:raw`), and one a table
  holds that a loop registers (`r.GET(t.path, t.handler)`): the route is named
  `"get <computed>"` in `middleware`, and declares no path.
- `NoRoute` and `NoMethod`, which answer what no route does.
- Echo, Fiber and chi.

## Install

```bash
pnpm add -D @aburi/framework-gin @aburi/lang-go
```

## Usage

```ts
import { ginFrameworkPlugin } from "@aburi/framework-gin"
```

The plugin's `provides.frameworks: ["gin"]` matches the framework `@aburi/lang-go`
records for a module whose `go.mod` requires gin, and `aburi init` proposes it there.

## See also

- [`docs/design/lang-plugin.md`](../../docs/design/lang-plugin.md): the framework `classifySymbol` contract this plugin implements.
- [`docs/design/endpoint-matching.md`](../../docs/design/endpoint-matching.md): how the routes it declares are matched to requests.
- [`docs/design/lang-go.md`](../../docs/design/lang-go.md): how Go is read.
