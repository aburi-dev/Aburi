# @aburi/lang-python

Python language plugin for `@aburi/core`. Parses `.py` files with tree-sitter
WASM (no native build step, no Python interpreter needed) and emits the
`SymbolCandidate`s, calls, rules and imports the core pipeline classifies.

Responsibilities:

- **`parseFile`** — tree-sitter parse with syntactic error recovery.
- **`extractSymbols`** — modules' functions, classes, methods, module-level
  assignments and type aliases, with their decorators; `__all__` and leading
  underscores decide what is exported.
- **`walkBody`** — the rules a body states (`if`/`elif`, `raise`, `return`,
  loops, `try`, `match`, `assert`) and the calls it makes, with the receiver
  type an annotation or a constructor call gives.
- **`normalizeAst`** — the canonical text behind the `syntax` fingerprint:
  formatting, comments, docstrings and redundant parentheses do not move it.
- **`describeShape`** — the bases, class keywords, fields and method heads of
  a data class, protocol or typed dict, so a change to a data model reads as
  one.
- **`createImportResolver`** — the package, project, workspace-member and
  `src` roots an absolute import resolves against, and the directory a
  `requirements.txt`, a `Pipfile` or a `manage.py` marks as the one a program is
  run from; relative imports resolve from the file.
- **`detectWorkspaces`** — uv (`[tool.uv.workspace]`) and Hatch
  (`[tool.hatch.envs.<env>.workspace]`) workspaces, a repository holding two or
  more Poetry projects, and otherwise the project at the root or, where there is
  none, those below it; each member becomes a Component, recording the Django,
  FastAPI or Flask framework its dependencies name, which
  [`@aburi/framework-django`](https://github.com/aburi-dev/Aburi/tree/main/packages/framework-django#readme),
  [`@aburi/framework-fastapi`](https://github.com/aburi-dev/Aburi/tree/main/packages/framework-fastapi#readme) and
  [`@aburi/framework-flask`](https://github.com/aburi-dev/Aburi/tree/main/packages/framework-flask#readme) read.

Symbol ids use the `py:` language prefix: `py:app/models.py#User.save`.

## Install

```bash
pnpm add -D @aburi/lang-python
```

## Usage

```json
{
  "languages": ["lang-typescript", "lang-python"]
}
```

`aburi init` proposes it for a workspace with Python sources. From code, pass
`langPythonPlugin` to `@aburi/core`'s scan beside any other language plugin.

## See also

- [`docs/design/lang-python.md`](../../docs/design/lang-python.md)
- [`docs/design/lang-plugin.md`](../../docs/design/lang-plugin.md)
