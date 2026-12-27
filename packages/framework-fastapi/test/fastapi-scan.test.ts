import { langPythonPlugin } from "@aburi/lang-python"
import { scanWithoutWarnings } from "@aburi/test-harness"
import {
  classifiedIn as classifiedInFile,
  routesServed,
  symbolNamed,
  useScratchWorkspace,
} from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { fastapiFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("fastapi-scan")

const lineup = { languages: [langPythonPlugin], frameworks: [fastapiFrameworkPlugin] }

const python = (...lines: string[]) => `${lines.join("\n")}\n`

async function scanOf(files: Record<string, string>): Promise<IR> {
  for (const [path, source] of Object.entries(files)) await workspace.writeSource(path, source)
  return scanWithoutWarnings(workspace.root, lineup)
}

const classifiedIn = (ir: IR, path: string) => classifiedInFile(ir, path, "framework:fastapi:")

const middlewareOf = (ir: IR, name: string) => symbolNamed({ ir }, name).middleware

describe("scan — what FastAPI is told", () => {
  it("classifies an app and each function its decorators register", async () => {
    const ir = await scanOf({
      "main.py": python(
        "from fastapi import FastAPI",
        "app = FastAPI()",
        '@app.get("/health")',
        "async def health():",
        "    return {}",
        '@app.websocket("/ws")',
        "async def ws(socket):",
        "    await socket.accept()",
        '@app.middleware("http")',
        "async def timed(request, call_next):",
        "    return await call_next(request)",
        "@app.exception_handler(ValueError)",
        "async def refused(request, error):",
        "    return None",
        '@app.on_event("startup")',
        "def connect():",
        "    pass",
        "def helper():",
        "    pass",
      ),
    })

    expect(classifiedIn(ir, "main.py")).toEqual([
      "app framework:fastapi:app high framework:fastapi:app:app",
      "connect framework:fastapi:event-handler high framework:fastapi:event-handler:app.on_event",
      "health framework:fastapi:route high framework:fastapi:route:app.get",
      "refused framework:fastapi:exception-handler high framework:fastapi:exception-handler:app.exception_handler",
      "timed framework:fastapi:middleware high framework:fastapi:middleware:app.middleware",
      "ws framework:fastapi:websocket high framework:fastapi:websocket:app.websocket",
    ])
    expect(routesServed(ir)).toEqual(["GET /health health"])
  })

  it.each([
    ["another library's decorator", "from mocks import mock", '@mock.patch("app.users.find")'],
    ["a decorator that says no path", "from cachetools import cache", "@cache.get(KEY)"],
  ])("leaves %s alone", async (_, imported, decorator) => {
    const ir = await scanOf({
      "main.py": python("import fastapi", imported, decorator, "def find():", "    pass"),
    })

    expect(classifiedIn(ir, "main.py")).toEqual([])
  })

  it.each([
    [
      "an HTTP client's session",
      [
        "def make():",
        "    session = requests.Session()",
        '    session.mount("https://", HTTPAdapter(max_retries=3))',
        "    return session",
      ],
    ],
    [
      "what a package's function gives",
      ["def make():", "    http = requests.session()", '    http.mount("/x", adapter)'],
    ],
    [
      "a session it is handed",
      ["def make(session: requests.Session):", '    session.mount("/x", adapter)'],
    ],
  ])("leaves %s alone", async (_, lines) => {
    const ir = await scanOf({
      "clients.py": python(
        "import requests",
        "from fastapi import FastAPI",
        "from requests.adapters import HTTPAdapter",
        ...lines,
      ),
    })

    expect(classifiedIn(ir, "clients.py")).toEqual([])
  })

  it("leaves a test client's requests alone", async () => {
    const ir = await scanOf({
      "test_main.py": python(
        "from fastapi.testclient import TestClient",
        "from main import app",
        "client = TestClient(app)",
        "def test_health():",
        '    assert client.get("/health").status_code == 200',
      ),
    })

    expect(classifiedIn(ir, "test_main.py")).toEqual([])
  })
})

describe("scan — where FastAPI serves each route", () => {
  it("joins a router's prefix to those it is included under, across files", async () => {
    const ir = await scanOf({
      "app/main.py": python(
        "from fastapi import FastAPI",
        "from fastapi.staticfiles import StaticFiles",
        "from app.api import users",
        "from app.api.admin import router as admin_router",
        "from app.settings import settings",
        'API = "/api"',
        "app = FastAPI()",
        'app.include_router(users.router, prefix=f"{API}/v1")',
        'app.include_router(admin_router, prefix=settings.API_PREFIX + "/admin")',
        'app.mount("/static", StaticFiles(directory="static"))',
      ),
      "app/api/__init__.py": "",
      "app/api/users.py": python(
        "from fastapi import APIRouter",
        'router = APIRouter(prefix="/users")',
        "notes = APIRouter()",
        '@router.get("/")',
        "def list_users(): ...",
        '@router.post("")',
        "def create_user(): ...",
        '@router.get("/{user_id:int}")',
        "def read_user(user_id): ...",
        '@router.api_route("/files/{rest:path}", methods=["PUT", "delete"])',
        "def store(rest): ...",
        '@router.get("/{name}.{extension}")',
        "def no_one_segment(name, extension): ...",
        '@notes.get("/{user_id}/notes")',
        "def list_notes(user_id): ...",
        "router.include_router(notes)",
      ),
      "app/api/admin.py": python(
        "from fastapi import APIRouter",
        "router = APIRouter()",
        '@router.delete("/cache")',
        "def purge(): ...",
      ),
      "app/api/orphan.py": python(
        "from fastapi import APIRouter",
        "router = APIRouter()",
        '@router.get("/unmounted")',
        "def unmounted(): ...",
      ),
    })

    expect(routesServed(ir)).toEqual([
      "DELETE */admin/cache purge",
      "GET */unmounted unmounted",
      "GET /api/v1/users list_users",
      "POST /api/v1/users create_user",
      "DELETE /api/v1/users/files/{rest...} store",
      "PUT /api/v1/users/files/{rest...} store",
      "GET /api/v1/users/{user_id} read_user",
      "GET /api/v1/users/{user_id}/notes list_notes",
    ])
  })

  it("reads a prefix from the constant another module of the workspace holds", async () => {
    const ir = await scanOf({
      "app/paths.py": python('API_PREFIX = "/api/v2"'),
      "app/users.py": python(
        "from fastapi import FastAPI",
        "from .paths import API_PREFIX as PREFIX",
        "app = FastAPI()",
        '@app.get(PREFIX + "/users")',
        "def users(): ...",
      ),
    })

    expect(routesServed(ir)).toEqual(["GET /api/v2/users users"])
  })

  it("serves a function registered by reference from where it is defined", async () => {
    const ir = await scanOf({
      "handlers.py": python("def read(id):", "    return id", "def replace(id):", "    return id"),
      "main.py": python(
        "from fastapi import FastAPI",
        "import handlers",
        "app = FastAPI()",
        'app.add_api_route("/items/{id}", handlers.read)',
        'app.add_api_route("/items/{id}", endpoint=handlers.replace, methods=["PUT"])',
        'app.get("/here")(here)',
        "def here():",
        "    return 1",
      ),
    })

    expect(routesServed(ir)).toEqual([
      "GET /here here",
      "GET /items/{id} read",
      "PUT /items/{id} replace",
    ])
  })

  it("reads what a name of a function holds there, and no constant of the same name", async () => {
    const ir = await scanOf({
      "main.py": python(
        "from fastapi import FastAPI",
        "import users",
        'prefix = "/internal"',
        "def register(app: FastAPI, prefix: str):",
        "    app.include_router(users.router, prefix=prefix)",
        "def register_local(app: FastAPI):",
        '    prefix = "/local"',
        "    app.include_router(users.router, prefix=prefix)",
        "app = FastAPI()",
        'register(app, "/public")',
        "register_local(app)",
      ),
      "users.py": python(
        "from fastapi import APIRouter",
        "router = APIRouter()",
        '@router.get("/x")',
        "def x(): ...",
      ),
    })

    expect(routesServed(ir)).toEqual(["GET */x x", "GET /local/x x"])
  })

  it("serves an app a conditional expression chooses", async () => {
    const ir = await scanOf({
      "main.py": python(
        "from fastapi import FastAPI",
        "app = FastAPI(docs_url=None) if PROD else FastAPI()",
        '@app.get("/health")',
        "def health(): ...",
      ),
    })

    expect(routesServed(ir)).toEqual(["GET /health health"])
  })

  it("follows an app into the functions that make it and register on it", async () => {
    const ir = await scanOf({
      "app/factory.py": python(
        "from fastapi import APIRouter, FastAPI",
        "from app import health, users",
        "from app.legacy import register_legacy",
        "def create_app():",
        "    app = FastAPI()",
        '    v1 = APIRouter(prefix="/v1")',
        "    for module in (users, health):",
        "        v1.include_router(module.router)",
        '    @v1.get("/version")',
        "    def version(): ...",
        '    app.include_router(v1, prefix="/api")',
        "    register_legacy(app)",
        "    return app",
      ),
      "app/legacy.py": python(
        "from fastapi import FastAPI",
        "from app import users",
        "def register_legacy(app: FastAPI):",
        '    app.include_router(users.router, prefix="/legacy")',
      ),
      "app/users.py": python(
        "from fastapi import APIRouter",
        "router = APIRouter()",
        '@router.get("/users")',
        "def users(): ...",
      ),
      "app/health.py": python(
        "from fastapi import APIRouter",
        "router = APIRouter()",
        '@router.get("/health")',
        "def health(): ...",
      ),
      "main.py": python(
        "import uvicorn",
        "from fastapi import Request",
        "from app.factory import create_app",
        "app = create_app()",
        '@app.get("/")',
        "def root(): ...",
        "uvicorn.run(app)",
      ),
    })

    expect(routesServed(ir)).toEqual([
      "GET / root",
      "GET /api/v1/health health",
      "GET /api/v1/users users",
      "GET /api/v1/version create_app",
      "GET /legacy/users users",
    ])
    expect(classifiedIn(ir, "main.py")).toEqual([
      "app framework:fastapi:app high framework:fastapi:app:given-by:create_app",
      "root framework:fastapi:route high framework:fastapi:route:app.get",
    ])
  })
})

describe("scan — what FastAPI runs ahead of a route", () => {
  const DEPS = python(
    "from typing import Annotated",
    "from fastapi import Depends",
    "def get_db(): ...",
    "def get_user(): ...",
    "Session = Annotated[object, Depends(get_db)]",
    "CurrentUser = Annotated[object, Depends(get_user)]",
    "user_dependency = Annotated[object, Depends(get_user)]",
  )

  it.each([
    ["a default", "def read(user=Depends(get_user)): ...", ["get_user"]],
    ["an Annotated", "def read(user: Annotated[dict, Depends(get_user)]): ...", ["get_user"]],
    ["an imported alias", "def read(user: CurrentUser, db: Session): ...", ["get_user", "get_db"]],
    ["an imported alias in lower case", "def read(user: user_dependency): ...", ["get_user"]],
    ["an alias read off its module", "def read(user: deps.CurrentUser): ...", ["get_user"]],
    ["the class it annotates", "def read(page: Annotated[Page, Depends()]): ...", ["Page"]],
    [
      "a dependency made for it",
      'def read(user=Depends(RoleChecker("admin"))): ...',
      ['RoleChecker("admin")'],
    ],
    [
      "the scopes it asks for",
      'def read(user=Security(get_user, scopes=["admin"])): ...',
      ['Security(get_user, scopes=["admin"])'],
    ],
    ["nothing", "def read(id: int, user=Query(None)): ...", undefined],
  ])("names %s", async (_, definition, middleware) => {
    const ir = await scanOf({
      "app/deps.py": DEPS,
      "app/users.py": python(
        "from typing import Annotated",
        "from fastapi import APIRouter, Depends, Query, Security",
        "from . import deps",
        "from .deps import CurrentUser, Session, get_user, user_dependency",
        "router = APIRouter()",
        '@router.get("/users/{id}")',
        definition,
      ),
    })

    expect(middlewareOf(ir, "read")).toEqual(middleware)
  })

  it("names what the decorator lists, then the parameters', then what wraps the function", async () => {
    const ir = await scanOf({
      "app.py": python(
        "from fastapi import APIRouter, Depends",
        "router = APIRouter()",
        "@traced",
        '@router.get("/users", dependencies=[Depends(verify_key)])',
        "@cached(ttl=60)",
        "def users(db=Depends(get_db)): ...",
        "def verify_key():",
        "    return 1",
      ),
    })

    expect(middlewareOf(ir, "users")).toEqual(["verify_key", "get_db", "cached(ttl=60)"])
    expect(symbolNamed({ ir }, "users").calls).toContainEqual(
      expect.objectContaining({ target: "verify_key", resolved: expect.any(String) }),
    )
  })

  it("names what a WebSocket asks for, and what a function registered by name does", async () => {
    const ir = await scanOf({
      "app.py": python(
        "from fastapi import Depends, FastAPI",
        "app = FastAPI()",
        "def get_user():",
        "    return 1",
        '@app.websocket("/ws", dependencies=[Depends(verify_key)])',
        "async def ws(socket, user=Depends(get_user)): ...",
        "def read(user=Depends(get_user)): ...",
        'app.add_api_route("/read", traced(read))',
        "async def feed(socket, user=Depends(get_user)): ...",
        'app.add_api_websocket_route("/feed", feed)',
      ),
    })

    expect(middlewareOf(ir, "ws")).toEqual(["verify_key", "get_user"])
    expect(symbolNamed({ ir }, "ws").calls).toContainEqual({
      target: "get_user",
      line: 6,
      resolved: "py:app.py#get_user",
    })
    expect(middlewareOf(ir, "<module>")).toEqual([
      '"get /read" traced',
      '"get /read" get_user',
      '"websocket /feed" get_user',
    ])
    expect(routesServed(ir)).toEqual(["GET /read read"])
  })

  it("calls the method FastAPI runs of a dependency or a middleware that is a class's", async () => {
    const ir = await scanOf({
      "guards.py": python(
        "class RoleChecker:",
        "    def __init__(self, role):",
        "        self.role = role",
        "    def __call__(self):",
        "        return self.role",
        "class Tenant:",
        "    async def dispatch(self, request, call_next):",
        "        return await call_next(request)",
      ),
      "app.py": python(
        "from fastapi import Depends, FastAPI",
        "from guards import RoleChecker, Tenant",
        "app = FastAPI()",
        "app.add_middleware(Tenant)",
        'require_editor = RoleChecker("editor")',
        '@app.get("/a", dependencies=[Depends(RoleChecker("admin"))])',
        "def a(role=Depends(require_editor)): ...",
      ),
    })

    const resolved = "py:guards.py#RoleChecker.__call__"
    expect(symbolNamed({ ir }, "a").calls).toEqual(
      expect.arrayContaining([
        { target: "RoleChecker.__call__", line: 6, resolved },
        { target: "RoleChecker.__call__", line: 7, resolved },
      ]),
    )
    const module = ir.symbols.find(({ id }) => id === "py:app.py#<module>")
    expect(module?.calls).toContainEqual({
      target: "Tenant.dispatch",
      line: 4,
      resolved: "py:guards.py#Tenant.dispatch",
    })
  })

  it("puts the method and path ahead of each name of a function serving several routes", async () => {
    const ir = await scanOf({
      "app.py": python(
        "from fastapi import APIRouter, Depends",
        "router = APIRouter()",
        '@router.get("/old", dependencies=[Depends(verify_key)])',
        '@router.get("/new")',
        "def users(): ...",
      ),
    })

    expect(middlewareOf(ir, "users")).toEqual(['"get /old" verify_key', '"get /new"'])
  })

  it("names what an app, a router and an inclusion run ahead of theirs", async () => {
    const ir = await scanOf({
      "app.py": python(
        "from fastapi import APIRouter, Depends, FastAPI",
        "from fastapi.middleware import Middleware",
        "from fastapi.middleware.cors import CORSMiddleware",
        "from starlette.middleware.gzip import GZipMiddleware",
        "app = FastAPI(middleware=[Middleware(GZipMiddleware, minimum_size=500)])",
        'admin = APIRouter(prefix="/admin", dependencies=[Depends(require_admin)])',
        'app.add_middleware(CORSMiddleware, allow_origins=["*"])',
        'app.include_router(admin, prefix="/v1", dependencies=[Depends(verify_key)])',
      ),
    })

    expect(middlewareOf(ir, "app")).toEqual(['"use /" GZipMiddleware(minimum_size=500)'])
    expect(middlewareOf(ir, "admin")).toEqual(['"use /admin" require_admin'])
    expect(middlewareOf(ir, "<module>")).toEqual([
      '"use /" CORSMiddleware(allow_origins=["*"])',
      '"use /v1" verify_key',
    ])
  })
})
