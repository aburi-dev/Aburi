# @aburi/framework-django

Django and Django REST framework plugin for `@aburi/core`, for workspaces read
with `@aburi/lang-python`. Classifies URLconfs, views, viewsets, routers and the
settings that name them into `framework:django:*` extKinds, names the
decorators, mixins and permissions each view runs behind, links each to the ones
the workspace writes, so their effects reach it, and declares the path each view
is served at, so a `fetch` or axios request in the workspace is matched to it.

Recognised shapes:

| Source shape | `extKind` | Signal |
|---|---|---|
| `ROOT_URLCONF = "site.urls"` | `framework:django:root-urlconf` | the setting, bound to a string |
| `urlpatterns = [path("users/", views.users), …]` | `framework:django:urlconf` | `urlpatterns`, or another module variable bound to a list of `path`, `re_path` or `url` patterns, with what `+=`, `append` and `extend` add to it |
| `@api_view(["GET"]) def users(request): …`, `def users(request): return render(…)` | `framework:django:view` | a function a decorator limits to some methods; or one handed a `request` that returns a response of Django's or REST framework's |
| `class Users(APIView)`, `class Posts(ListView)` | `framework:django:view` | a class that inherits from a class view of Django or REST framework, through the workspace's own bases included |
| its `get`, `post`, … | `framework:django:view-method` | a method such a class answers requests with |
| `class UserViewSet(ModelViewSet)` | `framework:django:viewset` | a class that inherits from a viewset of REST framework |
| its `list`, `retrieve`, … and those `@action` marks | `framework:django:viewset-method` | an action a router serves |
| `router = DefaultRouter()` | `framework:django:router` | a module variable bound to a router of REST framework, or a workspace class extending one, by a conditional expression or an `if` too |
| `router.register("users", UserViewSet)` | `framework:django:registrar` | a module's own statements that register viewsets on a router |
| `MIDDLEWARE = […]`, `REST_FRAMEWORK = {"DEFAULT_PERMISSION_CLASSES": […]}` | `framework:django:middleware` | either setting, where it lists some |

## Confidence

A classification is `high`, but for a function view no decorator limits: a
`request` parameter and a response are what a helper of one has too, so it is
`medium`.

## Routes

Each view is declared at the path Django serves it at, from the `urlpatterns` of
the module `ROOT_URLCONF` names down through every `include(…)`: of a module by
its name or by an import, a list, an application's `(patterns, "blog")`, and a
router's `urls`. A list no root reaches is served under a prefix the scan does
not know (`*/lost`).

- A function view answers the methods its decorator lists, and any where it has
  none.
- A class view answers the methods it writes, those it inherits from the
  workspace's classes, and those the framework's base gives it, which the class
  lists itself: a `ListCreateAPIView` that writes only `post` serves `GET` and
  its `post` serves `POST`. `http_method_names` narrows them. One that says none,
  as a package's mixin may write them, answers any method, from its own
  `dispatch` where it has one.
- A viewset serves the actions its bases give it and those it writes at the paths
  a router gives them, `@action(detail=True, methods=["post"])` and
  `@activate.mapping.delete` included; `UserViewSet.as_view({"get": "list"})`
  serves the ones it maps.
- `<int:pk>` is a parameter and `<path:rest>` the rest of the path. Of a regular
  expression, a group that fills a segment is a parameter, and `.*` at the end the
  rest.
- A view a function makes (`views.listing(User)`) is served by the function, and
  one it wraps (`login_required(views.home)`) by the view.
- A view of Django's own a pattern names (`TemplateView.as_view(…)`) is served by
  the list of patterns.

## Middleware

A view names what runs ahead of it, so taking `IsAuthenticated` out of a class's
`permission_classes` is a logic change of each method it guards:

- a function view's decorators, less those that limit its methods or say how it
  answers; `@permission_classes([IsAdminUser])` is `IsAdminUser`;
- a class view's, on each method: what `@method_decorator(guard,
  name="dispatch")` wraps it in, what decorates a `dispatch` it writes, the
  mixins that guard it (`LoginRequiredMixin`,
  `PermissionRequiredMixin`, `UserPassesTestMixin`), its `authentication_classes`,
  `permission_classes` and `throttle_classes`, or those an `@action` lists in
  their place, and the method's own decorators; a list a base holds is found in
  the order Python looks it up;
- what wraps a view where a pattern names it, on the list of patterns:
  `path("secret/", login_required(secret))` is `"all /secret" login_required`;
- the `MIDDLEWARE` setting, with what the module adds to it and the lists it is
  made of or starts from (`from .base import *`), and the classes
  `REST_FRAMEWORK` sets as defaults, on the settings themselves.

## Calls

Each decorator the workspace writes is a call the view makes, and each guard a
call of the method REST framework runs of it, so the query
`IsOwner.has_permission` makes is a propagated effect of the views it guards. A
guard a base class in another file lists is named and not called: the view's file
has no line that names it.

## Not classified today

- The URLs of Django's admin, of a package's own URLconf
  (`include("allauth.urls")`) and of `static(…)`, which no file of the workspace
  lists; and the format suffix a router adds to each path (`/users.json`).
- What `drf-nested-routers` registers, and a viewset's `get_permissions`, which
  decides its guards at run time.
- A regular expression that is no list of segments: the view declares no path
  there.
- Django Ninja, and the consumers of Channels.
- What a view queries: ORM effects are read by no plugin today.

## Install

```bash
pnpm add -D @aburi/framework-django @aburi/lang-python
```

## Usage

```ts
import { djangoFrameworkPlugin } from "@aburi/framework-django"
```

The plugin's `provides.frameworks: ["django"]` matches the framework
`@aburi/lang-python` records for a project whose `pyproject.toml` depends on
Django, and `aburi init` proposes it there. In a repository that writes its
dependencies in `requirements.txt` alone, add `"@aburi/framework-django"` to the
`frameworks` array of `aburi.json` by hand.

## See also

- [`docs/design/lang-plugin.md`](../../docs/design/lang-plugin.md): the framework `classifySymbol` contract this plugin implements.
- [`docs/design/endpoint-matching.md`](../../docs/design/endpoint-matching.md): how the routes it declares are matched to requests.
- [`docs/design/lang-python.md`](../../docs/design/lang-python.md): how Python is read.
