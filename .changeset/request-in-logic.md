---
"@aburi/core": minor
"@aburi/diff": minor
"@aburi/markdown-projection": patch
---

A request sent to another endpoint, or with another method, is now a logic change. The `logic` fingerprint reads the `protocol`, `method` and `path` of the request each locally detected effect sends beside its target, and the diff compares an effect with them, so `fetch(url, { method: "POST" })` → `"DELETE"` or `` `/api/invoices/${id}` `` → `` `/api/archive/${id}` `` lists the `fetch` effect as `modified`, files the Symbol under Logic changes and trips `--fail-on logic-changed`, where before it was a syntax-only change with no effect delta. Neither reads `servedBy`, which the routes of other Symbols decide, and `effectsReordered` follows the same sequence, so two requests on one target that trade places are a reorder. `@aburi/core` exports `canonicalLocalEffect`, a locally detected effect as `logic` reads it.

`diff.md` writes the endpoint beside an effect that sends a request, `network.http fetch → HTTP DELETE /api/invoices/*`, on its effect lines and its order lines.

The `logic` fingerprint moves once for every Symbol whose effects carry a request, with no change to its source. An `aburi diff` against an IR an earlier version wrote reports them as changed; one that scans both sides with this version does not.
