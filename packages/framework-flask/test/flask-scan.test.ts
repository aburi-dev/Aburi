import { langPythonPlugin } from "@aburi/lang-python"
import { type ScanExtras, scanWithoutWarnings } from "@aburi/test-harness"
import {
  classifiedIn as classifiedInFile,
  component,
  routesServed,
  symbolNamed,
  useScratchWorkspace,
} from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { flaskFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("flask-scan")

const lineup = { languages: [langPythonPlugin], frameworks: [flaskFrameworkPlugin] }

const python = (...lines: string[]) => `${lines.join("\n")}\n`

async function scanOf(files: Record<string, string>, extras: ScanExtras = {}): Promise<IR> {
  for (const [path, source] of Object.entries(files)) await workspace.writeSource(path, source)
  return scanWithoutWarnings(workspace.root, lineup, {}, extras)
}

const classifiedIn = (ir: IR, path: string) => classifiedInFile(ir, path, "framework:flask:")

const middlewareOf = (ir: IR, name: string) => symbolNamed({ ir }, name).middleware

describe("scan — what Flask is told", () => {
  it("classifies an app, a blueprint and each function their decorators register", async () => {
    const ir = await scanOf({
      "app.py": python(
        "from flask import Blueprint, Flask",
        "app = Flask(__name__)",
        'bp = Blueprint("users", __name__)',
        '@app.route("/health")',
        "def health(): ...",
        "@app.before_request",
        "def load_user(): ...",
        "@bp.after_request",
        "def tag(response): ...",
        "@app.errorhandler(404)",
        "def missing(error): ...",
        "@app.template_filter()",
        "def money(value): ...",
      ),
    })

    expect(classifiedIn(ir, "app.py")).toEqual([
      "app framework:flask:app high framework:flask:app:app",
      "bp framework:flask:blueprint high framework:flask:blueprint:blueprint",
      "health framework:flask:route high framework:flask:route:app.route",
      "load_user framework:flask:middleware high framework:flask:middleware:app.before_request",
      "missing framework:flask:error-handler high framework:flask:error-handler:app.errorhandler",
      "tag framework:flask:after-request high framework:flask:after-request:bp.after_request",
    ])
  })

  it("reads an app another module makes, whether or not the file imports Flask", async () => {
    const files = {
      "app/__init__.py": python("from flask import Flask", "app = Flask(__name__)"),
      "app/routes.py": python(
        "from app import app",
        '@app.route("/index")',
        "def index():",
        "    return 1",
      ),
    }

    const site = (...frameworks: string[]): ScanExtras => ({
      components: [component({ id: "site", name: "site", roots: ["."], frameworks })],
    })

    expect(routesServed(await scanOf(files))).toEqual([])
    const ir = await scanOf(files, site("flask"))
    expect(routesServed(ir)).toEqual(["GET /index index"])
    expect(classifiedIn(ir, "app/routes.py")).toEqual([
      "index framework:flask:route medium framework:flask:route:app.route",
    ])
    const both = await scanOf(files, site("fastapi", "flask"))
    expect(classifiedIn(both, "app/routes.py")).toEqual([])
  })
})

describe("scan — where Flask serves each view", () => {
  it("reads each method and the path of a rule", async () => {
    const ir = await scanOf({
      "app.py": python(
        "from flask import Flask",
        "app = Flask(__name__)",
        'METHODS = ["GET", "post"]',
        '@app.route("/")',
        "def index(): ...",
        '@app.route("/login", methods=("GET", "POST"))',
        "def login(): ...",
        '@app.route("/search", methods=METHODS)',
        "def search(): ...",
        '@app.route("/computed", methods=methods_of(user))',
        "def computed(): ...",
        '@app.delete("/users/<int:id>/")',
        "def remove(id): ...",
        '@app.route("/files/<path:name>")',
        "def files(name): ...",
        '@app.route("/<any(about, help):page>.html")',
        "def page(page): ...",
      ),
    })

    expect(routesServed(ir)).toEqual([
      "GET / index",
      "* /computed computed",
      "GET /files/{name...} files",
      "GET /login login",
      "POST /login login",
      "GET /search search",
      "POST /search search",
      "DELETE /users/{id} remove",
    ])
  })

  it("serves a blueprint under the prefix it is registered with, or else its own", async () => {
    const blueprint = (path: string) =>
      python(
        "from flask import Blueprint",
        `bp = Blueprint("x", __name__, url_prefix="/own")`,
        `@bp.get("${path}")`,
        "def view(): ...",
      )
    const ir = await scanOf({
      "shop/__init__.py": python(
        "from flask import Flask",
        "def create_app(config=None):",
        "    app = Flask(__name__)",
        "    from . import auth, admin",
        "    from .cart import bp as cart",
        "    app.register_blueprint(auth.bp)",
        '    app.register_blueprint(admin.bp, url_prefix="/admin")',
        '    app.register_blueprint(cart, url_prefix="/")',
        '    @app.route("/hello")',
        "    def hello(): ...",
        "    return app",
      ),
      "shop/auth.py": blueprint("/login"),
      "shop/admin.py": blueprint("/stats"),
      "shop/cart.py": blueprint("/cart"),
      "shop/unregistered.py": blueprint("/lost"),
    })

    expect(routesServed(ir)).toEqual([
      "GET */own/lost view",
      "GET /admin/stats view",
      "GET /cart view",
      "GET /hello create_app",
      "GET /own/login view",
    ])
  })

  it("serves a class view wherever a rule names it, inherited methods with its own", async () => {
    const ir = await scanOf({
      "api.py": python(
        "from flask.views import MethodView, View",
        "class Readable(MethodView):",
        "    def get(self, id=None):",
        "        return id",
        "class UserAPI(Readable):",
        "    def post(self):",
        "        return 1",
        "    def helper(self):",
        "        return 1",
        "class Report(View):",
        '    methods = ["GET", "POST"]',
        "    def dispatch_request(self):",
        "        return 1",
        "class ItemAPI(MethodView):",
        "    def get(self, id):",
        "        return id",
        "    def delete(self, id):",
        "        return id",
        "def register(app):",
        '    app.add_url_rule("/users", view_func=UserAPI.as_view("users"))',
        '    app.add_url_rule("/report", view_func=Report.as_view("report"))',
        '    items = ItemAPI.as_view("items")',
        '    app.add_url_rule("/items/<int:id>", view_func=items, methods=["GET"])',
      ),
      "main.py": python(
        "from flask import Flask",
        "from api import register",
        "app = Flask(__name__)",
        "register(app)",
      ),
    })

    expect(routesServed(ir)).toEqual([
      "GET /items/{id} ItemAPI.get",
      "GET /report Report.dispatch_request",
      "POST /report Report.dispatch_request",
      "GET /users Readable.get",
      "POST /users UserAPI.post",
    ])
    expect(classifiedIn(ir, "api.py").filter((line) => line.startsWith("UserAPI"))).toEqual([
      "UserAPI framework:flask:view high framework:flask:view:MethodView",
      "UserAPI.post framework:flask:view-method high framework:flask:view-method:post",
    ])
  })
})

describe("scan — what Flask is told in a file beside the app's", () => {
  it("serves the methods of a rule from the class's one method that answers them", async () => {
    const ir = await scanOf({
      "views.py": python(
        "from flask.views import View",
        "class Report(View):",
        "    def dispatch_request(self):",
        "        return 1",
      ),
      "app.py": python(
        "from flask import Flask",
        "import views",
        "app = Flask(__name__)",
        'app.add_url_rule("/r", view_func=views.Report.as_view("r"), methods=["GET", "POST"])',
      ),
    })

    expect(routesServed(ir)).toEqual([
      "GET /r Report.dispatch_request",
      "POST /r Report.dispatch_request",
    ])
  })

  it("serves a view from itself, and names what wraps it where a rule registers it", async () => {
    const ir = await scanOf({
      "views.py": python(
        "from flask.views import MethodView",
        "from auth import login_required, traced",
        "def secret():",
        "    return 1",
        "@login_required",
        "def show():",
        "    return 1",
        "def make_view(template):",
        "    return template",
        "class UserAPI(MethodView):",
        "    def post(self):",
        "        return 1",
      ),
      "auth.py": python("def login_required(view):", "    return view"),
      "app.py": python(
        "from flask import Flask",
        "import views",
        "from auth import login_required",
        "app = Flask(__name__)",
        'app.add_url_rule("/secret", view_func=login_required(views.secret))',
        'app.add_url_rule("/show", view_func=views.show)',
        'app.add_url_rule("/made", view_func=views.make_view("a.html"))',
        'app.add_url_rule("/users", view_func=login_required(UserAPI.as_view("u")))',
        "from views import UserAPI",
      ),
    })

    expect(routesServed(ir)).toEqual([
      "GET /made make_view",
      "GET /secret secret",
      "GET /show show",
      "POST /users UserAPI.post",
    ])
    expect(middlewareOf(ir, "<module>")).toEqual([
      '"get /secret" login_required',
      '"get /show" login_required',
      '"get /made"',
      '"all /users" login_required',
    ])
  })

  it("names the hooks another module registers on an app it imports", async () => {
    const ir = await scanOf({
      "app/__init__.py": python("from flask import Flask", "app = Flask(__name__)"),
      "app/bus.py": python("bus = EventBus()"),
      "app/hooks.py": python(
        "from flask import abort, g",
        "from app import app",
        "from app.bus import bus",
        "@app.before_request",
        "def require_login():",
        "    abort(401)",
        "@bus.before_request",
        "def heard():",
        "    return 1",
        "app.before_request(check)",
      ),
    })

    expect(classifiedIn(ir, "app/hooks.py")).toEqual([
      "<module> framework:flask:registrar high framework:flask:registrar:app.before_request",
      "require_login framework:flask:middleware high framework:flask:middleware:app.before_request",
    ])
    const hooks = ir.symbols.find(({ id }) => id === "py:app/hooks.py#<module>")
    expect(hooks?.middleware).toEqual(['"use /" check'])
  })

  it("serves what a function registers on each router it is handed", async () => {
    const ir = await scanOf({
      "app.py": python(
        "from flask import Blueprint, Flask",
        "def init(app: Flask, bp: Blueprint):",
        '    app.add_url_rule("/health", view_func=health)',
        '    bp.add_url_rule("/items", view_func=items)',
        "def health():",
        "    return 1",
        "def items():",
        "    return 1",
        "app = Flask(__name__)",
        "init(app, bp)",
      ),
    })

    expect(routesServed(ir)).toEqual(["GET */items items", "GET /health health"])
  })
})

describe("scan — what Flask runs ahead of a view", () => {
  it("names the decorators beneath the one that registers a view, and calls them", async () => {
    const ir = await scanOf({
      "app.py": python(
        "from flask import Flask",
        "app = Flask(__name__)",
        "def login_required(view):",
        "    return view",
        '@app.route("/admin")',
        "@login_required",
        '@limiter.limit("5/minute")',
        "def admin(): ...",
        "@login_required",
        '@app.route("/open")',
        "def open_to_all(): ...",
      ),
    })

    expect(middlewareOf(ir, "admin")).toEqual(["login_required", 'limiter.limit("5/minute")'])
    expect(symbolNamed({ ir }, "admin").calls).toContainEqual(
      expect.objectContaining({ target: "login_required", resolved: expect.any(String) }),
    )
    expect(middlewareOf(ir, "open_to_all")).toBeUndefined()
  })

  it("names a class view's decorators on each method, the outermost first", async () => {
    const ir = await scanOf({
      "api.py": python(
        "from flask.views import MethodView",
        "class UserAPI(MethodView):",
        "    decorators = [cached, login_required]",
        "    def get(self):",
        "        return 1",
        "    @audited",
        "    def post(self):",
        "        return 1",
      ),
    })

    expect(middlewareOf(ir, "UserAPI.get")).toEqual(["login_required", "cached"])
    expect(middlewareOf(ir, "UserAPI.post")).toEqual(["login_required", "cached", "audited"])
    expect(middlewareOf(ir, "UserAPI")).toBeUndefined()
  })

  it("names what wraps the method a class view hands each request on from", async () => {
    const ir = await scanOf({
      "base.py": python(
        "from flask.views import MethodView",
        "from auth import login_required",
        "",
        "",
        "",
        "class AuthView(MethodView):",
        "    decorators = [login_required]",
      ),
      "auth.py": python("def login_required(view):", "    return view"),
      "views.py": python(
        "from base import AuthView",
        "class Users(AuthView):",
        "    @audited",
        "    def dispatch_request(self, **kwargs):",
        "        return super().dispatch_request(**kwargs)",
        "    def get(self):",
        "        return 1",
        "from flask import g",
      ),
    })

    expect(middlewareOf(ir, "Users.get")).toEqual(["login_required", "audited"])
    // Its line is no line of the view's file.
    expect(symbolNamed({ ir }, "Users.get").calls.map(({ target }) => target)).toEqual(["audited"])
  })

  it("names a hook registered by a call under the blueprint's prefix", async () => {
    const ir = await scanOf({
      "admin.py": python(
        "from flask import Blueprint",
        'bp = Blueprint("admin", __name__, url_prefix="/admin")',
        "bp.before_request(require_admin)",
      ),
    })

    expect(middlewareOf(ir, "<module>")).toEqual(['"use /admin" require_admin'])
  })
})
