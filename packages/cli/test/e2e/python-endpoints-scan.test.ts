import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import {
  irSchemaViolations,
  routesServed,
  symbolNamed,
  useScratchWorkspace,
} from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { runScan } from "../../src"
import { writeConfig } from "../workspace"

const workspace = useScratchWorkspace("python-endpoints-e2e")

const project = (name: string, dependency: string): string[] => [
  "[project]",
  `name = "${name}"`,
  `dependencies = ["${dependency}"]`,
]

/** A TypeScript client beside a service of each Python framework, each a project of its own. */
const SOURCES = {
  "package.json": ['{ "name": "shop", "private": true, "workspaces": ["web"] }'],
  "web/package.json": ['{ "name": "web" }'],
  "web/src/client.ts": [
    `export async function loadUser(id: string) { return fetch(\`/api/users/\${id}\`) }`,
    'export async function addPost() { return fetch("/blog/posts", { method: "POST" }) }',
    "export async function cancel(id: string) {",
    `  return fetch(\`/orders/\${id}/\`, { method: "DELETE" })`,
    "}",
  ],
  "users/pyproject.toml": project("users", "fastapi"),
  "users/users/__init__.py": [""],
  "users/users/main.py": [
    "from fastapi import FastAPI",
    "from .api import router",
    "app = FastAPI()",
    'app.include_router(router, prefix="/api")',
  ],
  "users/users/api.py": [
    "from fastapi import APIRouter, Depends",
    "from .deps import current_user",
    'router = APIRouter(prefix="/users")',
    '@router.get("/{user_id}")',
    "def read_user(user_id: int, user=Depends(current_user)):",
    "    return user_id",
  ],
  "users/users/deps.py": ["def current_user(token: str):", "    return token"],
  "blog/pyproject.toml": project("blog", "flask"),
  "blog/blog/__init__.py": [
    "from flask import Flask",
    "def create_app():",
    "    app = Flask(__name__)",
    "    from . import posts",
    "    app.register_blueprint(posts.bp)",
    "    return app",
  ],
  "blog/blog/posts.py": [
    "from flask import Blueprint",
    'bp = Blueprint("posts", __name__, url_prefix="/blog")',
    '@bp.route("/posts", methods=["GET", "POST"])',
    "def posts():",
    "    return []",
  ],
  "orders/pyproject.toml": project("orders", "django"),
  "orders/site/__init__.py": [""],
  "orders/site/settings.py": ['ROOT_URLCONF = "site.urls"'],
  "orders/site/urls.py": [
    "from django.urls import path",
    "from .views import OrderView",
    'urlpatterns = [path("orders/<int:pk>/", OrderView.as_view())]',
  ],
  "orders/site/views.py": [
    "from django.http import HttpResponse",
    "from django.views import View",
    "class OrderView(View):",
    "    def delete(self, request, pk):",
    "        return HttpResponse(status=204)",
  ],
}

describe("e2e — a TypeScript client's requests to Python services", () => {
  it("join the function that serves each, across Components and languages", async () => {
    await workspace.writeSources(SOURCES)
    await writeConfig(workspace.root, {
      languages: ["lang-python", "lang-typescript"],
      frameworks: ["framework-django", "framework-fastapi", "framework-flask"],
      effects: ["effects-fetch"],
    })

    const { irPath } = await runScan({
      cwd: workspace.root,
      outputDir: resolve(workspace.root, ".aburi"),
      format: "json",
    })

    const ir = JSON.parse(await readFile(irPath as string, "utf8")) as IR
    expect(irSchemaViolations(ir)).toEqual([])
    expect(routesServed(ir)).toEqual([
      "GET /api/users/{user_id} read_user",
      "GET /blog/posts posts",
      "POST /blog/posts posts",
      "DELETE /orders/{pk} OrderView.delete",
    ])
    const nameOf = new Map<string, string>(
      ir.symbols.map(({ id, component, name }) => [id, `${component}.${name}`]),
    )
    expect(
      ir.dependencies
        .filter(({ via }) => via === "http")
        .map(({ from, to }) => [nameOf.get(from), nameOf.get(to)]),
    ).toEqual([
      ["web.addPost", "blog.posts"],
      ["web.cancel", "orders.OrderView.delete"],
      ["web.loadUser", "users.read_user"],
    ])
    expect(symbolNamed({ ir }, "read_user").middleware).toEqual(["current_user"])
  })
})
