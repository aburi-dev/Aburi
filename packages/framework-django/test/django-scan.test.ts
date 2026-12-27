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
import { djangoFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("django-scan")

const lineup = { languages: [langPythonPlugin], frameworks: [djangoFrameworkPlugin] }

const python = (...lines: string[]) => `${lines.join("\n")}\n`

async function scanOf(files: Record<string, string>): Promise<IR> {
  for (const [path, source] of Object.entries(files)) await workspace.writeSource(path, source)
  return scanWithoutWarnings(workspace.root, lineup)
}

const classifiedIn = (ir: IR, path: string) => classifiedInFile(ir, path, "framework:django:")

const middlewareOf = (ir: IR, name: string) => symbolNamed({ ir }, name).middleware

const SETTINGS = { "site/settings.py": python('ROOT_URLCONF = "site.urls"') }

/** A view that `urls` can name, in the module the patterns import as `views`. */
const view = (name: string) => [`def ${name}(request):`, "    return HttpResponse()"]

describe("scan — where Django serves each view", () => {
  it("joins the patterns an include takes in to its own, from the root URLconf down", async () => {
    const ir = await scanOf({
      ...SETTINGS,
      "site/urls.py": python(
        "from django.contrib import admin",
        "from django.conf.urls.static import static",
        "from django.urls import include, path, re_path",
        "from blog import urls as blog_urls",
        "from shop import views",
        "accounts = [path('login/', views.login)]",
        "urlpatterns = [",
        '    path("admin/", admin.site.urls),',
        '    path("", views.home),',
        '    path("shop/", include("shop.urls")),',
        '    path("blog/", include(blog_urls)),',
        '    path("accounts/", include((accounts, "accounts"))),',
        '    path("inline/", include([path("one/", views.one)])),',
        '    re_path(r"^app/(?P<rest>.*)$", views.spa),',
        '] + static("/media/")',
        "if DEBUG:",
        '    urlpatterns += [path("debug/", views.debug)]',
      ),
      "shop/urls.py": python(
        "from django.urls import path",
        "from . import views",
        'urlpatterns = [path("orders/<int:pk>/", views.order), path(ROOT + "x/", views.one)]',
      ),
      "shop/views.py": python(
        "from django.http import HttpResponse",
        ...["login", "home", "one", "spa", "debug", "order"].flatMap(view),
      ),
      "blog/urls.py": python(
        "from django.urls import re_path",
        "from .views import archive",
        'urlpatterns = [re_path(r"^(?P<year>[0-9]{4})/$", archive)]',
      ),
      "blog/views.py": python("from django.http import HttpResponse", ...view("archive")),
      "unused/urls.py": python(
        "from django.urls import path",
        'urlpatterns = [path("lost/", lambda request: None)]',
      ),
    })

    expect(routesServed(ir)).toEqual([
      "* */lost urlpatterns",
      "* / home",
      "* /accounts/login login",
      "* /app/{rest...} spa",
      "* /blog/{year} archive",
      "* /debug debug",
      "* /inline/one one",
      "* /shop/orders/{pk} order",
    ])
  })

  it("serves a view for the methods its decorators, or its class, answer", async () => {
    const ir = await scanOf({
      ...SETTINGS,
      "site/urls.py": python(
        "from django.urls import path",
        "from django.views.generic import RedirectView, TemplateView",
        "from site import views",
        "urlpatterns = [",
        '    path("pay/", views.pay),',
        '    path("legacy/", views.legacy),',
        '    path("about/", TemplateView.as_view(template_name="about.html")),',
        '    path("posts/", views.Posts.as_view()),',
        '    path("items/", views.Items.as_view()),',
        '    path("contact/", views.Contact.as_view()),',
        "]",
      ),
      "site/views.py": python(
        "from django.http import HttpResponse",
        "from django.views import View",
        "from django.views.decorators.http import require_POST",
        "from django.views.generic import CreateView",
        "from rest_framework import generics",
        "from rest_framework.decorators import api_view",
        "@require_POST",
        ...view("pay"),
        '@api_view(["GET", "PUT"])',
        ...view("legacy"),
        "class Posts(View):",
        "    def get(self, request):",
        "        return HttpResponse()",
        "    def helper(self):",
        "        return 1",
        "class Items(generics.ListCreateAPIView):",
        "    queryset = Item.objects.all()",
        "    def post(self, request):",
        "        return HttpResponse()",
        "class Contact(CreateView):",
        '    http_method_names = ["get", "post"]',
      ),
    })

    expect(routesServed(ir)).toEqual([
      "GET /about urlpatterns",
      "GET /contact Contact",
      "POST /contact Contact",
      "GET /items Items",
      "POST /items Items.post",
      "GET /legacy legacy",
      "PUT /legacy legacy",
      "POST /pay pay",
      "GET /posts Posts.get",
    ])
    expect(classifiedIn(ir, "site/views.py")).toEqual([
      "Contact framework:django:view high framework:django:view:CreateView",
      "Items framework:django:view high framework:django:view:ListCreateAPIView",
      "Items.post framework:django:view-method high framework:django:view-method:post",
      "Posts framework:django:view high framework:django:view:View",
      "Posts.get framework:django:view-method high framework:django:view-method:get",
      "legacy framework:django:view high framework:django:view:api_view",
      "pay framework:django:view high framework:django:view:require_POST",
    ])
  })

  it("serves a viewset's actions wherever its router is included", async () => {
    const ir = await scanOf({
      ...SETTINGS,
      "site/urls.py": python(
        "from django.urls import include, path",
        "from rest_framework.routers import DefaultRouter",
        "from site.orders import router as orders_router",
        "from site.views import UserViewSet",
        "router = DefaultRouter()",
        'router.register(r"users", UserViewSet, basename="user")',
        "router.registry.extend(orders_router.registry)",
        "urlpatterns = [",
        '    path("api/", include(router.urls)),',
        '    path("people/", UserViewSet.as_view({"get": "list", "delete": "purge"})),',
        "]",
      ),
      "site/orders.py": python(
        "from rest_framework.routers import SimpleRouter",
        "from rest_framework import mixins, viewsets",
        "class OrderViewSet(mixins.CreateModelMixin, viewsets.GenericViewSet):",
        "    queryset = Order.objects.all()",
        "router = SimpleRouter()",
        'router.register("orders", OrderViewSet)',
      ),
      "site/views.py": python(
        "from rest_framework import viewsets",
        "from rest_framework.decorators import action",
        "class UserViewSet(viewsets.ReadOnlyModelViewSet):",
        "    def list(self, request):",
        "        return 1",
        '    @action(detail=True, methods=["post"])',
        "    def activate(self, request, pk):",
        "        return 1",
        "    @activate.mapping.delete",
        "    def deactivate(self, request, pk):",
        "        return 1",
        '    @action(detail=False, url_path="recent/today")',
        "    def recent(self, request):",
        "        return 1",
        "    def get_queryset(self):",
        "        return 1",
      ),
    })

    expect(routesServed(ir)).toEqual([
      "POST /api/orders OrderViewSet",
      "GET /api/users UserViewSet.list",
      "GET /api/users/recent/today UserViewSet.recent",
      "GET /api/users/{pk} UserViewSet",
      "DELETE /api/users/{pk}/activate UserViewSet.deactivate",
      "POST /api/users/{pk}/activate UserViewSet.activate",
      "DELETE /people UserViewSet",
      "GET /people UserViewSet.list",
    ])
    expect(classifiedIn(ir, "site/urls.py")).toEqual([
      "<module> framework:django:registrar high framework:django:registrar:router.register framework:django:registrar:router.registry.extend",
      "router framework:django:router high framework:django:router:DefaultRouter",
      "urlpatterns framework:django:urlconf high framework:django:urlconf:urlpatterns",
    ])
  })
})

describe("scan — what is a view", () => {
  it.each([
    ["a function that takes no request", ["def total(items):", "    return HttpResponse(items)"]],
    ["a helper that returns no response", ["def address(request):", "    return request.META"]],
    [
      "a class of the workspace's own",
      ["class View:", "    def get(self, request):", "        return 1"],
    ],
  ])("leaves %s alone", async (_, lines) => {
    const ir = await scanOf({
      "views.py": python("from django.http import HttpResponse", ...lines),
    })

    expect(classifiedIn(ir, "views.py")).toEqual([])
  })

  it("follows a class to a view through the workspace's own bases", async () => {
    const ir = await scanOf({
      "base.py": python(
        "from rest_framework.views import APIView",
        "class TenantView(APIView):",
        "    permission_classes = [IsTenant]",
        "    def tenant(self):",
        "        return 1",
      ),
      "views.py": python(
        "from django.http import HttpResponse",
        "from base import TenantView",
        "class Invoices(TenantView):",
        "    def get(self, request):",
        "        return HttpResponse()",
      ),
    })

    expect(classifiedIn(ir, "views.py")).toEqual([
      "Invoices framework:django:view high framework:django:view:APIView",
      "Invoices.get framework:django:view-method high framework:django:view-method:get",
    ])
    expect(middlewareOf(ir, "Invoices.get")).toEqual(["IsTenant"])
  })
})

describe("scan — what Django runs ahead of a view", () => {
  it("names a function view's decorators and guards, and not what limits its methods", async () => {
    const ir = await scanOf({
      "views.py": python(
        "from django.contrib.auth.decorators import login_required, permission_required",
        "from django.http import HttpResponse",
        "from django.views.decorators.http import require_POST",
        "from rest_framework.decorators import api_view, permission_classes, renderer_classes",
        "from rest_framework.permissions import IsAdminUser",
        "@login_required",
        "@require_POST",
        '@permission_required("shop.pay", raise_exception=True)',
        ...view("pay"),
        '@api_view(["GET"])',
        "@renderer_classes([JSONRenderer])",
        "@permission_classes([IsAdminUser | IsOwner])",
        ...view("report"),
      ),
    })

    expect(middlewareOf(ir, "pay")).toEqual([
      "login_required",
      'permission_required("shop.pay", raise_exception=True)',
    ])
    expect(middlewareOf(ir, "report")).toEqual(["IsAdminUser | IsOwner"])
  })

  it("names what a class view runs ahead of each method, in the order it runs", async () => {
    const ir = await scanOf({
      "views.py": python(
        "from django.contrib.auth.mixins import LoginRequiredMixin",
        "from django.http import HttpResponse",
        "from django.utils.decorators import method_decorator",
        "from django.views import View",
        "from django.views.decorators.cache import cache_page",
        '@method_decorator(cache_page(60), name="dispatch")',
        '@method_decorator([never_cache], name="post")',
        "class Posts(LoginRequiredMixin, View):",
        "    def get(self, request):",
        "        return HttpResponse()",
        "    @method_decorator(csrf_exempt)",
        "    def post(self, request):",
        "        return HttpResponse()",
      ),
    })

    expect(middlewareOf(ir, "Posts.get")).toEqual(["cache_page(60)", "LoginRequiredMixin"])
    expect(middlewareOf(ir, "Posts.post")).toEqual([
      "cache_page(60)",
      "never_cache",
      "LoginRequiredMixin",
      "csrf_exempt",
    ])
  })

  it("names a viewset's guards on each action, and those an action lists in their place", async () => {
    const ir = await scanOf({
      "views.py": python(
        "from rest_framework import viewsets",
        "from rest_framework.decorators import action",
        "class UserViewSet(viewsets.ModelViewSet):",
        "    authentication_classes = [TokenAuthentication]",
        "    permission_classes = [IsAuthenticated]",
        "    def list(self, request):",
        "        return 1",
        "    @action(detail=True, permission_classes=[IsAdminUser])",
        "    def audit(self, request, pk):",
        "        return 1",
        "    @audit.mapping.delete",
        "    def clear(self, request, pk):",
        "        return 1",
      ),
    })

    expect(middlewareOf(ir, "UserViewSet")).toEqual(["TokenAuthentication", "IsAuthenticated"])
    expect(middlewareOf(ir, "UserViewSet.list")).toEqual(["TokenAuthentication", "IsAuthenticated"])
    expect(middlewareOf(ir, "UserViewSet.audit")).toEqual(["TokenAuthentication", "IsAdminUser"])
    expect(middlewareOf(ir, "UserViewSet.clear")).toEqual(["TokenAuthentication", "IsAdminUser"])
  })

  it("names what wraps a view where a pattern does, after the method and path", async () => {
    const ir = await scanOf({
      "urls.py": python(
        "from django.contrib.auth.decorators import login_required",
        "from django.urls import path",
        "from views import secret",
        'urlpatterns = [path("secret/", login_required(cache_page(60)(secret)))]',
      ),
      "views.py": python("from django.http import HttpResponse", ...view("secret")),
    })

    expect(middlewareOf(ir, "urlpatterns")).toEqual([
      '"all /secret" login_required',
      '"all /secret" cache_page(60)',
    ])
    expect(routesServed(ir)).toEqual(["* */secret secret"])
  })

  it("names what the settings run ahead of every view", async () => {
    const ir = await scanOf({
      "settings.py": python(
        "MIDDLEWARE = [",
        '    "django.middleware.security.SecurityMiddleware",',
        '] + ["shop.middleware.TenantMiddleware"]',
        "REST_FRAMEWORK = {",
        '    "PAGE_SIZE": 10,',
        '    "DEFAULT_PERMISSION_CLASSES": ("rest_framework.permissions.IsAuthenticated",),',
        "}",
      ),
    })

    expect(middlewareOf(ir, "MIDDLEWARE")).toEqual([
      "django.middleware.security.SecurityMiddleware",
      "shop.middleware.TenantMiddleware",
    ])
    expect(middlewareOf(ir, "REST_FRAMEWORK")).toEqual([
      "rest_framework.permissions.IsAuthenticated",
    ])
  })
})
