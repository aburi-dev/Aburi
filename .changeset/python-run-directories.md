---
"@aburi/lang-python": minor
---

An absolute import also resolves from the directory a program is run from. In a Flask, FastAPI or Django backend with a `requirements.txt` or a `manage.py` but no `pyproject.toml`, and with no `__init__.py` in its directories, `from app.models import save` read as a package outside the workspace, so no call through it resolved. The nearest directory at or above the file that holds a `requirements*.txt`, a `requirements*.in`, a `Pipfile` or a `manage.py` is now one of the roots an import is looked up in, beside the project's. Only directories above the file's own package are looked at, so `import logging` in a package that holds a `requirements.txt` and a `logging.py` stays the standard library's.
