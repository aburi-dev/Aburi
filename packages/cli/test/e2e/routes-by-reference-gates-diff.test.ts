import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { type Files, saidOfEdit } from "./request-gates"

const workspace = useScratchWorkspace("reference-gates")

const DEPENDENCIES = [
  "from fastapi import HTTPException",
  "def get_user(token: str):",
  "    if not token:",
  "        raise HTTPException(401)",
  "def audit():",
  "    print('asked')",
]
const users = (router: string, ...registered: string[]) => [
  "from fastapi import APIRouter, Depends",
  "from .deps import audit, get_user",
  router,
  ...registered,
]
const fastapi = (...registered: string[]) => [
  "from fastapi import Depends, FastAPI",
  "from fastapi.middleware.cors import CORSMiddleware",
  "from . import users",
  "from .deps import audit, get_user",
  ...registered,
]
const SHOW = ['@router.get("/{id}")', "def show(id: int):", "    return id"]
const READ = ["def read():", "    return []"]
const HEALTH = ['@app.get("/health")', "def health():", "    return 1"]
const inFastapi = (usersFile: string[], main: string[]): Files => ({
  "shop/__init__.py": [],
  "shop/deps.py": DEPENDENCIES,
  "shop/users.py": usersFile,
  "shop/main.py": main,
})
const ROUTER = 'router = APIRouter(prefix="/users")'
const GUARDED_ROUTER = 'router = APIRouter(prefix="/users", dependencies=[Depends(get_user)])'
const INCLUDING = ["app = FastAPI()", 'app.include_router(users.router, prefix="/v1")']

const flask = (admin: string[], ...app: string[]): Files => ({
  "shop/__init__.py": [],
  "shop/auth.py": [
    "from functools import wraps",
    "def login_required(view):",
    "    @wraps(view)",
    "    def guarded(*args):",
    "        return view(*args)",
    "    return guarded",
  ],
  "shop/admin.py": [
    "from flask import Blueprint, abort",
    "from .auth import login_required",
    'bp = Blueprint("admin", __name__, url_prefix="/admin")',
    ...admin,
  ],
  "shop/app.py": [
    "from flask import Flask",
    "from .admin import bp",
    "app = Flask(__name__)",
    "app.register_blueprint(bp)",
    ...app,
  ],
})
const REMOVE = ['@bp.delete("/<int:id>")', "def remove(id):", "    return str(id)"]
const requireAdmin = (hook: string) => [`@bp.${hook}`, "def require_admin():", "    abort(403)"]
const FLASK_HEALTH = ['@app.get("/health")', "def health():", "    return 'ok'"]

const django = (patterns: string, settings: string[] = []): Files => ({
  "shop/__init__.py": [],
  "shop/settings.py": ['ROOT_URLCONF = "shop.urls"', ...settings],
  "shop/urls.py": [
    "from django.contrib.auth.decorators import login_required",
    "from django.urls import path",
    "from . import views",
    `urlpatterns = [${patterns}]`,
  ],
  "shop/views.py": [
    "from django.http import JsonResponse",
    "from django.views import View",
    "def secret(request):",
    "    return JsonResponse({})",
    "class Users(View):",
    "    def get(self, request):",
    "        return JsonResponse({})",
  ],
})

const gin = (main: string[], ...routes: string[]): Files => ({
  "go.mod": ["module shop", "go 1.22", "require github.com/gin-gonic/gin v1.9.1"],
  "main.go": [
    "package main",
    'import "github.com/gin-gonic/gin"',
    "func main() {",
    "\tr := gin.New()",
    ...main,
    "\tr.Run()",
    "}",
    "func show(c *gin.Context) { c.JSON(200, 1) }",
    "func health(c *gin.Context) { c.JSON(200, 1) }",
    "func Limit(n int) gin.HandlerFunc { return func(c *gin.Context) { c.Next() } }",
  ],
  "auth.go": [
    "package main",
    'import "github.com/gin-gonic/gin"',
    "func Auth(role string) gin.HandlerFunc {",
    "\treturn func(c *gin.Context) {",
    '\t\tif c.GetHeader(role) == "" {',
    "\t\t\tc.Abort()",
    "\t\t}",
    "\t}",
    "}",
  ],
  "routes.go": [
    "package main",
    'import "github.com/gin-gonic/gin"',
    "func Register(rg *gin.RouterGroup) {",
    ...routes,
    "}",
    "func files(c *gin.Context) { c.JSON(200, 1) }",
  ],
})
const GIN_FILES = '\trg.GET("/files/*path", files)'

const axum = (app: string, router: string, guard = "auth"): Files => ({
  "Cargo.toml": [
    "[package]",
    'name = "shop"',
    'version = "0.1.0"',
    "[dependencies]",
    'axum = "0.8"',
  ],
  "src/main.rs": [
    "use axum::{middleware, routing::get, Router};",
    "mod users;",
    `async fn main() { let app = Router::new().nest("/users", users::router()).route("/health", get(health))${app}; serve(app).await; }`,
    "async fn health() -> String { fetch().await }",
    `pub async fn ${guard}(req: Request, next: Next) -> Response { if req.headers().is_empty() { return deny(); } next.run(req).await }`,
  ],
  "src/users.rs": [
    "use axum::{middleware, routing::get, Router};",
    `pub fn router() -> Router { Router::new()${router} }`,
    "async fn list() -> String { fetch().await }",
    "async fn show() -> String { fetch().await }",
  ],
})
const AXUM_USERS = '.route("/", get(list)).route("/{id}", get(show))'
const authLayer = (guard = "auth") => `.layer(middleware::from_fn(crate::${guard}))`

describe("--fail-on middleware-removed, where functions are routed by reference", () => {
  it.each<[string, Files, Files, string[]]>([
    [
      "a path operation, what its parameter depended on",
      inFastapi(
        users(
          ROUTER,
          '@router.get("/{id}")',
          "def show(id: int, user=Depends(get_user)):",
          "    return id",
        ),
        fastapi(...INCLUDING),
      ),
      inFastapi(users(ROUTER, ...SHOW), fastapi(...INCLUDING)),
      ["  py:shop/users.py#show (get_user)"],
    ],
    [
      "a FastAPI router, for the routes registered on it",
      inFastapi(users(GUARDED_ROUTER, ...SHOW), fastapi(...INCLUDING)),
      inFastapi(users(ROUTER, ...SHOW), fastapi(...INCLUDING)),
      ['  py:shop/users.py#router ("use /users" get_user)'],
    ],
    [
      "the inclusion of a FastAPI router, whose routes the including file does not name",
      inFastapi(
        users(ROUTER, ...SHOW),
        fastapi(
          "app = FastAPI()",
          'app.include_router(users.router, prefix="/v1", dependencies=[Depends(get_user)])',
          ...HEALTH,
        ),
      ),
      inFastapi(users(ROUTER, ...SHOW), fastapi(...INCLUDING, ...HEALTH)),
      ['  py:shop/main.py#<module> ("use /v1" get_user)'],
    ],
    [
      "a FastAPI app that adds one with other options",
      inFastapi(
        users(ROUTER, ...SHOW),
        fastapi(
          ...INCLUDING,
          'app.add_middleware(CORSMiddleware, allow_origins=["https://shop.example"])',
        ),
      ),
      inFastapi(
        users(ROUTER, ...SHOW),
        fastapi(...INCLUDING, 'app.add_middleware(CORSMiddleware, allow_origins=["*"])'),
      ),
      [
        '  py:shop/main.py#<module> ("use /" CORSMiddleware(allow_origins=["https://shop.example"]))',
      ],
    ],
    [
      "a function a router registers by reference",
      inFastapi(
        users(
          ROUTER,
          ...READ,
          'router.add_api_route("/all/{kind}", read, dependencies=[Depends(get_user)])',
        ),
        fastapi(...INCLUDING),
      ),
      inFastapi(
        users(ROUTER, ...READ, 'router.add_api_route("/all/{sort}", read)'),
        fastapi(...INCLUDING),
      ),
      ['  py:shop/users.py#<module> ("get /users/all/{kind}" get_user)'],
    ],
    [
      "a blueprint, for the views registered on it",
      flask([...requireAdmin("before_request"), ...REMOVE]),
      flask(REMOVE),
      ["  py:shop/admin.py#require_admin (no longer registered)"],
    ],
    [
      "a Flask app, by a hook that runs for its blueprint alone now",
      flask([...requireAdmin("before_app_request"), ...REMOVE], ...FLASK_HEALTH),
      flask([...requireAdmin("before_request"), ...REMOVE], ...FLASK_HEALTH),
      ["  py:shop/admin.py#require_admin (no longer registered)"],
    ],
    [
      "a Django view a pattern wrapped",
      django(
        'path("secret/<int:pk>/", login_required(views.secret)), path("users/", views.Users.as_view())',
      ),
      django('path("secret/<int:pk>/", views.secret), path("users/", views.Users.as_view())'),
      ['  py:shop/urls.py#urlpatterns ("all /secret/{pk}" login_required)'],
    ],
    [
      "a Django class view a pattern wrapped",
      django(
        'path("secret/", views.secret), path("users/", login_required(views.Users.as_view()))',
      ),
      django('path("secret/", views.secret), path("users/", views.Users.as_view())'),
      ['  py:shop/urls.py#urlpatterns ("all /users" login_required)'],
    ],
    [
      "a Django project, its views in other files",
      django('path("secret/", views.secret)', [
        'MIDDLEWARE = ["django.middleware.security.SecurityMiddleware", "django.middleware.csrf.CsrfViewMiddleware"]',
      ]),
      django('path("secret/", views.secret)', [
        'MIDDLEWARE = ["django.middleware.security.SecurityMiddleware"]',
      ]),
      ["  py:shop/settings.py#MIDDLEWARE (django.middleware.csrf.CsrfViewMiddleware)"],
    ],
    [
      "a gin engine, for the routes other functions register",
      gin(['\tr.Use(Auth("admin"))', '\tRegister(r.Group("/v1"))'], GIN_FILES),
      gin(['\tRegister(r.Group("/v1"))'], GIN_FILES),
      ['  go:main.go#main ("use /" Auth("admin"))'],
    ],
    [
      "one gin route, and not the others of its function",
      gin(['\tr.GET("/users/:id", Auth("admin"), Limit(5), show)', '\tr.GET("/health", health)']),
      gin(['\tr.GET("/users/:id", Limit(5), show)', '\tr.GET("/health", health)']),
      ['  go:main.go#main ("get /users/{id}" Auth("admin"))'],
    ],
    [
      "a gin group a function is handed",
      gin(['\tRegister(r.Group("/v1"))'], '\trg.Use(Auth("admin"))', GIN_FILES),
      gin(['\tRegister(r.Group("/v1"))'], GIN_FILES),
      ['  go:routes.go#Register ("use /" Auth("admin"))'],
    ],
    [
      "an axum router, for each route behind its layer",
      axum("", AXUM_USERS + authLayer()),
      axum("", AXUM_USERS),
      ['  rs:src/users.rs#router ("get /" crate::auth, "get /{id}" crate::auth)'],
    ],
    [
      "an axum route put behind the layer of its router now",
      axum("", AXUM_USERS + authLayer()),
      axum("", `.route("/", get(list))${authLayer()}.route("/{id}", get(show))`),
      ['  rs:src/users.rs#router ("get /{id}" crate::auth)'],
    ],
  ])("names what was lost by %s", async (_, before, after, lines) => {
    expect(await saidOfEdit(workspace, "middleware-removed", before, after)).toEqual(lines)
  })

  it.each<[string, Files, Files]>([
    [
      "the dependency of a FastAPI router moved to its one route",
      inFastapi(users(GUARDED_ROUTER, ...SHOW), fastapi(...INCLUDING)),
      inFastapi(
        users(
          ROUTER,
          '@router.get("/{id}")',
          "def show(id: int, user=Depends(get_user)):",
          "    return id",
        ),
        fastapi(...INCLUDING),
      ),
    ],
    [
      "the dependency of a FastAPI router moved to where an app includes it",
      inFastapi(users(GUARDED_ROUTER, ...SHOW), fastapi(...INCLUDING)),
      inFastapi(
        users(ROUTER, ...SHOW),
        fastapi(
          "app = FastAPI()",
          'app.include_router(users.router, prefix="/v1", dependencies=[Depends(get_user)])',
        ),
      ),
    ],
    [
      "a guarded function no router registers any more",
      inFastapi(
        users(
          ROUTER,
          ...SHOW,
          ...READ,
          'router.add_api_route("/all", read, dependencies=[Depends(get_user)])',
        ),
        fastapi(...INCLUDING),
      ),
      inFastapi(users(ROUTER, ...SHOW, ...READ), fastapi(...INCLUDING)),
    ],
    [
      "a WebSocket gone with its guard",
      inFastapi(
        users(ROUTER, ...SHOW),
        fastapi(
          ...INCLUDING,
          "async def feed(socket, user=Depends(get_user)):",
          "    await socket.accept()",
          'app.add_api_websocket_route("/feed", feed)',
        ),
      ),
      inFastapi(users(ROUTER, ...SHOW), fastapi(...INCLUDING)),
    ],
    [
      "a blueprint's hook registered by reference",
      flask([...requireAdmin("before_request"), ...REMOVE]),
      flask([
        ...requireAdmin("before_request").slice(1),
        "bp.before_request(require_admin)",
        ...REMOVE,
      ]),
    ],
    [
      "a Django pattern and the guard it wrapped its view in gone",
      django(
        'path("secret/", login_required(views.secret)), path("users/", views.Users.as_view())',
      ),
      django('path("users/", views.Users.as_view())'),
    ],
    [
      "the decorator of a Django pattern moved to its view",
      django('path("secret/", login_required(views.secret))'),
      {
        ...django('path("secret/", views.secret)'),
        "shop/views.py": [
          "from django.contrib.auth.decorators import login_required",
          "from django.http import JsonResponse",
          "@login_required",
          "def secret(request):",
          "    return JsonResponse({})",
        ],
      },
    ],
    [
      "the middleware of a Django project reordered and added to",
      django('path("secret/", views.secret)', [
        'MIDDLEWARE = ["shop.audit.Audit", "shop.auth.Auth"]',
      ]),
      django('path("secret/", views.secret)', [
        'MIDDLEWARE = ["shop.auth.Auth", "shop.audit.Audit", "shop.trace.Trace"]',
      ]),
    ],
    [
      "what a gin group is handed moved to each of its routes",
      gin(['\tRegister(r.Group("/v1"))'], '\trg.Use(Auth("admin"))', GIN_FILES),
      gin(['\tRegister(r.Group("/v1"))'], '\trg.GET("/files/*path", Auth("admin"), files)'),
    ],
    [
      "a gin route gone with what ran ahead of it",
      gin(['\tr.GET("/users/:id", Auth("admin"), show)', '\tr.GET("/health", health)']),
      gin(['\tr.GET("/health", health)']),
    ],
    [
      "a gin middleware function no engine used gone",
      gin(['\tr.GET("/health", health)']),
      { ...gin(['\tr.GET("/health", health)']), "auth.go": ["package main"] },
    ],
    [
      "the layer of an axum router moved to the one it is nested in",
      axum("", AXUM_USERS + authLayer()),
      axum(authLayer(), AXUM_USERS),
    ],
    [
      "an axum middleware function renamed wherever a router is behind it",
      axum("", AXUM_USERS + authLayer()),
      axum("", AXUM_USERS + authLayer("require_user"), "require_user"),
    ],
  ])("passes %s", async (_, before, after) => {
    expect(await saidOfEdit(workspace, "middleware-removed", before, after)).toBeNull()
  })
})
