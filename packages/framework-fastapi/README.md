# @aburi/framework-fastapi

FastAPI framework plugin for `@aburi/core`, for workspaces read with
`@aburi/lang-python`. Classifies FastAPI apps, routers, path operations and the
functions that register them into `framework:fastapi:*` extKinds, names the
dependencies and middleware each runs behind, links each to the functions
FastAPI calls for it, so their effects reach it, and declares the path each
route is served at, so a `fetch` or axios request in the workspace is matched to
it.

Recognised shapes:

| Source shape | `extKind` | Signal |
|---|---|---|
| `app = FastAPI(…)`, `app = create_app()` | `framework:fastapi:app` | a module variable bound to `FastAPI`, imported under any name or through its module; or to what a function gives, where the module registers a path on it and the variable or the function is named for an app |
| `router = APIRouter(prefix="/users")` | `framework:fastapi:router` | a module variable bound to `APIRouter` |
| `@router.get("/{id}")`, `@app.api_route("/a", methods=["GET", "PUT"])` | `framework:fastapi:route` | a function under a method's decorator, or `api_route` or `route` with a path |
| `@app.websocket("/ws")` | `framework:fastapi:websocket` | a function under `websocket` or `websocket_route` with a path |
| `@app.middleware("http")` | `framework:fastapi:middleware` | a function under `middleware` |
| `@app.exception_handler(NotFound)` | `framework:fastapi:exception-handler` | a function under `exception_handler` |
| `@app.on_event("startup")` | `framework:fastapi:event-handler` | a function under `on_event` |
| `def create_app(): app = FastAPI(); …; return app` | `framework:fastapi:factory` | a function that makes an app or a router |
| `app.include_router(users.router)`, `def register_users(app: FastAPI): …` | `framework:fastapi:registrar` | a module's own statements, or a function handed an app or a router, that register routes, routers or middleware, or hand it on |

The statements a module or a function runs itself are read, those under `if`,
`try`, `with` and a `for` over a list the file writes included, so
`for module in (users, items): app.include_router(module.router)` includes both.

## Confidence

A classification is `high` in a file that imports `fastapi`. A file that imports
none is read where its Component records FastAPI and not Flask, whose decorators
read the same: `from app import app` and `@app.get("/")` is then a route at
`medium`. So is a function whose parameter only its name says is an app
(`def register(app)`), and only where it registers a path on it.

A name bound to an import of another package is no app, so a test's
`client.get("/users")` and `requests.get(url)` are left alone.

## Routes

Each route is declared at the path FastAPI serves it at:

- a router's own `prefix` leads its routes, and each `include_router(router,
  prefix=…)` or `mount(path, app)` leads that, through every file the scan
  follows a name into;
- a path is read through the constants of the file and of the workspace's
  modules it imports, `+` and f-strings, so `prefix=f"{API}/v1"` with
  `API = "/api"` is `/api/v1`. A piece no file spells, such as
  `settings.API_PREFIX` read from the environment, puts what it leads under a
  prefix the scan does not know (`*/users`), which a request reaches by the
  segments the source writes;
- `{id}` and `{id:int}` are parameters, and `{rest:path}` the rest of the path;
- a function registered by reference (`app.add_api_route("/users", users.show)`)
  lists the route itself, wherever it is written and whatever wraps it there;
- a function that makes the app stands for it: what it registers on the app and
  on the routers it makes is at the path it writes, and `register_users(app)`
  brings in what that function registers. What a function handed an app and a
  router registers on the router is under a prefix the scan does not know, where
  it includes the router nowhere;
- an app is served from the root, and a router nothing includes under a prefix
  the scan does not know.

## Middleware

A path operation names what its decorator's `dependencies` list, then what its
parameters ask for, then the decorators beneath the one that registers it:

```python
@router.delete("/{id}", dependencies=[Depends(audit)])
def remove(id: int, user: CurrentUser, db: Session = Depends(get_db)): ...
# ["audit", "get_user", "get_db"], with CurrentUser = Annotated[User, Depends(get_user)]
```

A dependency is named by what it asks for: the function of `Depends(get_user)`,
the parameter's type for a `Depends()` handed nothing, and the whole
`Security(get_user, scopes=["admin"])`, as the scopes decide what it lets
through. An `Annotated` alias is read where the file, or a module of the
workspace it imports, writes it (`CurrentUser`, `deps.CurrentUser`). Dropping one
is a logic change of the route. A WebSocket's function names what it asks for as a
path operation does, and a function registered by reference is named, with what it
asks for, by the module or the function that registers it
(`"get /read" get_user`).

An app names its `middleware=[…]` and `dependencies=[…]`, a router its
`dependencies`, and a module or a function what its `add_middleware` and
`include_router(…, dependencies=[…])` add, each behind what it covers
(`"use /admin" require_admin`). A function serving several routes puts the
method and path of each ahead of its names (`"get /a" get_user`).

## Calls

Each dependency and middleware a name reaches is a call the Symbol makes, so the
database read `get_user` makes is a propagated effect of the route it guards. Of
a class the workspace writes, the call is to the method FastAPI runs:
`RoleChecker.__call__` for `Depends(RoleChecker("admin"))`, and a middleware's
`dispatch` or `__call__`. A
dependency asked for through another module's alias is named and not called, as
the file binds no name for it.

## Not classified today

- A route's path that holds text beside a parameter (`/{name}.{extension}`): the
  function is a route, and declares no path.
- What a WebSocket serves: no request the scan reads is sent to one.
- A router included from a list another module or a call gives
  (`for router in get_routers()`).
- The dependencies of a dependency: they are its own Symbol's.
- Starlette's own routing (`Starlette(routes=[Route(…)])`), and a class-based
  view of a library built on FastAPI.

## Install

```bash
pnpm add -D @aburi/framework-fastapi @aburi/lang-python
```

## Usage

```ts
import { fastapiFrameworkPlugin } from "@aburi/framework-fastapi"
```

The plugin's `provides.frameworks: ["fastapi"]` matches the framework
`@aburi/lang-python` records for a project whose `pyproject.toml` depends on
FastAPI, and `aburi init` proposes it there. In a repository that writes its
dependencies in `requirements.txt` alone, add `"@aburi/framework-fastapi"` to
the `frameworks` array of `aburi.json` by hand.

## See also

- [`docs/design/lang-plugin.md`](../../docs/design/lang-plugin.md): the framework `classifySymbol` contract this plugin implements.
- [`docs/design/endpoint-matching.md`](../../docs/design/endpoint-matching.md): how the routes it declares are matched to requests.
- [`docs/design/lang-python.md`](../../docs/design/lang-python.md): how Python is read.
