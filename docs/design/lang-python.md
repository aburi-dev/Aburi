# Python Language Plugin

`@aburi/lang-python` reads Python into the IR: modules, classes, functions and methods, their decorators, the imports a call resolves through, the rules a body states, and the uv, Hatch and Poetry workspaces a repository declares. It implements the contract of [lang-plugin.md](./lang-plugin.md); this document says how Python's constructs map onto it, and where Python asks for a reading TypeScript does not.

References:

- [lang-plugin.md](./lang-plugin.md) — the language plugin contract, and the tests every plugin passes (§9).
- [call-resolution.md](./call-resolution.md) §4.4 — import scope, module layouts and dotted namespace bindings.
- [fingerprint.md](./fingerprint.md) §5, §7.7.1 — what `normalizeAst` describes, and the syntax contract.
- [component-detect.md](./component-detect.md) §3.4, §6 — the workspace detectors.
- [drop-list.md](./drop-list.md) — Category B and C drops.

---

## 1. Scope

| In | Out, for a later plugin or release |
|---|---|
| `.py` files, parsed with the tree-sitter Python grammar `@vscode/tree-sitter-wasm` ships | `.pyi` stubs and notebooks |
| Modules, classes, functions, methods, module-level assignments and type aliases | ORM effects (SQLAlchemy, Django ORM). Routing is the framework plugins': `@aburi/framework-fastapi`, `@aburi/framework-flask` and `@aburi/framework-django` ([lang-plugin.md](./lang-plugin.md) §5.2.5–§5.2.8) |
| Decorators, as written | What a decorator does to the function it wraps |
| Imports, relative and absolute, for call resolution | A module the interpreter finds on a path the workspace does not hold (site-packages) |
| Rules: `if`/`elif`, `raise`, `return`, loops, `try`, `match`, `assert` | Type inference beyond annotations and constructor calls |
| uv, Hatch and Poetry workspaces, and the projects of a tree without one | pip-tools, PDM and Pants workspaces |

The language id is `py`, so a Symbol id reads `py:app/models.py#User.save`. The manifest declares the `derivedBy` prefix `python`; every rationale the plugin writes is a `python:*` token, besides `abstract-declaration`, which the core reads off any language (§3.6).

No type beyond annotations and constructor calls is added. The LSP enrichment asks a language server about a call only where it is written through `this` or `super.m`, as TypeScript writes one ([lsp-enrichment.md](./lsp-enrichment.md) §5), and no Python call is written so: a Python language server named under `lsp.servers.py` resolves no call and infers no thrown exception. `.py` files are opened under the LSP language id `python` (LE29).

## 2. Files and parsing

The plugin claims `.py`. A file protoc generates, `*_pb2.py` and `*_pb2_grpc.py`, is dropped whole (`fileDropPatterns`), as TypeScript drops a declaration file. The default `testFiles` marks the Symbols of a test module as test code ([config.md](./config.md) §4.1), by the names pytest and Django find one: `test_*.py`, `*_test.py`, `conftest.py` and `tests.py`.

A syntax error is reported where tree-sitter placed it, recoverable, so the file's other declarations are still read. The grammar is vendored into the package's `wasm/` by its build, byte for byte as `@vscode/tree-sitter-wasm` ships it, beside a NOTICE naming that package's version and the upstream grammar's commit; `grammarRevision` records the same version.

## 3. Symbols

### 3.1 What is a Symbol

| Python | `kind` | Qualified name | `derivedBy` |
|---|---|---|---|
| `def f()` / `async def f()` at module level | `function` | `f` | `python:function-definition` |
| `class A` | `class` | `A` | `python:class-definition` |
| `class E(Enum)`, through `enum`'s `Enum`, `IntEnum`, `StrEnum`, `Flag`, `IntFlag` or `ReprEnum` | `enum` | `E` | `python:class-definition`, `python:enum` |
| `class P(Protocol)` / `class T(TypedDict)`, through `typing` or `typing_extensions` | `interface` | `P` | `python:class-definition`, `python:protocol` / `python:typed-dict` |
| `def m(self)` in a class body | `method` | `A.m` | `python:method-definition` |
| `def __init__(self)` | `constructor` | `A.__init__` | `python:method-definition` |
| `@staticmethod` / `@classmethod` | `method` | `A.m` | adds `python:static-method` / `python:class-method` |
| `@property`, `@cached_property`, `@abstractproperty`, `@classproperty`, SQLAlchemy's `@hybrid_property` and `@declared_attr` | `method` | `A.p` | adds `python:property` and `accessor-declaration`: reading the attribute runs the function |
| `@overload` on a function or method | the declaration's | `f`, `A.m` | adds `python:overload` (§3.2) |
| a class in a class body | `class` | `A.B` | `python:class-definition` |
| `f = lambda x: …` at module level | `function` | `f` | `python:lambda-assignment` |
| `X = …` / `X: int = …` at module level | `variable` | `X` | `python:assignment` / `python:annotated-assignment` |
| `X: Final = …` | `const` | `X` | `python:annotated-assignment` |
| `Ids: TypeAlias = …` / `type Ids = …` | `type` | `Ids` | `python:type-alias`, for both spellings |
| `a, b = …` at module level | `variable` for each name | `a`, `b` | `python:unpacked-assignment` |
| a module's top-level statements that declare nothing | `module`, `internal` | `<module>` | `python:module-scope` |

A static or class method is `A.m`, not TypeScript's `A::m` (lang-plugin.md LP4): Python has one attribute namespace, so `A.m`, `self.m` and `cls.m` all name the same attribute, and a call through any of them resolves to the one Symbol (call-resolution.md §4.7.1).

A function or class declared inside a function is no Symbol: nothing outside the function can name it. Its calls and rules are the enclosing Symbol's, as a closure's are in TypeScript. A declaration under `if`, `try`, `with` or a loop at module level is a Symbol, since importers reach it by name whichever branch ran.

`__all__` is never a Symbol: it is read for visibility (§3.3).

### 3.2 One name declared more than once

The declarations of one name in one scope are one Symbol (lang-plugin.md §4.3.1), carrying `python:declaration-merged`. The lead declaration, whose source range and signature the Symbol takes, is:

1. a property's getter (one of §3.1's decorators), whatever order its setter and deleter are written in;
2. otherwise the last declaration that is not an `@overload` stub, which is the one the name ends up bound to;
3. otherwise the last.

The signatures of the `@overload` stubs beside the lead are its `signature.overloads`, in source order (ir-schema.md §7). A property's setter and a redefinition are no overloads.

### 3.3 Visibility

| Where | Rule |
|---|---|
| Module level, the module assigns `__all__` a list or tuple of strings, bracketed or not (`__all__ = "f", "g"`), and edits it only through `+=`, `.extend(...)`, `.append(...)` and `.remove(...)` | `public` when listed, `internal` otherwise |
| Module level, no `__all__` the plugin can read | `internal` for `_name`, `public` for any other name, a dunder included |
| Class member | `public` for a dunder (`__eq__`), `private` for `__name` (mangled), `protected` for `_name`, `public` otherwise |

The statements are read in order, those under `if`, `try`, `with` and loops at module level among them, since an importer sees what the module ends up with whichever branch ran. One edit the plugin cannot read, such as `__all__ = names()` or `__all__.extend(names())`, leaves the whole list unread, so the underscore rule applies. A statement that only edits `__all__` declares nothing, so it puts no `<module>` Symbol (§3.1) in the IR.

### 3.4 What a class says about itself

- `superclass` is the first base that is not `object`, `Generic[...]` or `Protocol`, as the module reads its name: one the module binds, one nothing binds, a builtin such as `Exception` among them, and one only a function binds, which the module still reads as its own. A name a class body around the class binds (`Base = make()` in the body of `Outer`) means something the module cannot name, so a class with such a base has none. A class of kind `enum` or `interface` has none either.
- `interfaces` lists every such base, once.
- `instanceMembers` lists, sorted, the names the class gives a value: its body's methods and assigned names and each `self.<name>` its methods assign, where `superclass` is set, for call resolution through an inherited member (call-resolution.md §4.7.1). A name annotated without a value (`save: object`, `self.repo: Repo`) gives it a type and no value, so it hides no member a base declares and is not listed.
- `fields` lists the class body's annotated and assigned names, then each `self.<name>` the methods assign or annotate first, in that order. Python has no static fields, so none is marked `static`.

### 3.5 Module-level assignments

A variable's `bodyNode` is its value when the value holds a call, a lambda, an `await` or a `yield`, so the calls it makes at import are the variable's. Otherwise it has no body. What it holds as data is a `value` rule either way (§5.2).

`valueType` is the annotation's type, read through `Optional[...]`, `Annotated[...]`, `Final[...]`, `ClassVar[...]` and `X | None`, or the class a CapWords call constructs (`repo = Repository()`). An annotation that names no type, a bare `Final` or `typing.ClassVar`, leaves it to the value, so `repo: Final = Repository()` is a `Repository`. `valueCall` is the call a value holds that constructs nothing. `returns` names the value when it is a name.

A chained assignment declares every name it binds: `a = b = make()` declares `a` and `b`, and `a = b, (c, *d) = make()` declares `a`, then `b`, `c` and `d` as an unpacked assignment does.

### 3.6 Declarations without a body

`@abstractmethod` adds `abstract-declaration`, the core's token: an abstract method is kept though its body is `...`, so a call through the abstract class resolves to it, as through a TypeScript abstract method.

## 4. Imports

### 4.1 Edges

| Python | Edges |
|---|---|
| `import os` | `os`, bound whole to `os` |
| `import a.b` | `a` bound whole to `a`; `a.b` bound whole to `a.b` (a dotted binding, reached through `a`) |
| `import a.b as m` | `a.b` bound whole to `m` |
| `from a import b as c` | `a` naming `b as c`; and `a.b` bound whole to `c`, since `b` may be a submodule of the package `a` |
| `from . import b`, `from ..core.db import save` | the same, with the module written as a path: `.`, `./b`; `../core/db`, `../core/db/save` |
| `from a import *` | `a`, re-exporting all |
| `importlib.import_module("a.b")`, `__import__("a.b")` | `a.b`, dynamic |
| `from __future__ import …` | none |

`from a import b`'s named edge is `b` where `a` declares a `b`, and the submodule edge is read only where it does not and `a/b` is a workspace module (call-resolution.md §4.4, lang-plugin.md §4.2). An import at module level re-exports what it binds, so a package's `__init__.py` that imports a name exports it. One in a function or a class binds for that Symbol alone: its edges carry `bindsIn`, the Symbol's qualified name, and one in a function nested in another binds in the outer one, the Symbol it is part of. An import under `if TYPE_CHECKING:` binds a type alone (`typeOnlyLocals`).

### 4.2 Where a module is

A relative import is a path from the importing file's directory, probed with Python's module layout, `{ extensions: ["py"], directoryModule: "__init__" }`: `./models` reaches `models.py`, then `models/__init__.py`.

An absolute import goes to the plugin's resolver, which maps `a.b` to `<root>/a/b` under each root the interpreter's search path would have, in this order:

1. the directory above the outermost package holding the importing file, a package being a directory with an `__init__.py`; the file's own directory when it is in no package (a script);
2. the nearest directory at or above the file holding a `pyproject.toml`, `setup.py` or `setup.cfg`, the project the file is packaged in, and the nearest holding a `requirements*.txt` or `requirements*.in`, a `Pipfile` or a `manage.py`, where a program that is not packaged is run from; the nearer of the two first, each then its `src/`. The second is looked for from the directory of step 1 up, never inside the file's own package, which puts none of its directories on the path: `import logging` in a package that holds a `requirements.txt` and a `logging.py` is the standard library's;
3. each workspace member's directory (§6), then its `src/`;
4. the workspace root, then its `src/`.

The core probes each path with the module layout against the files the scan read, and the first that names one is the module. A module no root holds, such as one installed in site-packages, is outside the workspace. The resolver reads the members once per scan, honouring `.gitignore` as `respectGitignore` says and passing over the directories `config.ignore` names, as detection does (§6); a workspace declaration it cannot read is warned about once, and imports are resolved without the members. A path whose existence the file system will not tell (`EACCES`, `ELOOP`) fails the resolve with the reason, rather than read as missing.

A Python import is no npm package's: a top-level name an npm workspace package also takes (`import config` beside a package named `config`) draws no Component edge to it, and only the resolver's paths say which Component the module is in (ir-schema.md §11.3).

## 5. Bodies

### 5.1 Calls

A call is recorded under its callee's dotted target, as lang-plugin.md §4.4 normalizes one:

| Call | `target` | Also |
|---|---|---|
| `f()`, `a.b.c()` | `f`, `a.b.c` | |
| `make().run()` | `make.run` | `dynamicReceiver`, `receiverCall` naming `make` |
| `q.filter(1).order().first()` | `q.filter`, `q.filter.order`, `q.filter.order.first` | `chainedCalls` on each: the members called down the chain past it |
| `items[0].save()` | `items.<computed>.save` | `dynamicReceiver`: Python's indexing reads no attribute |
| `(lambda: 1)()` | `<computed>` | |
| `super().save()` | `super.save` | `receiverType` = the first base of the method's class |
| `cls(…)` in a `@classmethod` | `cls` | `receiverType` = the method's class, which the call constructs |

`receiverType` is also set for `self.m()` and `cls.m()` (the method's class), `self.repo.m()` (the type a method of the class assigns or annotates `self.repo` with), and `name.m()` where every binding of `name` in scope agrees on one type: an annotation, or a constructor call, a CapWords name's or a class method's `cls(…)`, whatever the method calls its first parameter. Where no type is known, `name.m()` carries as its `receiverCall` the call the name's one binding holds the result of, and `self.repo.m()` the call the one assignment of `self.repo` does, a `None` aside (`self.repo = Repo.create()`). A name or an attribute that a `for` or a `with … as` also binds has a value of an unknown type, so it is given none. A type's name is read where it is written, a parameter's annotation and a base outside the body, and is given only where the module reads it alike: `codec = Codec()` in a function that imports `Codec` for itself gives none where the module declares a `Codec` of its own, while `codec: Codec` among that function's parameters gives the module's. A return type (§5.3) is read the same way.

`importedReceiver` marks a member call on a name an import binds, and not a member of what a call of one gives back (`Repo.create().save()`), whose receiver the `receiverCall` names; `localHead` a call whose head a binding of the function, its parameters, loops, `with … as`, `except … as`, comprehensions, walrus and `match` captures included, shadows; `unboundHead` one whose head nothing in the module binds, a builtin such as `print` among them. `global` and `nonlocal` move a name's bindings to the scope they name, and a class body's names are not visible from its methods, as Python has it.

Keyword arguments are one trailing mapping argument, as a TypeScript options object is: `send("/users", retries=2, body=data)` counts two arguments, the second read into `objectArgs` as `{ retries: "2", body: null }`. A `**` spread leaves the mapping unreadable. `literalArgs` reads strings by value (bytes and t-strings are not read), numbers as written, and `True`, `False` and `None` by name; an f-string's literal pieces go to `templateArgs`.

`passed` (lang-plugin.md §4.4) lists the names and attributes a call is handed where a `lambda` could be written: a positional or a keyword argument (`Thread(target=save)`, `Depends(get_db)`), an element of a list, a tuple or a set in one, a dictionary's value, what `*` or `**` unpacks of these, either side of a conditional expression and of `or`, the right side of `and`, whose left is its value only when falsy, and what `:=` names. A call to `disconnect`, `off`, `remove`, `remove_done_callback`, `remove_listener`, `unregister` or `unsubscribe` hands none.

The calls of a parameter's default are the function's, since they run when it is defined. A decorator written as a call is the decorated Symbol's decorator (lang-plugin.md §4.3), not a call of its body.

### 5.2 Rules

| Python | Rule |
|---|---|
| `if c:` whose block leaves (raises, returns, `break`/`continue` outside a loop of its own, or calls `sys.exit`, `os._exit`, `os.abort`, `exit`, `quit`, or what the vocabulary registry marks as exiting) | `guard` on `c` |
| any other `if c:` / `elif c:` | `branch` on `c` |
| `raise E(...) from cause`, a bare `raise` | `throw`, `what` = `E(...)`, `""` |
| `return expr` | `return`, unless `expr` is trivial (a name, a literal without a replacement field, or an attribute of one) or a call, which the calls record |
| `for x in y:` / `async for` | `loop` `for`, header `x in y` / `async x in y` |
| `while c:` | `loop` `while` |
| `try:` | `try`; an `except` block's rules are withheld, its calls kept |
| `match s:` / `case p if g:` | `match` on `s`; `case` on `p if g` |
| `assert c` | `guard` on `assert c` |
| a module variable or constant whose value is data: it holds no call, lambda, `await` or `yield` but a call that only holds a literal | `value` on its value |
| a module variable or constant holding `frozenset`, `set`, `list`, `tuple`, `dict`, `deque`, `OrderedDict` or `MappingProxyType` of a list, tuple, set or dictionary display, of a string, or of another such call, and `dict(a=1)` or `OrderedDict(a=1)`; the name alone or on the module that holds it (`collections.deque`, `types.MappingProxyType`, `builtins.set`), as another receiver's is a method of its own (`settings.dict(exclude_none=True)`) | `value` on each element, entry or keyword that is data |
| an enum member | `value` on the member's statement |

A definition inside a block runs nothing, so a `raise` in a nested function does not make its `if` a guard.

No rule carries `given` ([ir-schema.md](./ir-schema.md) §8.3): Python has no local that keeps the value it is given.

### 5.3 Signature

`inputs` are the parameters, less the receiver of a method that is not static: `self`, or `cls` for a class method. `*args` and `**kwargs` are `rest`; a parameter after a bare `*` or after `*args`, and `**kwargs`, is `keywordOnly`; a parameter with a default is `optional`; a type is the annotation's canonical text, `""` without one. `outputs` is the return annotation. `throws` lists, sorted, every exception the body raises by a name it does not bind itself, and those its docstring documents in a Google (`Raises:`), NumPy (`Raises` underlined) or Sphinx (`:raises X:`) section. `async` and `generator` (a `yield` outside nested functions) are read off the definition, and `typeParameters` are PEP 695's, written out (`T: int`, `*Ts`, `**P`).

`returns` is the annotation's type (`Self` reads as the receiver itself) or, unannotated, what a lone `return` gives: the receiver, which a class method's `return cls(…)` constructs a value of, a CapWords constructor's class, or another call. An async function, a generator, a property and a constructor have none.

## 6. Workspaces

The manifest declares four detectors (component-detect.md §3.4): `uv` and `hatch` with the marker `pyproject.toml` (Hatch also `hatch.toml`), `poetry` with `pyproject.toml` and `poetry.lock`, and `python` with `pyproject.toml`. The last two search the tree, so they are asked whatever the root holds (component-detect.md §3.6). Each lists the frameworks below as the ones it can record (component-detect.md §6.1).

- **uv**: `[tool.uv.workspace]`'s `members` globs, less its `exclude`, each a directory holding a `pyproject.toml`. The root is a member too when it declares `[project]`; a root that only declares the workspace is virtual.
- **Hatch**: each environment's `workspace.members` in `[tool.hatch.envs.<env>]` of `pyproject.toml` and `[envs.<env>]` of `hatch.toml`, a member written as a path or as a table naming one with `path`, less the environment's `exclude`.
- **Poetry** has no workspace of its own: a repository holding two or more projects whose `pyproject.toml` has a `[tool.poetry]` table is one, each such project a member, found by the search the nx detector makes, past the directories `config.ignore` names, virtual environments and `node_modules`.
- **`python`**: where the root declares no project and no uv or Hatch workspace, every other project below it, a `pyproject.toml` with a `[project]` or a `[tool.poetry]` table, found by the same search: a FastAPI service in `apps/api` beside an npm workspace, or a repository's one Poetry project in a directory of its own. A root that declares a project holds the ones below it and is the one member: a FastAPI service with its `pyproject.toml` at the root is a Component named by that file and recording `fastapi`. These projects share no installed environment, so no import is resolved from one into another (§4.2).

A `pyproject.toml` the search finds that is not TOML that parses is passed over with a warning naming it and saying why, which `aburi scan` and `aburi init` print and `aburi doctor` lists. One that is there and cannot be read ends detection naming it and the reason, as an unreadable manifest does (component-detect.md §7): the project it would declare is one this run cannot see.

A member is named by its `project.name`, or by `tool.poetry.name`, and records the frameworks component-detect.md §4.5 maps its dependencies to: `django`, `fastapi` and `flask`. Every list a project declares dependencies in counts, as npm's four fields do: `project.dependencies` and `optional-dependencies`, PEP 735's `dependency-groups`, uv's `dev-dependencies`, and Poetry's `dependencies`, `dev-dependencies` and each group's. A requirement is read by its distribution's name, normalized as PEP 503 compares them (`FastAPI[all]>=0.110` is `fastapi`), and a list of another shape names none. The globs are resolved as the pnpm detector resolves its own (component-detect.md §3.1.1). A manifest at the root that does not parse as TOML ends detection naming the file, the line and the column (`pyproject.toml is not TOML that parses, at line 3, column 9: …`), one that cannot be read names the file and the reason, and one whose workspace keys are not tables and lists of strings names the file and the key as TOML writes it (`tool.hatch.envs."dev env".workspace.members`).

## 7. Data models and drops

| Declaration | Drop hint |
|---|---|
| A class whose body declares fields alone (annotated or assigned names, a docstring, `pass`), a `@dataclass` among them | `pure constants` when every value is a literal and none is annotated, `pure DTO` otherwise; none for a class a framework plugin classified, since a Django viewset is configured by its attributes alone (`queryset`, `permission_classes`) |
| A function or method whose body is only `pass`, `...` or a docstring, and whose parameters' defaults call nothing | `empty body`, unless it is abstract (§3.6) |
| An `__init__` of such a body that takes the instance alone, in a class with no base but `object` | `empty body`: any other says how the class is constructed, or keeps an inherited `__init__` from running (drop-list.md §4.1) |

`describeShape` describes a class the drop reads as data, a protocol and a typed dict: each base (`extends Base`), class keyword (`metaclass=Meta`, `total=False`), field (`name: str = "anon"`) and method head (`def save(self, item: Item) -> None`), and a data class's decorators (`@dataclass(frozen=True)`). A type alias is described by its union's constituents (`| int`), or by its value (`= list[int]`).

## 8. Syntax fingerprint

`normalizeAst` describes a function by its body and its parameter list, and a class by its body, its type parameters and its bases, so `class A():` reads as `class A:` and a class that gains a base or a type parameter changes; a function's decorators, return type and type parameters are on the api axis. Besides fingerprint.md §7.6–§7.7, Python's reading is:

- A docstring is documentation, as a comment is: rewording one changes nothing. What its Raises section says is on the api axis (§5.3).
- A string is read by its value, its prefix kept: `'a'` and `"a"` are one string, `b"a"` another. An f-string's literal pieces are read by value, a brace written twice being one literal brace, and each replacement field with its conversion and its format spec as written, so `f"{x:>10}"` and `f"{x:<10}"` differ.
- A number is read in canonical form: case, `_` separators, leading zeros of an integer and trailing zeros of a fraction aside.
- Parentheses that group nothing are left out: around a whole expression in a slot that takes any, and around an operand whose operator binds tighter, or as tightly on the side the operator associates to (`(a * b) + c`, `(a - b) - c`, `-(x ** 2)`). Parentheses that regroup (`(a + b) * c`, `a - (b - c)`, `(-x) ** 2`, `(a or b)[0]`, `(-x)[0]`) or that make something else (a generator, a tuple, a chained comparison's operand) stay. What a subscript is read off is an operand, so `(a.b)[0]` is `a.b[0]` and `(a or b)[0]` is not `a or b[0]`. A conditional or a lambda keeps its parentheses where, written bare, it would run on into what follows: in a conditional, a comprehension's `for` and `if`, and a slice.
- `;`, layout and a trailing comma a formatter adds or drops are formatting; the comma that makes a tuple of one element (`(a,)`) or a subscript's one index a tuple (`a[1,]`) is not, nor is a slice's `:`. A `for` target's parentheses are formatting: `for (k, v) in z:` is `for k, v in z:`.

## 9. Limitations

- A name a star import binds is not resolved, since which names the module exports is decided at run time unless it assigns `__all__`.
- Only a class's first base is followed for an inherited member: a mixin's methods are not reached through `self`.
- A package directory beside a module of the same name: the core probes `name.py` before `name/__init__.py`, where the interpreter imports the package.
- A parameter's keyword-only or positional-only marker, and its name, reach the syntax fingerprint and no other: `keywordOnly` is recorded for the report to read, and the `api` fingerprint does not hash it.
- A conditional import's alternatives (`try: from .fast import run` / `except ImportError: from .slow import run`) are two edges binding one name: a call through it resolves when one of them reaches a declaration, and is `ambiguous` when both do, since which one the interpreter took is decided at run time.

## 10. Verifiable properties

The suites under `packages/lang-python/test` pin each row.

| ID | Input | Expected |
|---|---|---|
| PY1 | each row of §3.1's table | the `kind`, qualified name and `derivedBy` it gives; nested functions and classes are no Symbols |
| PY2 | an overload set, a property's getter and setter, two plain definitions | one Symbol each, led as §3.2 says, carrying `python:declaration-merged`, and the overload set's `signature.overloads` |
| PY3 | §3.3's visibility cases, `__all__` read through `+=`, `.extend`, `.append` and `.remove`, written as a bare tuple, edited under `try` and `if`, and edited by a call it cannot read | the visibility §3.3 gives, and no `<module>` Symbol for an edit |
| PY4 | `class A(Base, Mixin, Generic[T])`, one whose base only a function binds, one whose base a class body around it binds, and fields in the body and assigned or annotated on `self` | §3.4's `superclass`, `interfaces`, `instanceMembers` and `fields` |
| PY5 | §5.1's call shapes, receivers, flags and arguments | the targets and fields §5.1 gives |
| PY5a | each place §5.1 reads `passed` in, a member of a call's result among them; a parameter, a name nothing binds, a member of an element, a call's result and a literal; each call that takes a function back; and through the scan, an imported function, a method off `self`, a property and a class | the names, in the order written; none for the rest; and a call edge to the function and the method, none to the property or the class |
| PY6 | §5.2's statements | the rules §5.2 gives, guards through an exit call, a call the vocabulary registry marks as exiting, and a `break` or `continue` of a loop around the `if` included |
| PY7 | §5.3's parameter kinds, receivers, raises and docstring styles, PEP 695 parameters, and returns | the signature and `returns` §5.3 gives |
| PY8 | §7's declarations | the drop hint and shape §7 gives; an abstract method and a class a framework plugin classified are kept |
| PY9 | §4.1's import forms | the edges §4.1 gives |
| PY10 | calls between directories without `__init__.py` below one holding a `requirements.txt` or a `manage.py`, and through a relative from-import, a relative import of a module, an absolute from-import, an aliased and a dotted absolute import, a function-level import, a package `__init__` re-export, an absolute import from `tests/` through a `src` layout, between two uv members, and through a conditional import one or both of whose alternatives the workspace holds | each resolves to the declaration; a name the function binds and a module outside the workspace resolve to nothing; the conditional import resolves through the one alternative, and is `ambiguous` through two |
| PY11 | calls through `self`, `super()`, a constructed local, an annotated parameter, an attribute the constructor assigns, and what a class method that returns `cls()` or is annotated `Self` gives back, held by an attribute, by a local or by neither; the last called through `cls` in a subclass's class method, and on an enum | each resolves to the declared or inherited method, the subclass's own through the subclass, and `cls()` to the class or the enum |
| PY12 | the resolver asked from a package inside a project, inside a uv workspace, below a directory each run marker marks, inside a project or around one, from a package that holds one itself, from a script, for a malformed name, and over an unreadable workspace | §4.2's candidate order, none for the malformed name, and one warning |
| PY13 | §6's workspaces through `detectManagers` | the members, names and frameworks §6 gives; a malformed manifest ends detection with `workspace-detector-failed` |
| PY14 | fingerprint.md §7.7.1's rows in Python, and §8's | syntax unchanged or changed as each says |
| PY15 | a formatter's rewrite, a docstring rewording, a guard's condition, a loop's header, a local renamed, a raised exception changed, a parameter added or retyped, the return type changed, a documented exception added, a name `__all__` stops listing, a dataclass field added | no change; then the axes each moves, as fingerprint.md §3–§6 assign them |
| PY16 | the manifest, the vendored grammar, a checkout without it, `releaseTree`, a protoc-generated file, and a parse error | `languageId` `py`, `grammarRevision` the installed `@vscode/tree-sitter-wasm`, the grammar copied byte for byte with its NOTICE, a load error naming the build, a freed tree, the file dropped, and a recoverable error at its line |
