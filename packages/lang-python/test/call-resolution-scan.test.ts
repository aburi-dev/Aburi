import { callEdges, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { py, scanWithoutWarnings } from "./fixtures/python"

const workspace = useScratchWorkspace("python-call-resolution")

const MODELS = py(
  "def make(name):",
  "    return name.strip()",
  "class User:",
  "    def save(self):",
  "        return persist(self)",
)

async function edgesFrom(files: Record<string, string>): Promise<string[]> {
  for (const [file, text] of Object.entries(files)) await workspace.writeSource(file, text)
  return callEdges(await scanWithoutWarnings(workspace.root))
}

describe("a call into another module of the same package", () => {
  it.each([
    [
      "a relative from-import",
      py("from .models import make", "def run():", "    return make('a')"),
    ],
    [
      "a relative import of the module",
      py("from . import models", "def run():", "    return models.make('a')"),
    ],
    [
      "an absolute from-import",
      py("from app.models import make", "def run():", "    return make('a')"),
    ],
    [
      "an aliased absolute import",
      py("import app.models as m", "def run():", "    return m.make('a')"),
    ],
    [
      "a dotted absolute import",
      py("import app.models", "def run():", "    return app.models.make('a')"),
    ],
    [
      "an import inside the function",
      py("def run():", "    from app.models import make", "    return make('a')"),
    ],
  ])("resolves through %s", async (_label, service) => {
    const edges = await edgesFrom({
      "app/__init__.py": "",
      "app/models.py": MODELS,
      "app/service.py": service,
    })

    expect(edges).toEqual(["py:app/service.py#run -> py:app/models.py#make"])
  })

  it("resolves a name a package's __init__ re-exports to where it is declared", async () => {
    const edges = await edgesFrom({
      "app/__init__.py": py("from .models import make", "__all__ = ['make']"),
      "app/models.py": MODELS,
      "app/service.py": py("from app import make", "def run():", "    return make('a')"),
    })

    expect(edges).toEqual(["py:app/service.py#run -> py:app/models.py#make"])
  })

  it("resolves an absolute import from outside the package through a src layout", async () => {
    const edges = await edgesFrom({
      "pyproject.toml": py("[project]", 'name = "app"'),
      "src/app/__init__.py": "",
      "src/app/models.py": MODELS,
      "tests/test_models.py": py(
        "from app.models import make",
        "def test_make():",
        "    assert make(' a ') == 'a'",
      ),
    })

    expect(edges).toEqual(["py:tests/test_models.py#test_make -> py:src/app/models.py#make"])
  })

  it.each(["requirements.txt", "manage.py"])(
    "resolves an absolute import between directories without __init__.py from the one a %s marks",
    async (marker) => {
      const edges = await edgesFrom({
        [`backend/${marker}`]: "",
        "backend/app/models.py": MODELS,
        "backend/app/api/routes.py": py(
          "from app.models import make",
          "def run():",
          "    return make('a')",
        ),
      })

      expect(edges).toEqual(["py:backend/app/api/routes.py#run -> py:backend/app/models.py#make"])
    },
  )

  it("leaves a name the function binds itself unresolved", async () => {
    const edges = await edgesFrom({
      "app/__init__.py": "",
      "app/models.py": MODELS,
      "app/service.py": py("from app.models import make", "def run(make):", "    return make('a')"),
    })

    expect(edges).toEqual([])
  })

  it("leaves a module the workspace does not hold unresolved", async () => {
    const edges = await edgesFrom({
      "app/__init__.py": "",
      "app/service.py": py("import requests", "def run():", "    return requests.get('/')"),
    })

    expect(edges).toEqual([])
  })
})

describe("a call through a name its statement may import as a submodule", () => {
  it("reads the submodule where the package declares no such name", async () => {
    const edges = await edgesFrom({
      "pkg/__init__.py": "",
      "pkg/sub.py": py("def fn(): return 1"),
      "pkg/app.py": py("from pkg import sub", "def run():", "    return sub.fn()"),
    })

    expect(edges).toEqual(["py:pkg/app.py#run -> py:pkg/sub.py#fn"])
  })

  it("reads the name the package declares over a submodule of that name", async () => {
    const edges = await edgesFrom({
      "pkg/__init__.py": py("class Client:", "    def get(self): return 1", "client = Client()"),
      "pkg/client.py": py("def get(): return 2"),
      "pkg/app.py": py("from pkg import client", "def run():", "    return client.get()"),
    })

    expect(edges).not.toContain("py:pkg/app.py#run -> py:pkg/client.py#get")
  })
})

describe("a call through an import a function makes", () => {
  it("reads each function's own import alone", async () => {
    const edges = await edgesFrom({
      "pkg/__init__.py": "",
      "pkg/local.py": py("def load(x): return x"),
      "pkg/app.py": py(
        "def one(x):",
        "    from pkg.local import load",
        "    return load(x)",
        "def two(x):",
        "    from json import load",
        "    return load(x)",
      ),
    })

    expect(edges).toEqual(["py:pkg/app.py#one -> py:pkg/local.py#load"])
  })

  it("hides a module-level import of the same name from the function alone", async () => {
    const edges = await edgesFrom({
      "pkg/__init__.py": "",
      "pkg/local.py": py("def load(x): return x"),
      "pkg/app.py": py(
        "from pkg.local import load",
        "def one(x):",
        "    return load(x)",
        "def two(x):",
        "    from json import load",
        "    return load(x)",
      ),
    })

    expect(edges).toEqual(["py:pkg/app.py#one -> py:pkg/local.py#load"])
  })

  it.each([
    [
      "a package's export",
      py("def two(x):", "    from json import load", "    return load(x)"),
      [],
    ],
    [
      "another module's function",
      py("def two(x):", "    from pkg.local import load", "    return load(x)"),
      ["py:pkg/app.py#two -> py:pkg/local.py#load"],
    ],
    [
      "a name its module holds no Symbol of",
      py("def two(x):", "    from pkg.local import Codec", "    return Codec.load(x)"),
      [],
    ],
    [
      "a package's export the function is named after",
      py("def dumps(x):", "    from json import dumps", "    return dumps(x)"),
      [],
    ],
  ])(
    "hides what the module declares under the name from the function alone, for %s",
    async (_label, importing, reached) => {
      const edges = await edgesFrom({
        "pkg/__init__.py": "",
        "pkg/local.py": py("def load(x): return x"),
        "pkg/app.py": [
          py(
            "def load(x): return x",
            "class Codec:",
            "    @staticmethod",
            "    def load(x): return x",
            "def one(x):",
            "    return Codec.load(load(x))",
          ),
          importing,
        ].join("\n"),
      })

      expect(edges.toSorted()).toEqual(
        [
          "py:pkg/app.py#one -> py:pkg/app.py#Codec.load",
          "py:pkg/app.py#one -> py:pkg/app.py#load",
          ...reached,
        ].toSorted(),
      )
    },
  )

  it("counts the call of a package's export external, the function named after it included", async () => {
    await workspace.writeSource(
      "app.py",
      py("def dumps(x):", "    from json import dumps", "    return dumps(x)"),
    )

    const ir = await scanWithoutWarnings(workspace.root)

    expect(ir.stats.callResolution?.unresolved).toMatchObject({ external: 1, noMatch: 0 })
  })

  it.each([
    [
      "a parameter's annotation, read where the function is defined",
      py(
        "def two(codec: Codec, x):",
        "    from pkg.local import Codec",
        "    return codec.load(Codec.dump(x))",
      ),
      ["py:pkg/app.py#two -> py:pkg/app.py#Codec.load"],
    ],
    [
      "the class a method is called on",
      py(
        "class Sub(Codec):",
        "    def two(self, x):",
        "        from pkg.local import Codec, Sub",
        "        return self.dump(super().load(x))",
        "    def dump(self, x): return x",
      ),
      [
        "py:pkg/app.py#Sub.two -> py:pkg/app.py#Codec.load",
        "py:pkg/app.py#Sub.two -> py:pkg/app.py#Sub.dump",
      ],
    ],
    [
      "a member's annotation in the class body",
      py(
        "class Reader:",
        "    codec: Codec",
        "    def two(self, x):",
        "        from pkg.local import Codec",
        "        return self.codec.load(x)",
      ),
      ["py:pkg/app.py#Reader.two -> py:pkg/app.py#Codec.load"],
    ],
    [
      "none for a value the function constructs from its import",
      py(
        "def two(x):",
        "    from pkg.local import Codec",
        "    codec = Codec()",
        "    return codec.load(x)",
      ),
      [],
    ],
  ])("reads a type as its writer does beside such an import: %s", async (_label, text, reached) => {
    const edges = await edgesFrom({
      "pkg/__init__.py": "",
      "pkg/local.py": py("class Other: pass"),
      "pkg/app.py": [py("class Codec:", "    def load(self, x): return x"), text].join("\n"),
    })

    expect(edges.toSorted()).toEqual(reached)
  })
})

describe("a call through a conditional import", () => {
  const MAIN = py(
    "try:",
    "    from .fast import run",
    "except ImportError:",
    "    from .slow import run",
    "def go():",
    "    return run()",
  )

  it("resolves through the one alternative the workspace holds", async () => {
    const edges = await edgesFrom({
      "app/__init__.py": "",
      "app/fast.py": py("def run(): return 1"),
      "app/main.py": MAIN,
    })

    expect(edges).toEqual(["py:app/main.py#go -> py:app/fast.py#run"])
  })

  it("is ambiguous where it holds both, since which one runs is decided at run time", async () => {
    for (const [file, text] of Object.entries({
      "app/__init__.py": "",
      "app/fast.py": py("def run(): return 1"),
      "app/slow.py": py("def run(): return 2"),
      "app/main.py": MAIN,
    })) {
      await workspace.writeSource(file, text)
    }

    const ir = await scanWithoutWarnings(workspace.root)

    expect(callEdges(ir)).toEqual([])
    expect(ir.stats.callResolution?.unresolved.ambiguous).toBe(1)
  })
})

describe("a call on an instance", () => {
  it.each([
    [
      "self",
      py(
        "from .models import User",
        "class Admin(User):",
        "    def promote(self):",
        "        return self.save()",
      ),
    ],
    [
      "self in a class that annotates the name alone",
      py(
        "from .models import User",
        "class Admin(User):",
        "    save: object",
        "    def promote(self):",
        "        return self.save()",
      ),
    ],
    [
      "super()",
      py(
        "from .models import User",
        "class Admin(User):",
        "    def save(self):",
        "        return super().save()",
      ),
    ],
    [
      "a constructed local",
      py(
        "from .models import User",
        "def promote():",
        "    user = User()",
        "    return user.save()",
      ),
    ],
    [
      "an annotated parameter",
      py("from .models import User", "def promote(user: User):", "    return user.save()"),
    ],
  ])("resolves an inherited or declared method through %s", async (_label, admin) => {
    const edges = await edgesFrom({
      "app/__init__.py": "",
      "app/models.py": MODELS,
      "app/admin.py": admin,
    })

    expect(edges.filter((edge) => edge.endsWith("#User.save"))).toHaveLength(1)
  })

  it("resolves a call on an attribute its constructor assigns", async () => {
    const edges = await edgesFrom({
      "app/__init__.py": "",
      "app/models.py": MODELS,
      "app/service.py": py(
        "from .models import User",
        "class Service:",
        "    def __init__(self, user: User):",
        "        self.user = user",
        "    def run(self):",
        "        return self.user.save()",
      ),
    })

    expect(edges).toEqual(["py:app/service.py#Service.run -> py:app/models.py#User.save"])
  })
})

describe("a call on what a class method constructs", () => {
  const REPO = (...create: string[]) =>
    py(
      "from typing import Self",
      "class Repo:",
      "    @classmethod",
      ...create.map((line) => `    ${line}`),
      "    def save(self):",
      "        return persist(self)",
    )

  it.each([
    ["returns cls()", REPO("def create(cls):", "    return cls()")],
    ["is annotated Self", REPO("def create(cls) -> Self:", "    repo = cls()", "    return repo")],
  ])(
    "resolves through a method that %s, held by a member, a local or none",
    async (_label, repo) => {
      const edges = await edgesFrom({
        "app/__init__.py": "",
        "app/repo.py": repo,
        "app/service.py": py(
          "from app.repo import Repo",
          "class Service:",
          "    def __init__(self):",
          "        self.repo = Repo.create()",
          "    def member(self):",
          "        return self.repo.save()",
          "def local():",
          "    repo = Repo.create()",
          "    return repo.save()",
          "def chained():",
          "    return Repo.create().save()",
        ),
      })

      expect(edges.filter((edge) => !edge.endsWith("#Repo.create")).toSorted()).toEqual([
        "py:app/repo.py#Repo.create -> py:app/repo.py#Repo",
        "py:app/service.py#Service.member -> py:app/repo.py#Repo.save",
        "py:app/service.py#chained -> py:app/repo.py#Repo.save",
        "py:app/service.py#local -> py:app/repo.py#Repo.save",
      ])
    },
  )

  it("is of an enum, whose class method takes one of its values", async () => {
    const edges = await edgesFrom({
      "color.py": py(
        "from enum import Enum",
        "class Color(Enum):",
        "    RED = 'red'",
        "    @classmethod",
        "    def parse(cls, raw):",
        "        return cls(raw.lower())",
        "    def label(self):",
        "        return self.value.title()",
      ),
      "paint.py": py(
        "from color import Color",
        "def run():",
        "    return Color.parse('RED').label()",
      ),
    })

    expect(edges).toEqual([
      "py:color.py#Color.parse -> py:color.py#Color",
      "py:paint.py#run -> py:color.py#Color.label",
      "py:paint.py#run -> py:color.py#Color.parse",
    ])
  })

  it("is of the subclass the method is called on", async () => {
    const edges = await edgesFrom({
      "repo.py": [
        REPO("def create(cls):", "    return cls()"),
        py(
          "class Admin(Repo):",
          "    @classmethod",
          "    def ready(cls):",
          "        admin = cls.create()",
          "        return admin.grant()",
          "    def grant(self):",
          "        return 1",
        ),
      ].join("\n"),
    })

    expect(edges).toContain("py:repo.py#Admin.ready -> py:repo.py#Admin.grant")
  })
})

describe("a call on a value another module holds", () => {
  it.each([
    ["it constructs", "user = User()"],
    ["it constructs under a bare Final", "user: Final = User()"],
    ["it annotates", "user: User = load()"],
  ])("resolves through the type of the value %s", async (_label, binding) => {
    const edges = await edgesFrom({
      "app/__init__.py": "",
      "app/models.py": py(
        "from typing import Final",
        "class User:",
        "    def save(self):",
        "        return persist(self)",
        binding,
      ),
      "app/service.py": py("from .models import user", "def run():", "    return user.save()"),
    })

    expect(edges.filter((edge) => edge.startsWith("py:app/service.py"))).toEqual([
      "py:app/service.py#run -> py:app/models.py#User.save",
    ])
  })
})

describe("a call between the members of a uv workspace", () => {
  it("resolves into the member that declares the package", async () => {
    const edges = await edgesFrom({
      "pyproject.toml": py("[tool.uv.workspace]", 'members = ["packages/*"]'),
      "packages/core/pyproject.toml": py("[project]", 'name = "core"'),
      "packages/core/src/core/__init__.py": "",
      "packages/core/src/core/models.py": MODELS,
      "packages/api/pyproject.toml": py("[project]", 'name = "api"'),
      "packages/api/src/api/__init__.py": "",
      "packages/api/src/api/routes.py": py(
        "from core.models import make",
        "def create():",
        "    return make('a')",
      ),
    })

    expect(edges).toEqual([
      "py:packages/api/src/api/routes.py#create -> py:packages/core/src/core/models.py#make",
    ])
  })
})

describe("a function passed by name", () => {
  const service = (body: string) =>
    py(
      "from .models import make, User",
      "class Service:",
      "    def handle(self, x):",
      "        return persist(x)",
      "    @property",
      "    def total(self):",
      "        return count(self)",
      "    def run(self, xs):",
      `        return ${body}`,
    )

  it.each([
    ["an imported function", "map(make, xs)", ["py:app/models.py#make"]],
    ["a method of the receiver", "map(self.handle, xs)", ["py:app/service.py#Service.handle"]],
    ["a dependency declared by a keyword", "Depends(use=make)", ["py:app/models.py#make"]],
    ["no property, which the read runs", "log(self.total)", []],
    ["no class", "convert(User, xs)", []],
  ])("is a call to %s", async (_label, body, targets) => {
    const edges = await edgesFrom({
      "app/__init__.py": "",
      "app/models.py": MODELS,
      "app/service.py": service(body),
    })

    expect(edges).toEqual(targets.map((target) => `py:app/service.py#Service.run -> ${target}`))
  })
})
