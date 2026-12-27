# @aburi/framework-flask

Flask framework plugin for `@aburi/core`, for workspaces read with
`@aburi/lang-python`. Classifies Flask apps, blueprints, views, class views and
the functions that register them into `framework:flask:*` extKinds, names the
decorators each view runs behind, links each to the functions Flask calls for
it, so their effects reach it, and declares the path each view is served at, so
a `fetch` or axios request in the workspace is matched to it.

Recognised shapes:

| Source shape | `extKind` | Signal |
|---|---|---|
| `app = Flask(__name__)`, `app = create_app()` | `framework:flask:app` | a module variable bound to `Flask`, imported under any name or through its module; or to what a function gives, where the module registers a path on it and the variable or the function is named for an app |
| `bp = Blueprint("users", __name__, url_prefix="/users")` | `framework:flask:blueprint` | a module variable bound to `Blueprint` |
| `@bp.route("/", methods=["GET", "POST"])`, `@bp.get("/")` | `framework:flask:route` | a function under `route` or a method's decorator with a rule |
| `class UserAPI(MethodView)`, `class Report(View)` | `framework:flask:view` | a class that inherits from Flask's `MethodView` or `View`, through the workspace's own bases included |
| its `get`, `post`, …, or its `dispatch_request` | `framework:flask:view-method` | a method such a class answers requests with |
| `@bp.before_request`, `@bp.before_app_request` | `framework:flask:middleware` | a function under either |
| `@bp.after_request`, `@bp.teardown_request` and their `app` forms | `framework:flask:after-request` | a function under one of them |
| `@app.errorhandler(404)`, `@bp.app_errorhandler(404)` | `framework:flask:error-handler` | a function under either |
| `def create_app(): app = Flask(__name__); …; return app` | `framework:flask:factory` | a function that makes an app or a blueprint |
| `app.register_blueprint(bp)`, `def register(app): …` | `framework:flask:registrar` | a module's own statements, or a function handed an app or a blueprint, that register rules, blueprints or hooks, or hand it on |

The statements a module or a function runs itself are read, those under `if`,
`try`, `with` and a `for` over a list the file writes included.

## Confidence

A classification is `high` in a file that imports `flask`. A file that imports
none is read where its Component records Flask and not FastAPI, whose decorators
read the same: in Flask's own package layout, `from app import app` and
`@app.route("/index")` is a view at `medium`. So is a function whose parameter
only its name says is an app (`def register(app)`), and only where it registers a
rule on it.

## Routes

Each view is declared at the path Flask serves it at:

- a rule serves `GET` where it lists no `methods`, each it lists, and any method
  where the file does not say which it lists;
- a blueprint is served under the `url_prefix` it is registered with, or, where
  `register_blueprint` hands none, its own; a blueprint registered on a
  blueprint is under both, and one nothing registers is under a prefix the scan
  does not know (`*/users`);
- `<id>` and `<int:id>` are parameters, and `<path:rest>` the rest of the path; a
  rule is read through the constants of the file and of the workspace's modules
  it imports, `+` and f-strings;
- `add_url_rule("/users", view_func=users.show)` serves the function it names,
  wherever it is written, and `view_func=UserAPI.as_view("users")` each method the
  class answers, those it inherits from the workspace's classes included, or the
  ones `methods` lists; `items = ItemAPI.as_view("items")` handed under its name
  reads the same, and so does one that is wrapped (`login_required(users.show)`);
- a function handed an app and a blueprint serves what it registers on the
  blueprint under a prefix the scan does not know, where it registers the
  blueprint nowhere.

## Middleware

A view names the decorators beneath the one that registers it, in the order they
are written, so taking `@login_required` off a view is a logic change of it:

```python
@app.route("/admin")
@login_required
@limiter.limit("5/minute")
def admin(): ...
# ["login_required", "limiter.limit(\"5/minute\")"]
```

One written above `@app.route` is not named: Flask has registered the function
under it already, so it guards nothing. A class view's `decorators` are named on
each method, the last of the list first, as it wraps the others, and then the
method's own, with what decorates a `dispatch_request` the class writes over
`MethodView`'s between the two. A view registered by a call is named by the
module, or the function, that registers it, behind the rule, with what wraps it
there and what decorates it (`"get /admin" login_required`). A hook registered by a call (`bp.before_request(require_admin)`) is
named by the module, or the function, that registers it, behind the blueprint's
prefix (`"use /admin" require_admin`).

## Calls

Each decorator named is a call the view makes, so the session a
`login_required` loads is a propagated effect of the views it guards.

## Not classified today

- A rule that holds text beside a parameter (`/<page>.html`): the function is a
  route, and declares no path.
- The rules Flask-RESTful, Flask-RESTX and Flask-AppBuilder register on an `Api`
  or an `AppBuilder` of their own.
- What a decorator of a class in another file calls: it is named on the view, whose
  file has no line that names it.
- The hooks a blueprint's decorators register, on its routes: a function under
  `@bp.before_request` is a Symbol of its own, and its rules are read there.
- A blueprint's `subdomain` and an app's `APPLICATION_ROOT`.

## Install

```bash
pnpm add -D @aburi/framework-flask @aburi/lang-python
```

## Usage

```ts
import { flaskFrameworkPlugin } from "@aburi/framework-flask"
```

The plugin's `provides.frameworks: ["flask"]` matches the framework
`@aburi/lang-python` records for a project whose `pyproject.toml` depends on
Flask, and `aburi init` proposes it there. In a repository that writes its
dependencies in `requirements.txt` alone, add `"@aburi/framework-flask"` to the
`frameworks` array of `aburi.json` by hand.

## See also

- [`docs/design/lang-plugin.md`](../../docs/design/lang-plugin.md): the framework `classifySymbol` contract this plugin implements.
- [`docs/design/endpoint-matching.md`](../../docs/design/endpoint-matching.md): how the routes it declares are matched to requests.
- [`docs/design/lang-python.md`](../../docs/design/lang-python.md): how Python is read.
