---
"@aburi/markdown-projection": minor
"@aburi/cli": minor
---

`diff.md`'s 🔗 Dependency changes no longer repeats a call edge its caller's entry already writes: every call of an Added or Removed Symbol, and each call an API, Logic, Moved + Changed or Confidence entry writes as gained or lost, a call that now resolves elsewhere included where its entry prints what it resolved to before. The section opens with how many it left out, ``_N call edges are left out: each caller's entry writes the call. `diff.json` holds every edge._``, and is not rendered when nothing else is left; when `--max-bytes` shortens one of those entries, the note sends the reader to the full report. It keeps the Component-level edges, every edge that is not a call, and the call edges no entry writes: a caller whose code did not change while its callee did, a Syntax-only change, a caller a `--filter` leaves out, and a call that now resolves elsewhere whose entry does not say what it resolved to before. `diff.json` is unchanged.
