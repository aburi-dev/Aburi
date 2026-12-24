---
"@aburi/core": minor
---

The default `testFiles` names the test modules pytest and Django find: `test_*.py`, `*_test.py`, `conftest.py` and `tests.py`, and Cargo's `benches/` directories. Their Symbols carry `inTestFile`, `diff.md` lists their changes under Test files, and `--fail-on-scope non-test` leaves them out. A config that writes `"..."` in `testFiles` has the new patterns; one that copied the old list has to add them.
