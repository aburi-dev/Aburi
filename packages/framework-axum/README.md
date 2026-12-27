# @aburi/framework-axum

axum framework plugin for `@aburi/core`, for workspaces read with
`@aburi/lang-rust`. Classifies the handlers, middleware and extractors a request
runs through and the functions that build a `Router` into `framework:axum:*`
extKinds, names the layers around each route and the extractors each handler asks
for, links them to the functions axum calls, so their effects reach the route, and
declares the path each handler is served at, so a `fetch` or axios request in the
workspace is matched to it.

Recognised shapes:

| Source shape | `extKind` | Signal |
|---|---|---|
| `async fn show(Path(id): Path<i64>) -> Json<User>` | `framework:axum:handler` | an `async fn` that takes one of axum's extractors or a type this file reads off a request, answers with one of its responses (`Json`, `Html`, `impl IntoResponse`, …), is under `#[debug_handler]`, or is registered on a route of the file |
| `async fn auth(req: Request, next: Next) -> Response` | `framework:axum:middleware` | an `async fn` that takes `Next` or a `Response`, or gives a `Request` |
| `impl FromRequestParts<S> for User { async fn from_request_parts(…) }` | `framework:axum:extractor` | the method of `FromRequestParts`, `FromRequest` or their `Optional…` forms that reads the type |
| `fn routes() -> Router { Router::new().route("/users", get(list)) }` | `framework:axum:registrar` | a function that registers routes, nested routers, services or layers, on a `Router` or a `MethodRouter` it makes, is handed or holds |

A function that takes a reference, a raw pointer or an `impl Trait` is no handler: axum
hands one only values it reads off the request.

A name is axum's where the file's `use` or its path says it is, from `axum`,
`axum_core` or `axum_extra`. In a Component that depends on axum, a name no `use`
explains, one a glob (`use crate::prelude::*`) may have brought in, is read as axum's
too; one another crate, a module of the workspace (`use crate::state::State`) or the
file itself declares never is, but for a `Router` that routes are registered on. A
function gives a router where its return type says so, through an alias of the file's
(`type AppRouter = Router<App>`), or where it gives back one it makes, whatever name the
type has.

## Routes

Each handler is declared at the path axum serves it at:

- by each method of its `MethodRouter`: `get(show).delete(remove)`, `any(show)`,
  `on(MethodFilter::PUT.or(MethodFilter::PATCH), save)`, and one held under a name or
  merged with another;
- under every `nest` its router is in, and beside what `merge` adds; a router cloned
  and nested twice is served at both paths, and one assigned in a branch
  (`if beta() { app = app.route(…) }`) serves what each branch adds;
- through the functions that give routers, across modules and files:
  `.nest("/users", users::routes())` puts under `/users` what `routes` registers. What
  a function registers on a router it is handed is placed where its caller puts it, and
  a router nothing the scan reads nests or serves is under a prefix it does not know;
- `{id}` and `:id` are parameters, `{*rest}` and `*rest` the rest of the path, so
  axum 0.7's and 0.8's syntax read the same. Constants, `concat!` and `format!` are
  read; a path that starts with something the file does not say is under a prefix the
  scan does not know (`*/users`);
- a closure, `get_service`, `route_service` and `nest_service` are routes of the
  function that registers them;
- what a function under `#[test]`, `#[tokio::test]` or `#[cfg(test)]` registers is the
  test's own (`testCode`): no handler of the service is served where a unit test puts it.

## Middleware

The function that builds a router names the layers around each of its routes, behind
the route's method and path, in the order a request meets them. A `layer` is around
the routes registered before it, and the last one put on is met first:

```rust
Router::new()
    .route("/orders", get(list).post(create))
    .route_layer(from_fn(require_user))
    .layer(TraceLayer::new_for_http())
    .route("/health", get(health))
// "get /orders" TraceLayer::new_for_http()
// "get /orders" require_user
// "post /orders" TraceLayer::new_for_http()
// "post /orders" require_user
// "get /health"
```

So a route moved below the `layer` that guards it is a logic change. A
`ServiceBuilder` and a tuple are read in the order they are written, a layer on a
`MethodRouter` or on one handler is around that route alone, and
`from_extractor::<User>()` is named by the type it extracts.

A handler names what each of its own arguments is read off the request by, axum's own
extractors and plain data (`Bytes`, `HeaderMap`) aside, so taking `user: AuthUser` out
of a handler, the guard most axum services write, is a logic change of the handler and
not of its signature alone:

```rust
async fn remove(user: AuthUser, Path(id): Path<i64>, State(app): State<App>) -> Json<()>
// ["AuthUser"]
```

Each of these is a call: a function a layer runs, and the `from_request_parts` or
`from_request` that reads an argument's type. What `AuthUser` reads from the database is
a propagated effect of every handler that asks for it.

## Not classified today

- A handler's own Symbol does not name the layers around its route; the function that
  builds the router does.
- `fallback`, which answers what no route does, declares no route.
- Text beside a parameter in one segment (`/{id}.json`): the route is named
  `"get <computed>"` in `middleware`, and declares no path.
- `axum-extra`'s typed paths (`typed_get`), `utoipa-axum` and `aide`, which register
  through routers of their own.
- What a macro of the workspace expands to.
- actix-web, Rocket and warp.

## Install

```bash
pnpm add -D @aburi/framework-axum @aburi/lang-rust
```

## Usage

```ts
import { axumFrameworkPlugin } from "@aburi/framework-axum"
```

The plugin's `provides.frameworks: ["axum"]` matches the framework `@aburi/lang-rust`
records for a package whose `Cargo.toml` depends on axum, and `aburi init` proposes it
there.

## See also

- [`docs/design/lang-plugin.md`](../../docs/design/lang-plugin.md): the framework `classifySymbol` contract this plugin implements.
- [`docs/design/endpoint-matching.md`](../../docs/design/endpoint-matching.md): how the routes it declares are matched to requests.
- [`docs/design/lang-rust.md`](../../docs/design/lang-rust.md): how Rust is read.
